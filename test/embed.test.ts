import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LoadOptions } from '../engine/models';

// The model runtime is replaced by a stand-in pipeline that returns, for each
// text, a row of numbers made from its position in the batch. Each test loads
// the module fresh, because a loaded model is kept for the life of the module.
const runtime = vi.hoisted(() => ({
  loads: 0,
  fail: 0,
  options: [] as LoadOptions[],
  batches: [] as string[][],
  calls: [] as unknown[][],
}));

vi.mock('../engine/models', () => ({
  withModel: async (model: string, load: (t: unknown, options: LoadOptions) => Promise<unknown>) => {
    runtime.loads += 1;
    if (runtime.fail > 0) {
      runtime.fail -= 1;
      throw new Error(`${model} could not be loaded`);
    }
    const options: LoadOptions = { dtype: 'q8', local_files_only: true };
    runtime.options.push(options);
    const pipeline = async (task: string, name: string, opts: LoadOptions) => {
      runtime.calls.push(['pipeline', task, name, opts]);
      return async (texts: string[], how: { pooling: string; normalize: boolean }) => {
        runtime.calls.push(['extract', how]);
        runtime.batches.push(texts);
        const width = 3;
        const data = new Float32Array(texts.length * width).map((_, i) => i);
        return { data, dims: [texts.length, width] };
      };
    };
    return load({ pipeline }, options);
  },
}));

async function fresh() {
  vi.resetModules();
  return import('../engine/embed');
}

beforeEach(() => {
  runtime.loads = 0;
  runtime.fail = 0;
  runtime.options.length = 0;
  runtime.batches.length = 0;
  runtime.calls.length = 0;
});

describe('the sentence model', () => {
  test('a question carries the lead-in the model was trained with; a passage carries none', async () => {
    const { localModel, MODEL } = await fresh();
    const model = localModel();
    expect(model.name).toBe(MODEL);
    await model.embed(['what is it'], 'query');
    await model.embed(['it is this'], 'passage');
    expect(runtime.batches).toEqual([['Represent this sentence for searching relevant passages: what is it'], ['it is this']]);
    expect(runtime.calls).toEqual([
      ['pipeline', 'feature-extraction', 'Xenova/bge-small-en-v1.5', { dtype: 'q8', local_files_only: true }],
      ['extract', { pooling: 'cls', normalize: true }],
      ['extract', { pooling: 'cls', normalize: true }],
    ]);
  });

  test('each text gets its own row of numbers, in order', async () => {
    const { localModel } = await fresh();
    const out = await localModel().embed(['a', 'b'], 'passage');
    expect(out.map((v) => Array.from(v))).toEqual([[0, 1, 2], [3, 4, 5]]);
  });

  test('texts go in batches of 16, so memory stays flat', async () => {
    const { localModel } = await fresh();
    const out = await localModel().embed(Array.from({ length: 40 }, (_, i) => `t${i}`), 'passage');
    expect(runtime.batches.map((b) => b.length)).toEqual([16, 16, 8]);
    expect(out).toHaveLength(40);
  });

  test('nothing to embed loads nothing', async () => {
    const { localModel } = await fresh();
    expect(await localModel().embed([], 'query')).toEqual([]);
    expect(runtime.loads).toBe(0);
  });

  test('the model is loaded once and kept, across every copy of the embedder', async () => {
    const { localModel } = await fresh();
    await localModel().embed(['a'], 'query');
    await localModel().embed(['b'], 'query');
    expect(runtime.loads).toBe(1);
  });

  test('a load that fails is tried again next time, not remembered as failed', async () => {
    const { localModel } = await fresh();
    runtime.fail = 1;
    const model = localModel();
    await expect(model.embed(['a'], 'query')).rejects.toThrow('could not be loaded');
    expect(await model.embed(['a'], 'query')).toHaveLength(1);
    expect(runtime.loads).toBe(2);
  });
});

describe('the stand-in for tests', () => {
  test('gives 384 numbers of unit length per text, the same every time', async () => {
    const { wordHashing, DIMENSIONS } = await fresh();
    const e = wordHashing();
    const [a, again, b] = await e.embed(['the scanner checks hosts', 'the scanner checks hosts', 'pasta recipes'], 'passage');
    expect(a).toHaveLength(DIMENSIONS);
    expect(DIMENSIONS).toBe(384);
    expect(Math.hypot(...a!)).toBeCloseTo(1, 5);
    expect(Array.from(again!)).toEqual(Array.from(a!));
    expect(Array.from(b!)).not.toEqual(Array.from(a!));
    expect(e.name).toMatch(/tests only/);
  });

  test('texts sharing words land closer than texts sharing none, and a text with no words is all zeros', async () => {
    const { wordHashing } = await fresh();
    const { cosine } = await import('../engine/words');
    const [a, near, far, empty] = await wordHashing().embed(['host handshake hybrid group', 'host handshake hybrid', 'pasta dinner recipe', 'the of and'], 'query');
    expect(cosine(a!, near!)).toBeGreaterThan(cosine(a!, far!));
    expect(Array.from(empty!).every((x) => x === 0)).toBe(true);
  });
});
