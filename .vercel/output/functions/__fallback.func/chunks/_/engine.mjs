import path from 'node:path';
import fs from 'node:fs';

const toVector = (values) => `[${Array.from(values, (v) => Number.isFinite(v) ? v : 0).join(",")}]`;
async function connectPg(url) {
  if (!url) throw new Error("DATABASE_URL is not set.");
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  return {
    query: (text, params) => pool.query(text, params),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await work({ query: (text, params) => client.query(text, params) });
        await client.query("commit");
        return out;
      } catch (err) {
        await client.query("rollback");
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end()
  };
}
path.join(process.cwd(), ".data", "pg");
path.join(process.cwd(), "db", "migrations");

const WEIGHTS = path.join("onnx", "model_quantized.onnx");
function isOnDisk(cacheDir, model) {
  return Boolean(cacheDir) && fs.existsSync(path.join(cacheDir, model, WEIGHTS));
}
async function withModel(model, load, runtime) {
  var _a;
  const t = await import('@huggingface/transformers');
  if (!isOnDisk((_a = t.env) == null ? void 0 : _a.cacheDir, model)) return load(t, { dtype: "q8", local_files_only: false });
  try {
    return await load(t, { dtype: "q8", local_files_only: true });
  } catch {
    return load(t, { dtype: "q8", local_files_only: false });
  }
}

const MODEL = "Xenova/bge-small-en-v1.5";
const QUERY_LEAD = "Represent this sentence for searching relevant passages: ";
let loading$1;
function localModel() {
  return {
    name: MODEL,
    async embed(texts, kind) {
      if (texts.length === 0) return [];
      loading$1 != null ? loading$1 : loading$1 = withModel(MODEL, ({ pipeline }, options) => pipeline("feature-extraction", MODEL, options));
      const extract = await loading$1.catch((err) => {
        loading$1 = void 0;
        throw err;
      });
      const out = [];
      for (let i = 0; i < texts.length; i += 16) {
        const batch = texts.slice(i, i + 16).map((t) => kind === "query" ? QUERY_LEAD + t : t);
        const { data, dims } = await extract(batch, { pooling: "cls", normalize: true });
        const [rows = 0, width = 0] = dims;
        for (let row = 0; row < rows; row++) out.push(data.slice(row * width, (row + 1) * width));
      }
      return out;
    }
  };
}

const RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";
let loading;
function localReranker() {
  return {
    name: RERANK_MODEL,
    async score(question, passages) {
      if (passages.length === 0) return [];
      loading != null ? loading : loading = withModel(RERANK_MODEL, async ({ AutoModelForSequenceClassification, AutoTokenizer }, options) => {
        const tokenizer = await AutoTokenizer.from_pretrained(RERANK_MODEL, { local_files_only: options.local_files_only });
        const model2 = await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, options);
        return { tokenize: tokenizer, model: model2 };
      });
      const { tokenize, model } = await loading.catch((err) => {
        loading = void 0;
        throw err;
      });
      const inputs = tokenize(passages.map(() => question), { text_pair: passages, padding: true, truncation: true, max_length: 512 });
      const { logits } = await model(inputs);
      return Array.from(logits.data).slice(0, passages.length);
    }
  };
}
function reorder(items, scores) {
  if (scores.length !== items.length) throw new Error(`${items.length} items but ${scores.length} scores.`);
  return items.map((item, i) => {
    var _a;
    return { item, score: (_a = scores[i]) != null ? _a : 0, i };
  }).sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.item);
}

let database;
async function useDatabase() {
  const url = process.env.DATABASE_URL;
  if (url) {
    database != null ? database : database = connectPg(url);
  } else {
    return null;
  }
  return database.catch((err) => {
    database = void 0;
    throw err;
  });
}
const models = { embedder: localModel(), reranker: localReranker() };
const NO_DATABASE = "No database is connected to this deployment yet.";

export { NO_DATABASE as N, models as m, reorder as r, toVector as t, useDatabase as u };
//# sourceMappingURL=engine.mjs.map
