import { afterEach, describe, expect, test, vi } from 'vitest';
import { fetchText, MAX_BYTES } from '../engine/ingest';

// No request leaves the machine: fetch is replaced for every test here.
afterEach(() => {
  vi.unstubAllGlobals();
});

const respond = (body: BodyInit | null, init: ResponseInit = {}) => {
  const fake = vi.fn(async () => new Response(body, init));
  vi.stubGlobal('fetch', fake);
  return fake;
};

describe('fetchText', () => {
  test('asks for text, refuses to follow a redirect, and gives up after a while', async () => {
    const fake = respond('# Hello', { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
    expect(await fetchText('https://raw.example.test/a.md')).toBe('# Hello');
    const [url, init] = fake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://raw.example.test/a.md');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ accept: 'text/plain, text/markdown, */*;q=0.1' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test('any text type is fine, and so is any type that names a character set', async () => {
    respond('plain', { headers: { 'content-type': 'text/plain' } });
    expect(await fetchText('https://x.test/a')).toBe('plain');
    respond('{"a":1}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
    expect(await fetchText('https://x.test/a')).toBe('{"a":1}');
  });

  test('a page that is not text is refused, naming what it was', async () => {
    respond(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/octet-stream' } });
    await expect(fetchText('https://x.test/bin')).rejects.toThrow('https://x.test/bin is application/octet-stream, not text.');
    respond(new Uint8Array([1]), { headers: { 'content-type': '' } });
    await expect(fetchText('https://x.test/none')).rejects.toThrow('https://x.test/none is of no stated type, not text.');
  });

  test('an error status is refused, naming it', async () => {
    respond('gone', { status: 404, headers: { 'content-type': 'text/plain' } });
    await expect(fetchText('https://x.test/gone')).rejects.toThrow('404 from https://x.test/gone');
  });

  test('anything over the size limit is refused; up to it is fine', async () => {
    respond('a'.repeat(MAX_BYTES), { headers: { 'content-type': 'text/plain' } });
    expect(await fetchText('https://x.test/at-limit')).toHaveLength(MAX_BYTES);
    respond('a'.repeat(MAX_BYTES + 1), { headers: { 'content-type': 'text/plain' } });
    await expect(fetchText('https://x.test/big')).rejects.toThrow(`https://x.test/big is larger than ${MAX_BYTES} bytes.`);
  });

  test('bytes that are not UTF-8 are refused rather than quoted wrongly', async () => {
    respond(new Uint8Array([0x48, 0x69, 0xff, 0xfe]), { headers: { 'content-type': 'text/plain' } });
    await expect(fetchText('https://x.test/latin1')).rejects.toThrow();
  });

  test('a failure to connect is passed on as it came', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(fetchText('https://x.test/down')).rejects.toThrow('fetch failed');
  });
});
