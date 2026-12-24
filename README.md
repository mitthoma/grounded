# grounded

Ask a question of a set of documents. The answer is made of sentences copied from those documents, each shown where it sits in its source. If the documents do not say, it tells you that instead.

That is the whole idea, and the restriction is the point. Most question-answering tools let a model write the answer and attach sources afterwards. This one starts from the other end: nothing is written, only quoted, and a check runs on every answer before it leaves.

## Status

Live at [grounded.mitchell-codes.com](https://grounded.mitchell-codes.com). It answers from nine documents: the READMEs and notes of my own public projects. It runs with no model key, on two small open models that run on the machine it is on, including the deployed one.

A language model that writes answers in its own words is not wired in yet. When it is, it has to pass the same check and beat the numbers below.

## How a question is answered

1. **Search by words.** Postgres full-text search over every passage. A question is a sentence, and almost no passage holds every word of it, so any shared word makes a passage a candidate. Headings count for more than body text.
2. **Search by meaning.** The question and every passage are turned into 384 numbers by a sentence model, stored with pgvector. The nearest passages are candidates too.
3. **Merge.** The two lists do not share a scale, so they are merged by position, not score (reciprocal rank fusion).
4. **Reorder.** A second model reads the question and each of the top ten passages together and puts them in order. Slower, better, and only run on ten.
5. **Decide whether to answer.** If more than a fifth of the question's meaningful words appear nowhere in the documents, or no passage is close, it declines and says which words were the problem.
6. **Quote.** The sentences that best match the question are taken from the top passages, word for word, each with the characters it was copied from.
7. **Check.** Every sentence is compared with the passage it cites. Today each one must be an exact quote. The check also knows how to judge a reworded sentence, which is what a language model's answers will need.

The answer is streamed to the page as events: what the search found, each sentence with its passage, then the verdict.

## How well it works

Two sets of questions, scored by `npm run eval`. The first, `evals/questions.json`, is the one the limits in step 5 were set against, so it flatters them. The second, `evals/held-out.json`, was written afterwards and nothing was adjusted on it. Believe the second column.

| | Tuned on (47 questions) | Held out (25 questions) |
|---|---|---|
| Right passage first | 97% | 88% |
| Right passage in the top five | 100% | 88% |
| Citations pointing at the answer | 94% | 76% |
| Sentences that passed the check | 100% | 100% |
| Declined when it should | 100% | 75% |

Measured on December 17, 2026, against 98 passages. Both sets are small and I wrote both, about documents I also wrote. A fair reading: the search is good, the quoting is exact, and it still answers one in four questions it should decline.

With no models, searching by words alone, the held-out set gives: right passage first 71%, in the top five 94%, citations 71%, declined 75%.

CI runs both sets on every pull request and fails if a figure falls under its floor in `evals/floor.json`.

Floors miss a change that breaks five questions and stays above all of them, and they make a fuss when one question flips on a set this small. So a pull request is also scored against main: main's code ingests the same documents into a database of its own, answers the same questions, and each question is paired with itself. The job summary lists what broke and what got fixed. It fails when more broke than got fixed and the split is lopsided enough that a change as likely to help as hurt would land there less than 5% of the time (an exact McNemar test, `engine/compare.ts`). Five broken and none fixed fails. Three doesn't, and gets read instead. `npm run eval:diff -- main.json mine.json` does the same on a laptop.

## What it does not do

- **It does not write.** An answer is one to three quoted sentences. It will not summarise, combine two passages into one thought, or answer "how many" by counting.
- **It can quote the wrong sentence.** Every quote is real. Whether it answers the question is what the table above measures, and the answer is "usually".
- **It only knows Markdown.** No PDFs, no web pages yet.
- **The first question after a quiet spell is slower.** The deployed function carries both models, and one that has not run for a while has to load them. That took 0.6 seconds the one time it was measured. The page asks for the loading when it opens, so it is usually done before a question is typed.
- **"Declined" is a judgement about words.** A question phrased entirely in words the documents use, about something they never address, will get a confident wrong quote.

## Run it

Needs Node 22.18 or newer. No database server and no key.

```bash
npm ci
npm test              # unit tests, on a Postgres that runs inside Node
npm run ingest        # fetch the documents, cut and embed them (downloads two models, about 60 MB, once)
npm run eval          # score the first set; add `-- --set held-out` for the second
npm run dev           # http://localhost:3000
```

With no `DATABASE_URL`, the scripts and `npm run dev` keep a local database in `.data/`. Set `DATABASE_URL` to use a real Postgres with the pgvector extension.

### Ask from a script

The page reads the answer as a stream. A script or an agent can have it as one JSON object instead:

```bash
curl -G 'http://localhost:3000/api/answer' --data-urlencode 'question=How is a host counted as post-quantum?'
```

It has the same four parts the stream sends: `search` (the passages looked at), `declined` (why it declined, or null), `sentences` (each with its source, the exact quote and the text around it), and `check`. Same limits as the page: 400 characters, and 20 questions a minute from one address, counted across both routes.

## Development

Node 24 is what CI runs (`.nvmrc`); anything from 22.18 works.

```bash
npm ci                 # install
npm run dev            # the app at http://localhost:3000, on the local database in .data/
npm run typecheck      # the engine, the tests, and the Nuxt app
npm test               # Vitest: engine, routes and page. No server, no network
npm run test:watch     # the same, again on every save
npm run test:coverage  # with a coverage report in coverage/; fails under the thresholds in vitest.config.ts
npm run build          # the plain production build, words only
npm run test:e2e       # Playwright, against that build
```

The unit tests run on Postgres compiled to run inside Node. To run them against a real server instead, as CI does, set `TEST_DATABASE_URL` to a Postgres with pgvector.

The end-to-end tests need the build and a real Postgres with pgvector. They fill their own schemas from `e2e/fixtures/`, so they never fetch the real documents:

```bash
docker run -d --name grounded-e2e -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=grounded_e2e pgvector/pgvector:pg16
npx playwright install chromium
npm run build
npm run test:e2e       # E2E_DATABASE_URL defaults to postgres://postgres:postgres@localhost:5432/grounded_e2e
```

They start three copies of the server on ports 3100 to 3102: one with documents loaded, one whose database is empty, and one with no database. Each runs in a desktop browser and on a phone-sized screen.

CI runs five jobs on every pull request: Typecheck, Unit tests, Build, E2E, and the ingest-and-score job with the real models. All five are required on `main`; the ruleset is in `.github/rulesets/main.json`.

## Deploy it

1. Import this repo into Vercel as a new project. Leave every build setting alone: `vercel.json` names the build command.
2. Attach a Postgres that has pgvector. Neon does, and its Vercel integration sets `DATABASE_URL`.
3. Save the same database address as a repository secret named `DATABASE_URL`, then run the "Refresh the live database" workflow once from the Actions tab. It creates the tables, fetches the documents, and scores the result.

Until step 2 is done, every API route answers 503 and says no database is connected. Between step 2 and the first refresh, the database is there with nothing in it, and they answer 503 and say that instead.

A Neon address ends in `sslmode=require`. The app hands the driver `verify-full` in its place, which is what the driver does with `require` today and stops doing in its next major version: the server's certificate stays checked either way.

### How the models fit in a function

As installed, the model runtime is 548 MB. A serverless function may be 250. Most of the 548 is GPU libraries and builds for other platforms.

`npm run build:function` downloads the two models if they are not on disk, builds, deletes everything from the runtime except the two files 64-bit Linux loads, and copies the models in beside it. The function comes to 122 MB, and the build fails if it goes over 200.

A model that is already on disk is loaded without touching the network, so the function does not depend on the model hub being up. `GET /api/models` says which search a deployment has.

The plain `npm run build` leaves the runtime out. That build is 2.8 MB and searches by words alone.

## Keeping it current

The documents change whenever their repos do. `.github/workflows/refresh.yml` fetches them again every morning, and whenever the source list or a migration changes on `main`. Unchanged text is skipped, so most mornings it writes nothing.

Everything is fetched before anything is written. If one document cannot be fetched, the database is left as it was and the log names the document. After saving, the workflow scores both question sets against the live database, with the same floors CI uses. A failed night opens one issue, and a second failed night comments on it.

With no `DATABASE_URL` secret, the workflow says so and stops.

After scoring, the workflow sends the figures to [platform](https://github.com/mitthoma/platform), which keeps every run in order. That is how a score sliding over a month would be seen. It sends from `main` only, a failed run is sent marked as failed, and a report that cannot be sent is a warning, not a failure. It needs a repository variable `PLATFORM_URL` and a secret `PLATFORM_REPORT_TOKEN`. Without them it prints what it would have sent.

## The pieces

| Where | What |
|---|---|
| `engine/` | Everything that decides an answer. Plain TypeScript, no framework, all of it under test. |
| `server/` | Five routes: ask (a stream), answer (the same, as one JSON object), the list of documents, health, and which search this deployment has. A small per-address limit on questions. |
| `app/` | One Nuxt page. |
| `db/migrations/` | Two tables: sources and passages. |
| `corpus/sources.json` | What may be quoted, who published it, and on what terms. |
| `evals/` | The two question sets and the floors. |

The models are [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) (MIT) for meaning and [ms-marco-MiniLM-L-6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) (Apache 2.0) for reordering, in the ONNX builds published under the Xenova name, run with transformers.js.

## Not verified

- **The function's read-only disk, on a laptop.** The built function was run with the network cut off and loaded both models. Whether it copes with a disk it cannot write to was only shown on Vercel itself, where it does.
- **Real Postgres.** On a laptop the tests use Postgres compiled to run inside Node, with the real pgvector. CI runs them against a real server. If CI is red, that is the first place to look.
- **Load.** One question takes about half a second on a two-core machine with both models, most of it the reordering step, and a few milliseconds by words alone. Nobody has asked it a hundred at once.

## Not built yet

- A language model writing the answer, behind the same check.
- Documents other than my own, starting with public standards on post-quantum cryptography.
- PDFs.
- A chart of the scores over time. They are recorded; nothing draws them yet.

## Who writes the code

Agents write most of it, through pull requests I review and merge. The rules they work under are in [`AGENTS.md`](AGENTS.md).

[nightshift](https://github.com/mitthoma/nightshift) runs one agent a night on the oldest issue I have written and labeled `nightshift`. It cannot merge, and it cannot touch its own rules, the held-out questions, the floors, or the list of documents. The eval in CI is what tells me whether its change made answers better or worse.
