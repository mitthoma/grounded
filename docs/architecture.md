# Architecture

A map of the code as it is. If it disagrees with the code, the code wins and this file is out of date.

## The parts

```
corpus/sources.json ──> scripts/ingest ──> engine (chunk, embed, store) ──> Postgres + pgvector
                                                                              │
browser ──> app/pages/index.vue ──> server/api/* ──> engine/ask ──────────────┘
                                                        │
                        search ─> rerank ─> answer ─> checkGrounded ─> stream / shape
```

| Folder | Job | May depend on |
|---|---|---|
| `engine/` | Every decision about an answer: cutting text into passages, searching, ordering, quoting, checking, scoring. | Node, `pg`, PGlite, transformers.js. Never Nuxt or h3. |
| `server/` | Five routes and what they share (one database connection, the two models, the per-address limit). Each route is a few lines over the engine. | `engine/`, Nitro's auto-imports. |
| `app/` | One page. Sends a question, reads the stream, draws the quotes. | The HTTP API only. It does not import the engine. |
| `scripts/` | The command-line entry points: `migrate`, `ingest`, `eval`, `report`, `models`, `function:size`. Each parses its arguments, connects, calls the engine and prints. | `engine/`. |
| `db/migrations/` | The schema: `sources` and `passages`. `engine/db.ts` applies them in name order and records each in `schema_migrations`. | |
| `corpus/`, `evals/` | Data: what may be quoted, the two question sets and the floors the scores may not fall under. | |

Inside `engine/`, the pure modules (`chunk`, `sentences`, `words`, `fuse`, `answer`, `ground`, `eval`, `report`, `stream`) take values and return values. The ones that reach outside the process are kept apart: `db` (Postgres), `store` (the SQL), `ingest` (fetching), `embed`, `rerank` and `models` (the model runtime), and `function-size` (the disk). `ask` is the one place that strings a question through all of them.

## How data moves

**Ingest.** `scripts/ingest` reads `corpus/sources.json` and checks it (`validateList`). `ingest` fetches every source before writing anything, so one failed fetch leaves the database as it was. Each text is cut into passages that never cross a heading and are exact slices of the source (`chunk`). A source whose text and model are unchanged is skipped by its fingerprint. Otherwise its passages are embedded and saved in one transaction (`saveSource`), and sources dropped from the list are deleted.

**A question.** A route trims and limits the question (`takeQuestion`) and checks the database has something in it (`useLoadedDatabase`). `ask` then:

1. embeds the question, if a model loads; if not, it carries on by words alone and says so;
2. searches by words (Postgres full-text) and by meaning (pgvector), and merges the two lists by position (`fuse`);
3. lets the reranker reorder the top ten, if it loads;
4. finds the question's words that no passage uses (`unfamiliarWords`);
5. builds the answer from whole sentences of the top passages (`answer`), or declines, with a reason;
6. checks every sentence against the passage it cites (`checkGrounded`).

`POST /api/ask` sends the result as server-sent events (`answerEvents`); `GET /api/answer` sends the same thing as one object (`shape`). Both go through the same `shape`, so they cannot disagree.

**Scoring.** `scripts/eval` runs each question in an eval set through `ask`, judges it against where the answer is known to be (`judge`), and summarises (`summarize`). `--check` compares the summary with `evals/floor.json`. `scripts/report` turns the score files into one report (`buildReport`) and posts it to the platform.

## Where the boundaries are

- **The models are optional.** A plain `npm run build` swaps the model runtime and PGlite for `server/no-models.ts`, so loading a model fails cleanly and search runs on words alone. `npm run build:function` keeps the runtime, cuts it to the Linux build and packs both models in beside it; `npm run function:size` fails the build if the function is too big or missing a file. The model names and the folder they live in are defined once in `engine/embed.ts`, `engine/rerank.ts` and `engine/models.ts`, and the build reads them from there.
- **One database interface.** `Db` and `Database` in `engine/db.ts` are satisfied by a `pg` pool in production and CI, and by PGlite (Postgres inside Node) on a laptop and in local tests. Both run the same SQL.
- **Environment.** `DATABASE_URL` is read in two places: `connectForScripts` (scripts) and `useDatabase` (server). `GROUNDED_MODELS` is read by `nuxt.config.ts` at build time. `PLATFORM_URL` and `PLATFORM_REPORT_TOKEN` are read by `scripts/report` only. Tests use `TEST_DATABASE_URL` and `E2E_DATABASE_URL`.
- **Errors.** The engine throws plain `Error`s with a sentence a person can act on. Routes turn a missing or empty database into a 503 with a message, a bad question into 400, too many into 429, and anything else into a 500 whose reason stays in the log.

## Tests

- `test/*.test.ts`: Vitest, the engine module by module, on a fresh migrated database per file (`test/helpers.ts`). Models are replaced by `wordHashing()` or a mock runtime, and nothing touches the network.
- `test/server/`: the real route files, served by h3 on a free port (`test/server/h3.ts`), against the same test databases.
- `test/scripts.test.ts`: each script run as npm would run it, with the database, models and fetch swapped for ones the test controls.
- `test/app/`: the page in happy-dom, with `fetch` stubbed.
- `e2e/`: Playwright against the production build and a real Postgres. Three servers run side by side (documents loaded, empty database, no database), filled from `e2e/fixtures/`, in a desktop and a phone-sized browser.

Coverage thresholds are in `vitest.config.ts` and fail the run if coverage drops.

## How CI gates a change

`.github/workflows/ci.yml` runs five jobs on every pull request and push to `main`:

| Job | What it proves |
|---|---|
| Typecheck | `tsc` over the engine, scripts and tests, then `nuxt typecheck`. |
| Unit tests | Vitest with coverage, against a real Postgres with pgvector. |
| Build | The plain production build. |
| E2E | Playwright against that build. |
| Ingest and score | The real sources and the real models: ingest twice, score both sets against their floors, then `build:function` and its size check. |

All five are required on `main` by `.github/rulesets/main.json`. `refresh.yml` runs the ingest and both scores against the live database every morning and reports the figures to the platform. `nightshift.yml` starts one agent a night on an approved issue; it opens pull requests that go through the same five checks.
