// The page, as a reader uses it: in a desktop browser and on a phone.

import { origin, sourceUrl } from './database';
import { expect, QUESTIONS, test, useUpAllowance } from './support';

const STARTS = [
  'How does the tracker decide a website supports post-quantum key exchange?',
  'Who can give a nightshift agent its instructions?',
  'How many employees work on nightshift?',
];

test.describe('arriving', () => {
  test('the page says what it is, and lists every document it can quote', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    // The page asks the server to load the models on arrival. Here they are absent, which is not an error.
    const models = page.waitForResponse((r) => r.url().endsWith('/api/models'));
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    expect((await models).status()).toBe(200);
    await expect(page).toHaveTitle('Grounded');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ask the documents, get their own words back.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Every sentence of the answer is a quote/);

    const box = page.getByRole('textbox', { name: 'Your question' });
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute('maxlength', '400');
    await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeEnabled();

    const starts = page.getByRole('list', { name: 'Questions to start with' }).getByRole('button');
    await expect(starts).toHaveText(STARTS);

    await expect(page.getByText(/^Searching \d+ passages from 3 documents\.$/)).toBeVisible();
    const documents = page.getByRole('region', { name: 'The documents' });
    await expect(documents.getByRole('heading', { name: 'The documents' })).toBeVisible();
    for (const id of ['nightshift/README.md', 'platform/README.md', 'tracker/README.md']) {
      await expect(documents.getByRole('link', { name: id })).toHaveAttribute('href', sourceUrl(id));
    }
    await expect(documents.getByRole('listitem')).toHaveCount(3);
    await expect(documents.getByRole('listitem').first()).toContainText(/Fixture publisher, \d+ passages, fetched Dec 17, 2026/);

    expect(errors).toEqual([]);
  });

  test('a page that does not exist answers 404', async ({ page }) => {
    const res = await page.goto('/no-such-page');
    expect(res?.status()).toBe(404);
  });

  test('nothing on the page is wider than the screen', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'What the documents say' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('asking', () => {
  test('a typed question is answered with a quote, shown where it sits in its source', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(`  ${QUESTIONS.answered}  `);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'What the documents say' })).toBeVisible();
    await expect(page.getByText('Found by matching words. The model that also matches meaning is not running here.')).toBeVisible();
    const rows = page.locator('ol.rows > li');
    await expect(rows).toHaveCount(1);
    const row = rows.first();
    await expect(row.locator('.said')).toHaveText(`1${QUESTIONS.answeredQuote}`);
    await expect(row.getByRole('link', { name: 'tracker/README.md' })).toHaveAttribute('href', sourceUrl('tracker/README.md'));
    await expect(row.locator('.section')).toHaveText('The tracker > How a host is checked');
    await expect(row.locator('mark')).toHaveText(QUESTIONS.answeredQuote);
    await expect(row.locator('.passage')).toContainText('so a finished handshake is the proof');
    await expect(page.locator('.verdict')).toHaveText(/^\s*1 of 1\s+sentence is a word-for-word quote from the passage shown with it\.\s+Checked after the answer was built\.\s*$/);
    await expect(page.locator('.verdict')).not.toHaveClass(/bad/);

    // The question is trimmed, kept in the box, and in the address so it can be shared.
    await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue(QUESTIONS.answered);
    expect(new URL(page.url()).searchParams.get('question')).toBe(QUESTIONS.answered);
    // The starting questions go once something has been asked.
    await expect(page.getByRole('list', { name: 'Questions to start with' })).toHaveCount(0);
  });

  test('pressing Enter in the box asks, with the keyboard alone', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused();
    await page.keyboard.type(QUESTIONS.nightshift);
    await page.keyboard.press('Enter');
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.nightshiftQuote);
    await expect(page.locator('section.result')).toHaveAttribute('aria-live', 'polite');
  });

  test('a starting question can be asked with one press', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: STARTS[1] }).click();
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.nightshiftQuote);
    await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue(STARTS[1]);
  });

  test('a link with a question in it asks that question on arrival', async ({ page }) => {
    await page.goto(`/?question=${encodeURIComponent(QUESTIONS.answered)}`);
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.answeredQuote);
    await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue(QUESTIONS.answered);
  });

  test('a question asked twice replaces the first answer rather than adding to it', async ({ page }) => {
    await page.goto('/');
    const box = page.getByRole('textbox', { name: 'Your question' });
    await box.fill(QUESTIONS.answered);
    await box.press('Enter');
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.answeredQuote);
    await box.fill(QUESTIONS.nightshift);
    await box.press('Enter');
    await expect(page.locator('ol.rows > li')).toHaveCount(1);
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.nightshiftQuote);
    expect(new URL(page.url()).searchParams.get('question')).toBe(QUESTIONS.nightshift);
  });

  test('an empty question is not sent', async ({ page }) => {
    let sent = 0;
    page.on('request', (req) => {
      if (req.url().endsWith('/api/ask')) sent += 1;
    });
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill('    ');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Questions to start with' })).toBeVisible();
    expect(sent).toBe(0);
  });

  test('what the search looked at can be opened, and shows that meaning was not searched', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    const details = page.locator('details');
    await expect(details.locator('table')).toBeHidden();
    await details.getByText('What the search looked at').click();
    const table = details.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader')).toHaveText(['Passage', 'By words', 'By meaning']);
    const first = table.getByRole('row').nth(1);
    await expect(first).toHaveClass(/used/);
    await expect(first.getByRole('cell').nth(0)).toHaveText('tracker/README.md, The tracker > How a host is checked');
    await expect(first.getByRole('cell').nth(1)).toHaveText('1');
    await expect(first.getByRole('cell').nth(2)).toHaveText('not run');
  });

  test('while an answer is on its way the button says so and cannot be pressed again', async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/ask', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    const busy = page.getByRole('button', { name: 'Looking' });
    await expect(busy).toBeDisabled();
    release();
    await expect(page.locator('ol.rows mark')).toHaveText(QUESTIONS.answeredQuote);
    await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeEnabled();
  });
});

