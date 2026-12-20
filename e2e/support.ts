// What every end-to-end test shares.
//
// The server allows 20 questions a minute from one address, counted by the
// x-forwarded-for header. Each test gets an address of its own, so tests
// never use up each other's allowance and can run in any order.

import { test as base, expect, type APIRequestContext } from '@playwright/test';

let count = 0;

/** An address no other test in this run uses. */
export function freshAddress(worker: number): string {
  count += 1;
  return `10.${worker % 250}.${Math.floor(count / 250) % 250}.${count % 250}`;
}

export const test = base.extend<{ address: string }>({
  // eslint-disable-next-line no-empty-pattern
  address: async ({}, use, info) => {
    await use(freshAddress(info.workerIndex + 1));
  },
  page: async ({ page, address }, use) => {
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
    await use(page);
  },
});

export { expect };

/** Spends this address's whole allowance, so its next question is refused. */
export async function useUpAllowance(request: APIRequestContext, url: string, address: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const res = await request.get(`${url}/api/answer`, { params: { question: 'How is a host checked?' }, headers: { 'x-forwarded-for': address } });
    expect(res.status()).toBe(200);
  }
}

/** The events of a server-sent stream, in order. */
export function parseEvents(body: string): Array<{ event: string; data: unknown }> {
  return body
    .split('\n\n')
    .filter(Boolean)
    .map((frame) => ({ event: /^event: (.+)$/m.exec(frame)?.[1] ?? '', data: JSON.parse(/^data: (.+)$/m.exec(frame)?.[1] ?? 'null') }));
}

export const QUESTIONS = {
  /** Answered from tracker/README.md, "How a host is checked". */
  answered: 'How does the tracker decide a website supports post-quantum key exchange?',
  answeredQuote: 'The tracker decides that a website supports post-quantum key exchange when its TLS handshake completes with a hybrid group.',
  /** Answered from nightshift/README.md. */
  nightshift: 'Who can give a nightshift agent its instructions?',
  nightshiftQuote: 'Only the repository owner can give a nightshift agent its instructions, by writing an issue and labeling it nightshift.',
  /** Two of its four meaningful words appear in no document. */
  unfamiliar: 'How many employees work on nightshift?',
} as const;
