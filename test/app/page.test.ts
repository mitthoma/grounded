import { ReadableStream, TextDecoderStream } from 'node:stream/web';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, defineComponent, h, onMounted, ref, Suspense } from 'vue';
import App from '../../app/app.vue';
import Page from '../../app/pages/index.vue';

// The page runs here without Nuxt: the few names Nuxt puts in scope are set
// on globalThis, useFetch returns what a test says /api/sources returned, and
// fetch is a stand-in that answers /api/ask with the frames a test gives it.

interface SourceRow { id: string; title: string; publisher: string; url: string; license: string; fetchedAt: string; passages: number }
const LIBRARY: { sources: SourceRow[]; passages: number; embedded: number } = {
  sources: [
    { id: 'platform/README.md', title: 'The platform', publisher: 'mitthoma', url: 'https://example.test/platform', license: 'MIT', fetchedAt: '2026-12-17T12:00:00.000Z', passages: 2 },
    { id: 'tracker/README.md', title: 'The tracker', publisher: 'mitthoma', url: 'https://example.test/tracker', license: 'MIT', fetchedAt: '2026-12-01T00:00:00.000Z', passages: 3 },
  ],
  passages: 5,
  embedded: 5,
};

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sentence = (n: number, text: string, { verdict = 'quoted', heading = 'The tracker > How a host is checked' } = {}) => ({
  text,
  citation: { n, passageId: n, sourceId: 'tracker/README.md', title: 'The tracker', url: 'https://example.test/tracker', heading },
  context: { before: 'Before. ', after: ' After.' },
  verdict,
});
const search = (retrieval: 'words-and-meaning' | 'words-only', passages: unknown[] = []) => frame('search', { retrieval, passages });

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

type Reply = { ok: boolean; body: ReadableStream<Uint8Array> | null; json: () => Promise<unknown> };
const streamed = (...chunks: string[]): Reply => ({ ok: true, body: streamOf(chunks), json: async () => ({}) });

let reply: (question: string) => Promise<Reply> | Reply;
let fetchMock: ReturnType<typeof vi.fn>;
let useFetchMock: ReturnType<typeof vi.fn>;
let wrapper: VueWrapper | undefined;

function globals({ data = LIBRARY as typeof LIBRARY | null, error = null as null | { statusMessage?: string } } = {}) {
  useFetchMock = vi.fn(async () => ({ data: ref(data), error: ref(error) }));
  fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    if (url === '/api/models') return { ok: true, json: async () => ({}) };
    return reply((JSON.parse(init?.body ?? '{}') as { question: string }).question);
  });
  Object.assign(globalThis, { ref, computed, onMounted, useFetch: useFetchMock, TextDecoderStream });
  vi.stubGlobal('fetch', fetchMock);
}

async function render(): Promise<VueWrapper> {
  wrapper = mount(defineComponent({ render: () => h(Suspense, null, { default: () => h(Page) }) }), { attachTo: document.body });
  await flushPromises();
  return wrapper;
}

async function askWith(w: VueWrapper, question: string): Promise<void> {
  await w.find('input[name="question"]').setValue(question);
  await w.find('form').trigger('submit');
}

/** Lets the answer's stream run to its end and the page draw it. */
const settle = async (w: VueWrapper) => {
  for (let i = 0; i < 10; i++) {
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  await vi.waitFor(() => expect(w.find('button[type="submit"]').text()).toBe('Ask'));
};

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  reply = () => streamed(search('words-only'), frame('done', { refused: false, grounded: true, rate: 1, sentences: 0 }));
  globals();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.unstubAllGlobals();
});

