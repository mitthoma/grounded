// Fails if the built function is over the size a serverless host accepts, or
// is missing a file it cannot run without. Run after `npm run build:function`.
//
//   npm run function:size

import fs from 'node:fs';
import path from 'node:path';

/** Vercel refuses a function over 250 MB unpacked. This leaves room. */
const LIMIT_MB = 200;
const dir = process.argv[2] ?? '.vercel/output/functions/__fallback.func';

function sizeOf(at: string): number {
  const stat = fs.lstatSync(at);
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  return fs.readdirSync(at).reduce((sum, name) => sum + sizeOf(path.join(at, name)), 0);
}

if (!fs.existsSync(dir)) throw new Error(`${dir} does not exist. Build it first with \`npm run build:function\`.`);
const needed = [
  // Written by the host's own build step. Without it the host does not see a build at all.
  '../../config.json',
  'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node',
  'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1',
  'node_modules/@huggingface/transformers/.cache/Xenova/bge-small-en-v1.5/onnx/model_quantized.onnx',
  'node_modules/@huggingface/transformers/.cache/Xenova/ms-marco-MiniLM-L-6-v2/onnx/model_quantized.onnx',
];
const missing = needed.filter((file) => !fs.existsSync(path.join(dir, file)));
const mb = sizeOf(dir) / 1024 / 1024;
const parts = fs.readdirSync(path.join(dir, 'node_modules')).map((name) => ({ name, mb: sizeOf(path.join(dir, 'node_modules', name)) / 1024 / 1024 })).sort((a, b) => b.mb - a.mb).slice(0, 4);
console.log(`The function is ${mb.toFixed(0)} MB. The limit set here is ${LIMIT_MB} MB.`);
for (const part of parts) console.log(`  ${part.mb.toFixed(0).padStart(4)} MB  ${part.name}`);
if (missing.length) console.error(`Missing: ${missing.join(', ')}`);
if (missing.length || mb > LIMIT_MB) process.exit(1);
