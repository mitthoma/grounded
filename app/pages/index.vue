<script setup lang="ts">
// The page does one thing: send a question, and draw the answer as it arrives.
// Each sentence comes with the passage it was copied from, and is drawn next
// to it with the quote marked where it sits.

interface Citation { n: number; sourceId: string; title: string; url: string; heading: string; passageId: number }
interface Sentence { text: string; citation: Citation; context: { before: string; after: string }; verdict: 'quoted' | 'supported' | 'unsupported' | 'uncited' }
interface Looked { sourceId: string; title: string; heading: string; wordRank: number | null; meaningRank: number | null; similarity: number | null }
interface Declined { why: 'unfamiliar-words' | 'nothing-close' | 'nothing-to-quote'; missing: string[] }
interface SourceRow { id: string; title: string; publisher: string; url: string; license: string; fetchedAt: string; passages: number }

const STARTS = [
  'How does the tracker decide a website supports post-quantum key exchange?',
  'Who can give a nightshift agent its instructions?',
  'How many employees work on nightshift?',
];

const question = ref('');
const asked = ref('');
const busy = ref(false);
const problem = ref('');
const sentences = ref<Sentence[]>([]);
const looked = ref<Looked[]>([]);
const retrieval = ref<'words-and-meaning' | 'words-only' | ''>('');
const declined = ref<Declined | null>(null);
const done = ref<{ refused: boolean; grounded: boolean; rate: number | null; sentences: number } | null>(null);

const { data: library, error: libraryError } = await useFetch<{ sources: SourceRow[]; passages: number; embedded: number }>('/api/sources', { key: 'sources' });

const quoted = computed(() => sentences.value.filter((s) => s.verdict === 'quoted').length);
const used = computed(() => new Set(sentences.value.map((s) => `${s.citation.sourceId}|${s.citation.heading}`)));
const day = (iso: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
// The sources are Markdown, and a quote is an exact slice of one. For reading, the marks are taken off: the words are untouched.
const plain = (text: string) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '');
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);

const whyDeclined = computed(() => {
  const d = declined.value;
  if (!d) return '';
  if (d.why === 'unfamiliar-words') return d.missing.length ? `They never mention ${list(d.missing.map((w) => `“${w}”`))}.` : 'The question uses words they never use.';
  if (d.why === 'nothing-to-quote') return 'The closest passages are tables or code, with no sentence to quote.';
  return 'Nothing in them is close to this question.';
});

function take(event: string, data: unknown) {
  if (event === 'search') {
    const found = data as { retrieval: 'words-and-meaning' | 'words-only'; passages: Looked[] };
    retrieval.value = found.retrieval;
    looked.value = found.passages;
  } else if (event === 'sentence') sentences.value.push(data as Sentence);
  else if (event === 'declined') declined.value = data as Declined;
  else if (event === 'done') done.value = data as typeof done.value;
  else if (event === 'failed') problem.value = (data as { message: string }).message;
}

async function ask(text = question.value) {
  const q = text.trim();
  if (!q || busy.value) return;
  question.value = q;
  asked.value = q;
  // A question is a link: the address always holds the one on screen.
  window.history.replaceState(null, '', `?question=${encodeURIComponent(q)}`);
  busy.value = true;
  problem.value = '';
  sentences.value = [];
  looked.value = [];
  declined.value = null;
  done.value = null;
  retrieval.value = '';
  try {
    const res = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q }) });
    if (!res.ok || !res.body) {
      const detail = await res.json().catch(() => null);
      problem.value = detail?.statusMessage ?? 'The question could not be sent. Try again.';
      return;
    }
    // Frames are separated by a blank line. A frame can arrive split across reads, so the tail is kept for next time.
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let tail = '';
    for (;;) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      const frames = (tail + value).split('\n\n');
      tail = frames.pop() ?? '';
      for (const frame of frames) {
        const name = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (name && data) take(name, JSON.parse(data));
      }
    }
  } catch {
    problem.value = 'The connection dropped before the answer finished. Try again.';
  } finally {
    busy.value = false;
  }
}

