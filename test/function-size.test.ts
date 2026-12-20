import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFunction } from '../engine/function-size';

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
