// Fails if the built function is over the size a serverless host accepts, or
// is missing a file it cannot run without. Run after `npm run build:function`.
//
//   npm run function:size

import fs from 'node:fs';
import { checkFunction, LIMIT_MB } from '../engine/function-size';

const dir = process.argv[2] ?? '.vercel/output/functions/__fallback.func';

if (!fs.existsSync(dir)) throw new Error(`${dir} does not exist. Build it first with \`npm run build:function\`.`);
const { mb, parts, missing, over } = checkFunction(dir);
console.log(`The function is ${mb.toFixed(0)} MB. The limit set here is ${LIMIT_MB} MB.`);
for (const part of parts) console.log(`  ${part.mb.toFixed(0).padStart(4)} MB  ${part.name}`);
if (missing.length) console.error(`Missing: ${missing.join(', ')}`);
if (missing.length || over) process.exit(1);