// Opening a link with a question in it asks that question. This also covers
// a form sent before the page's script was ready, which lands here the same way.
onMounted(() => {
  // Loads the two models on the server while the question is being typed. The answer is not needed here.
  fetch('/api/models').catch(() => {});
  const linked = new URLSearchParams(window.location.search).get('question');
  if (linked) ask(linked.slice(0, 400));
});
</script>

<template>
  <main class="page">
    <p class="mark">Grounded<span>.</span></p>
    <h1>Ask the documents, get their own words back.</h1>
    <p class="lede">Every sentence of an answer is a quote, shown where it sits in its source. If the documents do not say, you are told that instead.</p>

    <form class="ask" @submit.prevent="ask()">
      <input v-model="question" type="text" name="question" maxlength="400" autocomplete="off" aria-label="Your question" placeholder="Ask something the documents might answer" />
      <button type="submit" :disabled="busy">{{ busy ? 'Looking' : 'Ask' }}</button>
    </form>
    <ul v-if="!asked" class="starts" aria-label="Questions to start with">
      <li v-for="s in STARTS" :key="s"><button type="button" @click="ask(s)">{{ s }}</button></li>
    </ul>
    <p v-if="library" class="scope">Searching {{ library.passages }} passages from {{ library.sources.length }} documents.</p>
    <p v-else-if="libraryError" class="problem" role="alert">{{ libraryError.statusMessage || 'The list of documents did not load.' }}</p>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>

    <section v-if="asked && (sentences.length || declined || done)" class="result" aria-live="polite">
      <template v-if="declined">
        <div class="declined">
          <p class="big">The documents do not say.</p>
          <p class="why">{{ whyDeclined }}</p>
        </div>
      </template>
      <template v-else>
        <h2>What the documents say</h2>
        <p class="how">{{ retrieval === 'words-only' ? 'Found by matching words. The model that also matches meaning is not running here.' : 'Found by matching words and meaning.' }}</p>
        <ol class="rows">
          <li v-for="s in sentences" :key="s.citation.n" class="row">
            <p class="said"><span class="n">{{ s.citation.n }}</span>{{ plain(s.text) }}</p>
            <div class="thread" aria-hidden="true" />
            <div class="where">
              <p class="file"><a :href="s.citation.url" rel="noopener">{{ s.citation.sourceId }}</a></p>
              <p class="section">{{ s.citation.heading || s.citation.title }}</p>
              <p class="passage">{{ plain(s.context.before) }}<mark>{{ plain(s.text) }}</mark>{{ plain(s.context.after) }}</p>
            </div>
          </li>
        </ol>
        <p v-if="done" class="verdict" :class="{ bad: !done.grounded }">
          <strong>{{ quoted }} of {{ sentences.length }}</strong>
          {{ sentences.length === 1 ? 'sentence is a word-for-word quote' : 'sentences are word-for-word quotes' }} from the passage shown with {{ sentences.length === 1 ? 'it' : 'them' }}. Checked after the answer was built.
        </p>
      </template>

      <details v-if="looked.length">
        <summary>What the search looked at</summary>
        <table class="looked">
          <thead>
            <tr><th scope="col">Passage</th><th scope="col" class="num">By words</th><th scope="col" class="num">By meaning</th></tr>
          </thead>
          <tbody>
            <tr v-for="(p, i) in looked" :key="i" :class="{ used: used.has(`${p.sourceId}|${p.heading}`) }">
              <td>{{ p.sourceId }}<template v-if="p.heading">, {{ p.heading }}</template></td>
              <td class="num">{{ p.wordRank ?? 'not found' }}</td>
              <td class="num">{{ p.meaningRank ?? (retrieval === 'words-only' ? 'not run' : 'not found') }}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </section>

    <section v-if="library" class="sources" aria-labelledby="sources-title">
      <h2 id="sources-title">The documents</h2>
      <p>Nothing outside this list can be quoted. Each was fetched on the date shown and is cut into passages that keep their place in the original.</p>
      <ul>
        <li v-for="s in library.sources" :key="s.id">
          <a :href="s.url" rel="noopener">{{ s.id }}</a>
          <span>{{ s.publisher }}, {{ s.passages }} passages, fetched {{ day(s.fetchedAt) }}</span>
        </li>
      </ul>
    </section>
  </main>
</template>
