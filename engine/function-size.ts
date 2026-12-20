// What the size check after `npm run build:function` looks at: is the built
// function under the limit, and does it have every file it cannot run without.
// The script prints the answer and sets the exit code; this works it out.

import fs from 'node:fs';
import path from 'node:path';

/** Vercel refuses a function over 250 MB unpacked. This leaves room. */
export const LIMIT_MB = 200;

const RUNTIME_BIN = 'node_modules/onnxruntime-node/bin';
/** The two files 64-bit Linux loads, inside whichever folder the runtime's version keeps them in. */
const RUNTIME_FILES = ['linux/x64/onnxruntime_binding.node', 'linux/x64/libonnxruntime.so.1'];
const MODEL_FILES = [
  'node_modules/@huggingface/transformers/.cache/Xenova/bge-small-en-v1.5/onnx/model_quantized.onnx',
  'node_modules/@huggingface/transformers/.cache/Xenova/ms-marco-MiniLM-L-6-v2/onnx/model_quantized.onnx',
];

export interface FunctionSize {
  mb: number;
  /** The largest packages, biggest first, at most four. */
  parts: { name: string; mb: number }[];
  /** Files the function needs and does not have, as paths from its folder. */
  missing: string[];
  over: boolean;
}

function sizeOf(at: string): number {
  const stat = fs.lstatSync(at);
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  return fs.readdirSync(at).reduce((sum, name) => sum + sizeOf(path.join(at, name)), 0);
}

const isDir = (at: string): boolean => fs.existsSync(at) && fs.statSync(at).isDirectory();

/**
 * The folder under the runtime's bin/ that holds the Linux build. Its name
 * (napi-v6 today) is whatever the runtime's version calls it, so it is found,
 * not named. With no folder holding both files, the one holding the most is
 * named, so the report says which file is missing; with none at all, "*".
 */
export function runtimeFolder(dir: string): string {
  const bin = path.join(dir, RUNTIME_BIN);
  const folders = isDir(bin) ? fs.readdirSync(bin).filter((name) => isDir(path.join(bin, name))).sort() : [];
  const held = (name: string) => RUNTIME_FILES.filter((file) => fs.existsSync(path.join(bin, name, file))).length;
  const best = folders.reduce<string | null>((top, name) => (held(name) > (top === null ? 0 : held(top)) ? name : top), null);
  return best ?? '*';
}

export function checkFunction(dir: string, limitMb: number = LIMIT_MB): FunctionSize {
  const runtime = runtimeFolder(dir);
  const needed = [
    // Written by the host's own build step. Without it the host does not see a build at all.
    '../../config.json',
    ...RUNTIME_FILES.map((file) => `${RUNTIME_BIN}/${runtime}/${file}`),
    ...MODEL_FILES,
  ];
  const missing = needed.filter((file) => !fs.existsSync(path.join(dir, file)));
  const mb = sizeOf(dir) / 1024 / 1024;
  const modules = path.join(dir, 'node_modules');
  const parts = isDir(modules)
    ? fs.readdirSync(modules).map((name) => ({ name, mb: sizeOf(path.join(modules, name)) / 1024 / 1024 })).sort((a, b) => b.mb - a.mb).slice(0, 4)
    : [];
  return { mb, parts, missing, over: mb > limitMb };
}
