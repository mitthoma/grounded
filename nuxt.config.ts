import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL } from './engine/embed';
import { MODEL_CACHE, WEIGHTS } from './engine/models';
import { RERANK_MODEL } from './engine/rerank';

// One page and a few server routes. Everything that decides an answer lives
// in engine/, which knows nothing about Nuxt, so it can be tested on its own.

// What a production build does about the two models, set by GROUNDED_MODELS:
//
//   (unset)   Leaves the model runtime out. The search runs on words alone.
//   local     Keeps the runtime. Models are downloaded on first use. For a server with a disk.
//   function  Keeps the runtime, cut down to what a Linux serverless function runs, and packs
//             the downloaded models in beside it. `npm run build:function` does this.
const mode = process.env.NODE_ENV !== 'production' ? 'local' : (process.env.GROUNDED_MODELS ?? 'none');
const withModels = mode === 'local' || mode === 'function';

const standIn = fileURLToPath(new URL('./server/no-models.ts', import.meta.url));
// The in-process Postgres is for `nuxt dev` and the scripts. A deployed build always talks to a real server.
const leftOut = ['@electric-sql/pglite', '@electric-sql/pglite-pgvector', ...(withModels ? [] : ['@huggingface/transformers'])];

const RUNTIME = path.join('node_modules', 'onnxruntime-node', 'bin');
// The model names and the folder they are kept in come from the engine, so the build and the code that loads them cannot disagree.
const MODELS = [MODEL, RERANK_MODEL];

/**
 * The runtime ships builds for five platforms, plus GPU libraries that are
 * larger than everything else here together. A serverless function is 64-bit
 * Linux with no GPU and has a size limit, so only that build's two files stay.
 */
function keepOnlyLinuxCpu(serverDir: string): void {
  const bin = path.join(serverDir, RUNTIME);
  if (!fs.existsSync(bin)) throw new Error(`The model runtime is not in the build at ${bin}.`);
  const keep = new Set(['libonnxruntime.so.1', 'libonnxruntime_providers_shared.so', 'onnxruntime_binding.node']);
  for (const napi of fs.readdirSync(bin)) {
    for (const platform of fs.readdirSync(path.join(bin, napi))) {
      if (platform !== 'linux') fs.rmSync(path.join(bin, napi, platform), { recursive: true });
    }
    const linux = path.join(bin, napi, 'linux');
    for (const arch of fs.readdirSync(linux)) {
      if (arch !== 'x64') fs.rmSync(path.join(linux, arch), { recursive: true });
      else for (const file of fs.readdirSync(path.join(linux, arch))) if (!keep.has(file)) fs.rmSync(path.join(linux, arch, file));
    }
    if (!fs.existsSync(path.join(linux, 'x64', 'onnxruntime_binding.node'))) throw new Error('The Linux build of the model runtime is missing.');
  }
  // The image library the runtime imports and this app never calls: keep the one build Linux loads.
  const img = path.join(serverDir, 'node_modules', '@img');
  if (fs.existsSync(img)) for (const name of fs.readdirSync(img)) if (/musl|wasm32/.test(name)) fs.rmSync(path.join(img, name), { recursive: true });
}

/** Puts the downloaded models where the runtime looks first, so the function never fetches them. */
function packModels(serverDir: string): void {
  for (const model of MODELS) {
    const from = path.join(MODEL_CACHE, model);
    if (!fs.existsSync(path.join(from, WEIGHTS))) throw new Error(`${model} has not been downloaded. Run \`npm run models\` first.`);
    fs.cpSync(from, path.join(serverDir, MODEL_CACHE, model), { recursive: true });
  }
}

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  telemetry: false,
  css: ['@fontsource-variable/instrument-sans', '@fontsource-variable/source-serif-4', '~/assets/main.css'],
  app: {
    head: {
      title: 'Grounded',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Ask a question of a set of documents. Every sentence of the answer is a quote, and shows where it came from.' },
        { name: 'theme-color', content: '#0e1522' },
      ],
    },
  },
  nitro: {
    alias: Object.fromEntries(leftOut.map((name) => [name, standIn])),
    // When the real runtime is kept, it is loaded from node_modules at run time rather than bundled.
    externals: withModels ? { external: ['@huggingface/transformers', 'onnxruntime-node', 'sharp'] } : {},
  },
  hooks: {
    // Added as one more listener. Setting `nitro.hooks.compiled` instead would replace the
    // host preset's own, which is the step that writes the files the host deploys from.
    'nitro:init'(nitro) {
      if (mode !== 'function') return;
      nitro.hooks.hook('compiled', () => {
        keepOnlyLinuxCpu(nitro.options.output.serverDir);
        packModels(nitro.options.output.serverDir);
      });
    },
  },
});
