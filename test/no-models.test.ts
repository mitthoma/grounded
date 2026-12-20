import { describe, expect, test } from 'vitest';
import * as standIn from '../server/no-models';

// What a plain production build has in place of the model runtime and the
// in-process Postgres: everything there, and every attempt to use it refused.
describe('the stand-in for what a deployment leaves out', () => {
  test('says it has no downloaded models', () => {
    expect(standIn.env).toEqual({ cacheDir: null });
  });

  test('every way of loading a model fails cleanly, with the same reason', async () => {
    for (const attempt of [standIn.pipeline('feature-extraction', 'm'), standIn.AutoTokenizer.from_pretrained('m'), standIn.AutoModelForSequenceClassification.from_pretrained('m', {})]) {
      await expect(attempt).rejects.toThrow('The models are not part of this deployment.');
    }
  });

  test('the in-process Postgres cannot be started', async () => {
    await expect(standIn.PGlite.create()).rejects.toThrow('The models are not part of this deployment.');
    expect(standIn.vector).toEqual({});
  });

  test('the model loader, given the stand-in, gives up after one try and says why', async () => {
    const { withModel } = await import('../engine/models');
    let tries = 0;
    await expect(withModel('Xenova/bge-small-en-v1.5', async (t) => { tries += 1; return t.pipeline('feature-extraction', 'Xenova/bge-small-en-v1.5'); }, standIn as never)).rejects.toThrow('not part of this deployment');
    expect(tries).toBe(1);
  });
});