describe('on arrival', () => {
  test('it says what it is, offers questions to start with, and lists the documents', async () => {
    const w = await render();
    expect(w.find('h1').text()).toBe('Ask the documents, get their own words back.');
    expect(w.find('input').attributes()).toMatchObject({ maxlength: '400', 'aria-label': 'Your question', name: 'question' });
    expect(w.findAll('.starts button').map((b) => b.text())).toEqual([
      'How does the tracker decide a website supports post-quantum key exchange?',
      'Who can give a nightshift agent its instructions?',
      'How many employees work on nightshift?',
    ]);
    expect(w.find('.scope').text()).toBe('Searching 5 passages from 2 documents.');
    const rows = w.findAll('.sources li');
    expect(rows.map((r) => r.find('a').text())).toEqual(['platform/README.md', 'tracker/README.md']);
    expect(rows[0]!.find('a').attributes()).toMatchObject({ href: 'https://example.test/platform', rel: 'noopener' });
    expect(rows[0]!.find('span').text()).toBe('mitthoma, 2 passages, fetched Dec 17, 2026');
    expect(rows[1]!.find('span').text()).toBe('mitthoma, 3 passages, fetched Dec 1, 2026');
    expect(w.find('.result').exists()).toBe(false);
    expect(useFetchMock).toHaveBeenCalledWith('/api/sources', { key: 'sources' });
  });

  test('it asks the server to load the models, and does not mind if that fails', async () => {
    fetchMock.mockImplementationOnce(async () => { throw new Error('offline'); });
    const w = await render();
    expect(fetchMock).toHaveBeenCalledWith('/api/models');
    expect(w.find('[role="alert"]').exists()).toBe(false);
  });

  test('a list of documents that did not load says why, or that it did not', async () => {
    globals({ data: null, error: { statusMessage: 'The database is connected but nothing has been loaded yet.' } });
    let w = await render();
    expect(w.find('[role="alert"]').text()).toBe('The database is connected but nothing has been loaded yet.');
    expect(w.find('.sources').exists()).toBe(false);
    expect(w.find('.scope').exists()).toBe(false);
    w.unmount();

    globals({ data: null, error: {} });
    w = await render();
    expect(w.find('[role="alert"]').text()).toBe('The list of documents did not load.');
  });

  test('a link with a question in it asks that question, cut to 400 characters', async () => {
    window.history.replaceState(null, '', `/?question=${encodeURIComponent(`${'q'.repeat(450)}`)}`);
    const w = await render();
    await settle(w);
    const asked = fetchMock.mock.calls.find(([url]) => url === '/api/ask')!;
    expect(JSON.parse((asked[1] as { body: string }).body)).toEqual({ question: 'q'.repeat(400) });
    expect((w.find('input').element as HTMLInputElement).value).toBe('q'.repeat(400));
  });
});

