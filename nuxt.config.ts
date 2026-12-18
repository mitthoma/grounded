import { fileURLToPath } from 'node:url';

// One page and three server routes. Everything that decides an answer lives
// in engine/, which knows nothing about Nuxt, so it can be tested on its own.

// The model runtime is too large for a serverless function, so a production
// build leaves it out unless told otherwise. See server/no-models.ts.
const withModels = process.env.GROUNDED_MODELS === 'local' || process.env.NODE_ENV !== 'production';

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
    alias: withModels ? {} : Object.fromEntries(['@huggingface/transformers', '@electric-sql/pglite', '@electric-sql/pglite-pgvector'].map((name) => [name, fileURLToPath(new URL('./server/no-models.ts', import.meta.url))])),
    // When the real runtime is kept, it is loaded from node_modules at run time rather than bundled.
    externals: withModels ? { external: ['@huggingface/transformers', 'onnxruntime-node', 'sharp'] } : {},
  },
});
