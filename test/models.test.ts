import { describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isOnDisk, withModel, WEIGHTS, type LoadOptions } from '../engine/models';

// When no runtime is passed in, the real one is imported. Here it is a stand-in that has downloaded nothing.
vi.mock('@huggingface/transformers', () => ({ env: { cacheDir: null } }));

type Runtime = Parameters<Parameters<typeof withModel>[1]>[0];

function folderWith(model?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grounded-models-'));
  if (model) {
    const file = path.join(dir, model, WEIGHTS);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'not a real model');
  }
  return dir;
}
const runtime = (cacheDir: string | null) => ({ env: { cacheDir } }) as unknown as Runtime;

describe('where a model is loaded from', () => {
  test('a model counts as on disk only when its weights file is there', () => {
    expect(isOnDisk(folderWith('Some/model'), 'Some/model')).toBe(true);
    expect(isOnDisk(folderWith('Some/model'), 'Other/model')).toBe(false);
    expect(isOnDisk(folderWith(), 'Some/model')).toBe(false);
    expect(isOnDisk(null, 'Some/model')).toBe(false);
    expect(isOnDisk(undefined, 'Some/model')).toBe(false);
  });

  test('a model on disk is loaded without the network', async () => {
    const seen: LoadOptions[] = [];
    const out = await withModel('Some/model', async (_t, options) => { seen.push(options); return 'loaded'; }, runtime(folderWith('Some/model')));
    expect(out).toBe('loaded');
    expect(seen).toEqual([{ dtype: 'q8', local_files_only: true }]);
  });

  test('a model not on disk may be downloaded', async () => {
    const seen: LoadOptions[] = [];
    await withModel('Some/model', async (_t, options) => { seen.push(options); return 'loaded'; }, runtime(folderWith()));
    expect(seen).toEqual([{ dtype: 'q8', local_files_only: false }]);
  });

  test('if the copy on disk will not load, it tries once more with the network allowed', async () => {
    const seen: boolean[] = [];
    const out = await withModel('Some/model', async (_t, options) => {
      seen.push(options.local_files_only);
      if (options.local_files_only) throw new Error('a file is missing');
      return 'loaded';
    }, runtime(folderWith('Some/model')));
    expect(out).toBe('loaded');
    expect(seen).toEqual([true, false]);
  });

  test('if both tries fail, the caller gets the failure and can fall back to words', async () => {
    let tries = 0;
    await expect(withModel('Some/model', async () => { tries++; throw new Error('no runtime here'); }, runtime(folderWith('Some/model')))).rejects.toThrow('no runtime here');
    expect(tries).toBe(2);
  });

  test('a runtime that knows of no folder, like the stand-in, is asked once and its failure passed on', async () => {
    let tries = 0;
    await expect(withModel('Some/model', async () => { tries++; throw new Error('The models are not part of this deployment.'); }, runtime(null))).rejects.toThrow('not part of this deployment');
    expect(tries).toBe(1);
  });
});

describe('where a model is loaded from, with the runtime as installed', () => {
  test('with no runtime passed in, the installed one is used, and a model it has not downloaded may be fetched', async () => {
    const seen: LoadOptions[] = [];
    const out = await withModel('Some/model', async (t, options) => {
      seen.push(options);
      return (t as unknown as { env: { cacheDir: unknown } }).env.cacheDir;
    });
    expect(out).toBeNull();
    expect(seen).toEqual([{ dtype: 'q8', local_files_only: false }]);
  });

  test('a runtime with no env at all is treated as having nothing on disk', async () => {
    const seen: boolean[] = [];
    await withModel('Some/model', async (_t, options) => { seen.push(options.local_files_only); return 1; }, {} as Runtime);
    expect(seen).toEqual([false]);
  });
});