describe('asking', () => {
  test('sends the trimmed question, keeps it in the address, and draws each quote beside its passage', async () => {
    reply = () => streamed(
      search('words-and-meaning', [{ sourceId: 'tracker/README.md', title: 'The tracker', heading: 'The tracker > How a host is checked', wordRank: 1, meaningRank: 2, similarity: 0.8 }]),
      frame('sentence', sentence(1, 'If the **handshake** completes, see [the docs](https://example.test/docs) and `npm test`.')),
      frame('done', { refused: false, grounded: true, rate: 1, sentences: 1 }),
    );
    const w = await render();
    await askWith(w, '   How is a host checked?   ');
    await settle(w);

    const [, init] = fetchMock.mock.calls.find(([url]) => url === '/api/ask')!;
    expect(init).toEqual({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'How is a host checked?' }) });
    expect(window.location.search).toBe(`?question=${encodeURIComponent('How is a host checked?')}`);
    expect((w.find('input').element as HTMLInputElement).value).toBe('How is a host checked?');

    expect(w.find('.result h2').text()).toBe('What the documents say');
    expect(w.find('.how').text()).toBe('Found by matching words and meaning.');
    const row = w.find('.rows li');
    // The Markdown marks come off for reading; the words stay as they were.
    expect(row.find('.said').text()).toBe('1If the handshake completes, see the docs and npm test.');
    expect(row.find('.file a').attributes('href')).toBe('https://example.test/tracker');
    expect(row.find('.section').text()).toBe('The tracker > How a host is checked');
    expect(row.find('.passage').text()).toBe('Before. If the handshake completes, see the docs and npm test. After.');
    expect(row.find('mark').text()).toBe('If the handshake completes, see the docs and npm test.');
    expect(w.find('.verdict').text()).toMatch(/^1 of 1\s+sentence is a word-for-word quote from the passage shown with it\./);
    expect(w.find('.verdict').classes()).not.toContain('bad');
    // The starting questions go once something has been asked.
    expect(w.find('.starts').exists()).toBe(false);
  });

  test('several sentences, one not a quote: the count says so and the verdict is marked', async () => {
    reply = () => streamed(
      search('words-only'),
      frame('sentence', sentence(1, 'The first sentence is quoted word for word.')),
      frame('sentence', sentence(2, 'The second sentence was only supported.', { verdict: 'supported', heading: '' })),
      frame('done', { refused: false, grounded: false, rate: 0.5, sentences: 2 }),
    );
    const w = await render();
    await askWith(w, 'two sentences');
    await settle(w);
    expect(w.find('.how').text()).toBe('Found by matching words. The model that also matches meaning is not running here.');
    expect(w.findAll('.rows li')).toHaveLength(2);
    // With no heading, the section line falls back to the title.
    expect(w.findAll('.rows li')[1]!.find('.section').text()).toBe('The tracker');
    expect(w.find('.verdict').text()).toMatch(/^1 of 2\s+sentences are word-for-word quotes from the passage shown with them\./);
    expect(w.find('.verdict').classes()).toContain('bad');
  });

  test('a frame split across two reads is put back together, and unknown or broken frames are skipped', async () => {
    const whole = frame('sentence', sentence(1, 'A sentence that arrives in two pieces over the wire.'));
    reply = () => streamed(
      search('words-only'),
      whole.slice(0, 20),
      whole.slice(20),
      frame('progress', { ignored: true }),
      'event: sentence\n\n',
      frame('done', { refused: false, grounded: true, rate: 1, sentences: 1 }),
    );
    const w = await render();
    await askWith(w, 'pieces');
    await settle(w);
    expect(w.findAll('.rows li').map((r) => r.find('mark').text())).toEqual(['A sentence that arrives in two pieces over the wire.']);
  });

  test('a starting question is asked with one press', async () => {
    const w = await render();
    await w.findAll('.starts button')[1]!.trigger('click');
    await settle(w);
    const asked = fetchMock.mock.calls.find(([url]) => url === '/api/ask')!;
    expect(JSON.parse((asked[1] as { body: string }).body).question).toBe('Who can give a nightshift agent its instructions?');
  });

  test('an empty question is not sent', async () => {
    const w = await render();
    await askWith(w, '    ');
    await flushPromises();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/ask')).toHaveLength(0);
    expect(w.find('.starts').exists()).toBe(true);
  });

  test('while an answer is on its way the button says so, and a second question waits', async () => {
    let finish!: (r: Reply) => void;
    reply = () => new Promise<Reply>((resolve) => { finish = resolve; });
    const w = await render();
    await askWith(w, 'first');
    await flushPromises();
    const button = w.find('button[type="submit"]');
    expect(button.text()).toBe('Looking');
    expect(button.attributes('disabled')).toBeDefined();
    await askWith(w, 'second');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/ask')).toHaveLength(1);
    finish(streamed(search('words-only'), frame('done', { refused: false, grounded: true, rate: 1, sentences: 0 })));
    await settle(w);
    expect(button.attributes('disabled')).toBeUndefined();
  });

  test('a new question clears the last answer before the new one arrives', async () => {
    reply = (q) => streamed(search('words-only'), frame('sentence', sentence(1, `An answer to the question called ${q}.`)), frame('done', { refused: false, grounded: true, rate: 1, sentences: 1 }));
    const w = await render();
    await askWith(w, 'alpha');
    await settle(w);
    await askWith(w, 'beta');
    await settle(w);
    expect(w.findAll('.rows mark').map((m) => m.text())).toEqual(['An answer to the question called beta.']);
  });
});

describe('what the search looked at', () => {
  test('each passage with its place in each list, the ones quoted marked', async () => {
    reply = () => streamed(
      search('words-and-meaning', [
        { sourceId: 'tracker/README.md', title: 'The tracker', heading: 'The tracker > How a host is checked', wordRank: 1, meaningRank: null, similarity: 0.7 },
        { sourceId: 'platform/README.md', title: 'The platform', heading: '', wordRank: null, meaningRank: 1, similarity: 0.6 },
      ]),
      frame('sentence', sentence(1, 'The sentence quoted from the tracker passage.')),
      frame('done', { refused: false, grounded: true, rate: 1, sentences: 1 }),
    );
    const w = await render();
    await askWith(w, 'looked');
    await settle(w);
    const rows = w.findAll('table.looked tbody tr');
    expect(rows.map((r) => r.findAll('td').map((td) => td.text()))).toEqual([
      ['tracker/README.md, The tracker > How a host is checked', '1', 'not found'],
      ['platform/README.md', 'not found', '1'],
    ]);
    expect(rows[0]!.classes()).toContain('used');
    expect(rows[1]!.classes()).not.toContain('used');
  });

  test('with words only, the meaning column says it was not run', async () => {
    reply = () => streamed(search('words-only', [{ sourceId: 'tracker/README.md', title: 'The tracker', heading: 'H', wordRank: 2, meaningRank: null, similarity: null }]), frame('done', { refused: false, grounded: true, rate: 1, sentences: 0 }));
    const w = await render();
    await askWith(w, 'words');
    await settle(w);
    expect(w.findAll('table.looked td').map((td) => td.text())).toEqual(['tracker/README.md, H', '2', 'not run']);
  });
});

