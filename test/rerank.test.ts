import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LoadOptions } from '../engine/models';

// The runtime's tokenizer and model are replaced. The model scores each pair
// by the length of its passage, so the order of the scores is known.
const runtime = vi.hoisted(() => ({
  loads: 0,
  fail: 0,
  tokenized: [] as Array<{ questions: string[]; options: Record<string, unknown> }>,
  loadedWith: [] as unknown[],
  extra: 0,
}));

vi.mock('../engine/models', () => ({
  withModel: async (model: string, load: (t: unknown, options: LoadOptions) => Promise<unknown>) => {
    runtime.loads += 1;
    if (runtime.fail > 0) {
      runtime.fail -= 1;
      throw new Error(`${model} could not be loaded`);
    }
    const options: LoadOptions = { dtype: 'q8', local_files_only: true };
    return load({
      AutoTokenizer: {
        from_pretrained: async (name: string, opts: unknown) => {
          runtime.loadedWith.push(['tokenizer', name, opts]);
          return (questions: string[], o: Record<string, unknown>) => {
            runtime.tokenized.push({ questions, options: o });
            return { passages: o.text_pair as string[] };
          };
        },
      },
      AutoModelForSequenceClassification: {
        from_pretrained: async (name: string, opts: unknown) => {
          runtime.loadedWith.push(['model', name, opts]);
          // Some models give one more logit than there were pairs; only the first ones count.
          return async (inputs: { passages: string[] }) => ({ logits: { data: Float32Array.from([...inputs.passages.map((p) => p.length), ...Array(runtime.extra).fill(99)]) } });
        },
      },
    }, options);
  },
}));

async function fresh() {
  vi.resetModules();
  return import('../engine/rerank');
}

beforeEach(() => {
  runtime.loads = 0;
  runtime.fail = 0;
  runtime.extra = 0;
  runtime.tokenized.length = 0;
  runtime.loadedWith.length = 0;
});

describe('the reordering model', () => {
  test('reads the question with each passage as a pair, and gives one score per passage', async () => {
    const { localReranker, RERANK_MODEL } = await fresh();
    const r = localReranker();
    expect(r.name).toBe(RERANK_MODEL);
    expect(await r.score('q?', ['a', 'bbb'])).toEqual([1, 3]);
    expect(runtime.tokenized).toEqual([{ questions: ['q?', 'q?'], options: { text_pair: ['a', 'bbb'], padding: true, truncation: true, max_length: 512 } }]);
    expect(runtime.loadedWith).toEqual([
      ['tokenizer', RERANK_MODEL, { local_files_only: true }],
      ['model', RERANK_MODEL, { dtype: 'q8', local_files_only: true }],
    ]);
  });

  test('extra numbers from the model are dropped', async () => {
    const { localReranker } = await fresh();
    runtime.extra = 2;
    expect(await localReranker().score('q', ['ab'])).toEqual([2]);
  });

  test('no passages: no scores, and nothing loaded', async () => {
    const { localReranker } = await fresh();
    expect(await localReranker().score('q', [])).toEqual([]);
    expect(runtime.loads).toBe(0);
  });

  test('loaded once and kept; a failed load is tried again next time', async () => {
    const { localReranker } = await fresh();
    runtime.fail = 1;
    await expect(localReranker().score('q', ['a'])).rejects.toThrow('could not be loaded');
    await localReranker().score('q', ['a']);
    await localReranker().score('q', ['b']);
    expect(runtime.loads).toBe(2);
  });
});

describe('reorder', () => {
  test('best score first, ties in the order they came, and a count mismatch is refused', async () => {
    const { reorder } = await fresh();
    expect(reorder(['a', 'b', 'c', 'd'], [1, 5, 5, -2])).toEqual(['b', 'c', 'a', 'd']);
    expect(reorder([], [])).toEqual([]);
    expect(() => reorder(['a'], [1, 2])).toThrow(/1 items but 2 scores/);
  });

  test('a missing score counts as zero, and negative scores sort below it', async () => {
    const { reorder } = await fresh();
    expect(reorder(['a', 'b', 'c'], [-1, 0, -0.5])).toEqual(['b', 'c', 'a']);
  });

  test('the input is left as it was', async () => {
    const { reorder } = await fresh();
    const items = ['a', 'b'];
    reorder(items, [0, 1]);
    expect(items).toEqual(['a', 'b']);
  });
});
