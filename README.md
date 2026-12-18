# grounded

Ask a question of a set of documents. The answer is made of sentences copied from those documents, each shown where it sits in its source. If the documents do not say, it tells you that instead.

That is the whole idea, and the restriction is the point. Most question-answering tools let a model write the answer and attach sources afterwards. This one starts from the other end: nothing is written, only quoted, and a check runs on every answer before it leaves.

## Status

First version. It answers from nine documents: the READMEs and notes of my own public projects. It runs with no model key, on two small open models that run on the machine it is on.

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

## What it does not do

- **It does not write.** An answer is one to three quoted sentences. It will not summarise, combine two passages into one thought, or answer "how many" by counting.
- **It can quote the wrong sentence.** Every quote is real. Whether it answers the question is what the table above measures, and the answer is "usually".
- **It only knows Markdown.** No PDFs, no web pages yet.
- **The deployed site searches by words only.** The two models and their runtime are several hundred megabytes, more than a serverless function may hold. A production build leaves them out and the page says so. They run in CI and on a laptop.
- **"Declined" is a judgement about words.** A question phrased entirely in words the documents use, about something they never address, will get a confident wrong quote.

## Run it

Needs Node 22.18 or newer. No database server and no key.

```bash
npm ci
npm test              # 72 tests, on a Postgres that runs inside Node
npm run ingest        # fetch the documents, cut and embed them (downloads two models, about 60 MB, once)
npm run eval          # score the first set; add `-- --set held-out` for the second
npm run dev           # http://localhost:3000
```

With no `DATABASE_URL`, the scripts and `npm run dev` keep a local database in `.data/`. Set `DATABASE_URL` to use a real Postgres with the pgvector extension.

## Deploy it

1. Import this repo into Vercel as a new project. Leave every build setting alone.
2. Attach a Postgres that has pgvector. Neon does, and its Vercel integration sets `DATABASE_URL`.
3. Save the same database address as a repository secret named `DATABASE_URL`, then run the "Refresh the live database" workflow once from the Actions tab. It creates the tables, fetches the documents, and scores the result.

Until step 2 is done, every API route answers 503 and says no database is connected.

## Keeping it current

The documents change whenever their repos do. `.github/workflows/refresh.yml` fetches them again every morning, and whenever the source list or a migration changes on `main`. Unchanged text is skipped, so most mornings it writes nothing.

Everything is fetched before anything is written. If one document cannot be fetched, the database is left as it was and the log names the document. After saving, the workflow scores both question sets against the live database, with the same floors CI uses. A failed night opens one issue, and a second failed night comments on it.

With no `DATABASE_URL` secret, the workflow says so and stops.

After scoring, the workflow sends the figures to [platform](https://github.com/mitthoma/platform), which keeps every run in order. That is how a score sliding over a month would be seen. It sends from `main` only, a failed run is sent marked as failed, and a report that cannot be sent is a warning, not a failure. It needs a repository variable `PLATFORM_URL` and a secret `PLATFORM_REPORT_TOKEN`. Without them it prints what it would have sent.

## The pieces

| Where | What |
|---|---|
| `engine/` | Everything that decides an answer. Plain TypeScript, no framework, all of it under test. |
| `server/` | Three routes: ask (a stream), the list of documents, health. A small per-address limit on questions. |
| `app/` | One Nuxt page. |
| `db/migrations/` | Two tables: sources and passages. |
| `corpus/sources.json` | What may be quoted, who published it, and on what terms. |
| `evals/` | The two question sets and the floors. |

The models are [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) (MIT) for meaning and [ms-marco-MiniLM-L-6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) (Apache 2.0) for reordering, in the ONNX builds published under the Xenova name, run with transformers.js.

## Not verified

- **Nothing has been deployed.** The production build was run here with no database, and answered 503 as intended. It has not run on Vercel or against Neon.
- **Real Postgres.** On a laptop the tests use Postgres compiled to run inside Node, with the real pgvector. CI runs them against a real server. If CI is red, that is the first place to look.
- **Load.** One question takes about half a second on a two-core machine with both models, most of it the reordering step, and a few milliseconds by words alone. Nobody has asked it a hundred at once.

## Not built yet

- A language model writing the answer, behind the same check.
- Documents other than my own, starting with public standards on post-quantum cryptography.
- PDFs.
- The models running in the deployed function.
- A chart of the scores over time. They are recorded; nothing draws them yet.

## Who writes the code

Agents write most of it, through pull requests I review and merge. The rules they work under are in [`AGENTS.md`](AGENTS.md).

[nightshift](https://github.com/mitthoma/nightshift) runs one agent a night on the oldest issue I have written and labeled `nightshift`. It cannot merge, and it cannot touch its own rules, the held-out questions, the floors, or the list of documents. The eval in CI is what tells me whether its change made answers better or worse.
