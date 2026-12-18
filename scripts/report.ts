// Sends this run's scores to the platform, which keeps them in order.
// Run after `npm run eval`. Does nothing, and says so, without a token.
//
//   PLATFORM_URL=https://... PLATFORM_REPORT_TOKEN=... npm run report -- --ok
//
// A failure to send is reported and does not fail the run: the scores are
// still in the log, and tomorrow's run sends its own.

import fs from 'node:fs';
import { buildReport, type ScoreFile } from '../engine/report';

const url = (process.env.PLATFORM_URL ?? '').replace(/\/+$/, '');
const token = process.env.PLATFORM_REPORT_TOKEN ?? '';
const files = ['eval-result.json', 'eval-result.held-out.json'].filter((f) => fs.existsSync(f)).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as ScoreFile);

if (files.length === 0) {
  console.log('No score files here, so there is nothing to report.');
} else {
  const report = buildReport(files, {
    ok: process.argv.includes('--ok'),
    commit: process.env.GITHUB_SHA,
    url: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined,
  });
  if (!url || !token) {
    console.log('PLATFORM_URL or PLATFORM_REPORT_TOKEN is not set, so the report was not sent. It would have been:');
    console.log(JSON.stringify(report, null, 1));
  } else if (!url.startsWith('https://')) {
    console.log('PLATFORM_URL is not https, so the report was not sent.');
  } else {
    try {
      const res = await fetch(`${url}/v1/products/grounded/reports`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(20000),
      });
      const text = (await res.text()).slice(0, 300);
      console.log(res.ok ? `Sent. The platform answered ${res.status}: ${text}` : `::warning::The platform refused the report with ${res.status}: ${text}`);
    } catch (err) {
      console.log(`::warning::The report could not be sent: ${(err as Error).message}`);
    }
  }
}
