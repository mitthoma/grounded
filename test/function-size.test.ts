import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFunction, LIMIT_MB, runtimeFolder } from '../engine/function-size';

const MODELS = ['Xenova/bge-small-en-v1.5', 'Xenova/ms-marco-MiniLM-L-6-v2'];

/** A made-up build: output/config.json beside output/functions/__fallback.func, which is returned. */
function built({ runtime = 'napi-v6', config = true, models = MODELS }: { runtime?: string; config?: boolean; models?: string[] } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grounded-function-'));
  const dir = path.join(root, 'functions', '__fallback.func');
  const write = (file: string, text = 'x') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  if (config) write(path.join(root, 'config.json'), '{}');
  write(path.join(dir, 'node_modules/onnxruntime-node/bin', runtime, 'linux/x64/onnxruntime_binding.node'));
  write(path.join(dir, 'node_modules/onnxruntime-node/bin', runtime, 'linux/x64/libonnxruntime.so.1'));
  for (const model of models) write(path.join(dir, 'node_modules/@huggingface/transformers/.cache', model, 'onnx/model_quantized.onnx'));
  return dir;
}

describe('the size check on the built function', () => {
  test('with everything present and under the limit, nothing is missing', () => {
    const out = checkFunction(built());
    expect(out.missing).toEqual([]);
    expect(out.over).toBe(false);
    expect(out.parts.map((p) => p.name).sort()).toEqual(['@huggingface', 'onnxruntime-node']);
  });

  test('the runtime folder is found under whatever name its version gives it', () => {
    expect(checkFunction(built({ runtime: 'napi-v9' })).missing).toEqual([]);
  });

  test('a missing model file is named', () => {
    expect(checkFunction(built({ models: MODELS.slice(0, 1) })).missing).toEqual(['node_modules/@huggingface/transformers/.cache/Xenova/ms-marco-MiniLM-L-6-v2/onnx/model_quantized.onnx']);
  });

  test("a missing config.json, which the host's build step writes, is named", () => {
    expect(checkFunction(built({ config: false })).missing).toEqual(['../../config.json']);
  });

  test('a runtime file missing from its folder is named under that folder', () => {
    const dir = built({ runtime: 'napi-v7' });
    fs.rmSync(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v7/linux/x64/libonnxruntime.so.1'));
    expect(checkFunction(dir).missing).toEqual(['node_modules/onnxruntime-node/bin/napi-v7/linux/x64/libonnxruntime.so.1']);
  });

  test('over the limit is over, even with every file there', () => {
    const dir = built();
    fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(2 * 1024 * 1024));
    const out = checkFunction(dir, 1);
    expect(out.missing).toEqual([]);
    expect(out.mb).toBeGreaterThan(1);
    expect(out.over).toBe(true);
  });
});

describe('the size check, at the edges', () => {
  test('a build with no runtime folder at all names the files under "*"', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grounded-function-'));
    const dir = path.join(root, 'functions', '__fallback.func');
    fs.mkdirSync(dir, { recursive: true });
    expect(runtimeFolder(dir)).toBe('*');
    const out = checkFunction(dir);
    expect(out.missing).toContain('node_modules/onnxruntime-node/bin/*/linux/x64/onnxruntime_binding.node');
    expect(out.missing).toContain('../../config.json');
    expect(out.parts).toEqual([]);
    expect(out.over).toBe(false);
  });

  test('of several runtime folders, the one holding the most files is named', () => {
    const dir = built({ runtime: 'napi-v6' });
    const partial = path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v3/linux/x64');
    fs.mkdirSync(partial, { recursive: true });
    fs.writeFileSync(path.join(partial, 'onnxruntime_binding.node'), 'x');
    // A stray file beside the folders is not a folder.
    fs.writeFileSync(path.join(dir, 'node_modules/onnxruntime-node/bin/README'), 'x');
    expect(runtimeFolder(dir)).toBe('napi-v6');
  });

  test('with only partial folders, the fullest is named, so the report says which file is missing', () => {
    const dir = built({ runtime: 'napi-v8' });
    fs.rmSync(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v8/linux/x64/libonnxruntime.so.1'));
    fs.mkdirSync(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v1'), { recursive: true });
    expect(runtimeFolder(dir)).toBe('napi-v8');
  });

  test('a link inside the build counts for nothing, and the largest packages are listed biggest first, four at most', () => {
    const dir = built();
    for (const [name, size] of [['a', 3], ['b', 1], ['c', 4], ['d', 2], ['e', 5]] as const) {
      fs.mkdirSync(path.join(dir, 'node_modules', name), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', name, 'f'), Buffer.alloc(size * 1024 * 1024));
    }
    fs.symlinkSync(path.join(dir, 'node_modules', 'e'), path.join(dir, 'node_modules', 'link'));
    const out = checkFunction(dir);
    expect(out.parts.map((p) => p.name)).toEqual(['e', 'c', 'a', 'd']);
    expect(out.parts[0]!.mb).toBeCloseTo(5, 1);
    expect(out.mb).toBeGreaterThan(15);
    expect(out.mb).toBeLessThan(15.1);
    expect(out.over).toBe(false);
  });

  test('the default limit is the one the script reports', () => {
    expect(LIMIT_MB).toBe(200);
  });
});