test.describe('declining', () => {
  test('a question in words the documents never use is declined, naming the words', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: STARTS[2] }).click();
    await expect(page.getByText('The documents do not say.')).toBeVisible();
    await expect(page.getByText('They never mention “many” or “employees”.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What the documents say' })).toHaveCount(0);
    await expect(page.locator('.verdict')).toHaveCount(0);
  });

  test('one unknown word among known ones is named alone', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill('Do zebras work on nightshift?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByText('They never mention “zebras”.')).toBeVisible();
  });

  test('a question that shares no word with any document is declined as not close', async ({ page }) => {
    // Searching by words alone, nothing is found at all, so there is nothing to weigh the words against.
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill('zebras');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByText('The documents do not say.')).toBeVisible();
    await expect(page.getByText('Nothing in them is close to this question.')).toBeVisible();
  });
});

test.describe('when something goes wrong', () => {
  test('too many questions from one address are refused with the reason', async ({ page, request, address }) => {
    await useUpAllowance(request, origin('ready'), address);
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Too many questions. Wait a minute.');
    await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeEnabled();
  });

  test('a failure while answering is shown, not swallowed', async ({ page }) => {
    await page.route('**/api/ask', (route) =>
      route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: failed\ndata: {"message":"Something went wrong on this end."}\n\n' }),
    );
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Something went wrong on this end.');
  });

  test('a dropped connection says to try again', async ({ page }) => {
    await page.route('**/api/ask', (route) => route.abort('connectionreset'));
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('The connection dropped before the answer finished. Try again.');
  });

  test('an error with no reason in it gets a plain one', async ({ page }) => {
    await page.route('**/api/ask', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }));
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('The question could not be sent. Try again.');
  });

  test('a database with nothing loaded says so, and so does a question asked of it', async ({ page }) => {
    await page.goto(origin('empty'));
    await expect(page.getByRole('alert')).toHaveText('The database is connected but nothing has been loaded yet.');
    await expect(page.getByRole('region', { name: 'The documents' })).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Your question' }).fill(QUESTIONS.answered);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('alert').last()).toHaveText('The database is connected but nothing has been loaded yet.');
  });

  test('a deployment with no database says so', async ({ page }) => {
    await page.goto(origin('none'));
    await expect(page.getByRole('alert')).toHaveText('No database is connected to this deployment yet.');
    await expect(page.getByText(/^Searching/)).toHaveCount(0);
  });
});