describe('declining', () => {
  const declined = (why: string, missing: string[]) => () =>
    streamed(search('words-only'), frame('declined', { why, missing }), frame('done', { refused: true, grounded: true, rate: null, sentences: 0 }));

  test.each<[string, string[], string]>([
    ['unfamiliar-words', ['zebras'], 'They never mention “zebras”.'],
    ['unfamiliar-words', ['many', 'employees'], 'They never mention “many” or “employees”.'],
    ['unfamiliar-words', ['a1', 'b2', 'c3'], 'They never mention “a1”, “b2” or “c3”.'],
    ['unfamiliar-words', [], 'The question uses words they never use.'],
    ['nothing-to-quote', [], 'The closest passages are tables or code, with no sentence to quote.'],
    ['nothing-close', [], 'Nothing in them is close to this question.'],
  ])('%s %j: says the documents do not say, and why', async (why, missing, text) => {
    reply = declined(why, missing);
    const w = await render();
    await askWith(w, 'declined');
    await settle(w);
    expect(w.find('.declined .big').text()).toBe('The documents do not say.');
    expect(w.find('.declined .why').text()).toBe(text);
    expect(w.find('.rows').exists()).toBe(false);
    expect(w.find('.verdict').exists()).toBe(false);
  });
});

describe('when something goes wrong', () => {
  test('a failure partway through is shown', async () => {
    reply = () => streamed(search('words-only'), frame('failed', { message: 'Something went wrong on this end.' }));
    const w = await render();
    await askWith(w, 'fails');
    await settle(w);
    expect(w.find('[role="alert"]').text()).toBe('Something went wrong on this end.');
  });

  test('a refusal from the server is shown in its own words', async () => {
    reply = () => ({ ok: false, body: null, json: async () => ({ statusCode: 429, statusMessage: 'Too many questions. Wait a minute.' }) });
    const w = await render();
    await askWith(w, 'too many');
    await settle(w);
    expect(w.find('[role="alert"]').text()).toBe('Too many questions. Wait a minute.');
    expect(w.find('.result').exists()).toBe(false);
  });

  test('a refusal with no reason in it, or an answer with no body, gets a plain one', async () => {
    reply = () => ({ ok: false, body: null, json: async () => { throw new Error('not json'); } });
    let w = await render();
    await askWith(w, 'html error');
    await settle(w);
    expect(w.find('[role="alert"]').text()).toBe('The question could not be sent. Try again.');
    w.unmount();

    reply = () => ({ ok: true, body: null, json: async () => ({}) });
    w = await render();
    await askWith(w, 'no body');
    await settle(w);
    expect(w.find('[role="alert"]').text()).toBe('The question could not be sent. Try again.');
  });

  test('a dropped connection says to try again, and the next question clears the message', async () => {
    reply = () => { throw new Error('network'); };
    const w = await render();
    await askWith(w, 'dropped');
    await settle(w);
    expect(w.find('[role="alert"]').text()).toBe('The connection dropped before the answer finished. Try again.');
    reply = () => streamed(search('words-only'), frame('done', { refused: false, grounded: true, rate: 1, sentences: 0 }));
    await askWith(w, 'again');
    await settle(w);
    expect(w.find('[role="alert"]').exists()).toBe(false);
  });
});

describe('the app shell', () => {
  test('renders whichever page the route gives it', () => {
    const w = mount(App, { global: { stubs: { NuxtPage: defineComponent({ render: () => h('p', { class: 'stubbed' }, 'the page') }) } } });
    expect(w.find('.stubbed').text()).toBe('the page');
    w.unmount();
  });
});
