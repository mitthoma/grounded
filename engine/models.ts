// Where the two models' files come from.
//
// The runtime keeps downloaded models in a folder inside its own package. If
// a model is already there, it is loaded from disk and the network is never
// touched. That is what a deployed function needs: its copy is put there at
// build time, its disk is read-only, and it should not wait on another
// company's servers to answer a question. If the model is not there yet, as
// on a fresh checkout, it is downloaded once.

import fs from 'node:fs';
import path from 'node:path';

type Runtime = typeof import('@huggingface/transformers');
export interface LoadOptions {
  dtype: 'q8';
  local_files_only: boolean;
}

/** The file every model here cannot run without. Its presence is the test for "already downloaded". */
export const WEIGHTS = path.join('onnx', 'model_quantized.onnx');

/** Where the runtime keeps downloaded models, from the project's folder. A built function carries its copy at the same place inside its own folder. */
export const MODEL_CACHE = 'node_modules/@huggingface/transformers/.cache';

export function isOnDisk(cacheDir: string | null | undefined, model: string): boolean {
  return Boolean(cacheDir) && fs.existsSync(path.join(cacheDir as string, model, WEIGHTS));
}

/**
 * Loads something from the runtime for one model. From disk alone when the
 * model is there. If that fails, for instance because a newer runtime wants
 * a file the folder lacks, it tries once more with the network allowed.
 */
export async function withModel<T>(model: string, load: (runtime: Runtime, options: LoadOptions) => Promise<T>, runtime?: Runtime): Promise<T> {
  const t = runtime ?? (await import('@huggingface/transformers'));
  if (!isOnDisk(t.env?.cacheDir, model)) return load(t, { dtype: 'q8', local_files_only: false });
  try {
    return await load(t, { dtype: 'q8', local_files_only: true });
  } catch {
    return load(t, { dtype: 'q8', local_files_only: false });
  }
}
