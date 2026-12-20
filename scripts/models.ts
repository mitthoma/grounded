// Downloads the two models if they are not on disk yet, and runs each once
// to prove it loads. A build that packs the models into a function runs this
// first.
//
//   npm run models

import { DIMENSIONS, localModel, MODEL } from '../engine/embed';
import { localReranker, RERANK_MODEL } from '../engine/rerank';

const started = Date.now();
const [vector] = await localModel().embed(['ready'], 'query');
const [score] = await localReranker().score('Is it ready?', ['It is ready.']);
if (vector?.length !== DIMENSIONS || typeof score !== 'number' || Number.isNaN(score)) throw new Error('A model loaded and did not give a usable answer.');
console.log(`${MODEL} and ${RERANK_MODEL} are on disk and load. ${((Date.now() - started) / 1000).toFixed(1)} s.`);
