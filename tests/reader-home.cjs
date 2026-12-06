// node tests/reader-home.cjs, with Playwright and optional CHROME_PATH.
// The home feed is dealt afresh on every visit, in tiers: long reads first,
// then medium posts, then short ones.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');

const home = pathToFileURL(path.resolve(__dirname, '../home.html')).href;
let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined}); });
after(async () => { await browser?.close(); });

// The feed's sample ids in order, with each one's tier by text length.
async function deal() {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(home);
    await page.locator('.feed-card').first().waitFor();
    const feed = await page.evaluate(() => {
      const lengths = new Map((window.ZHIHU_OFFLINE_ARTICLES || []).map(article =>
        [article.id, article.bodyHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length]));
      return [...document.querySelectorAll('.feed-card[data-sample-id]')].map(card => {
        const length = lengths.get(card.dataset.sampleId) ?? Infinity;
        return {id:card.dataset.sampleId, tier:length >= 3000 ? 0 : length >= 800 ? 1 : 2};
      });
    });
    assert.deepEqual(errors, []);
    return feed;
  } finally { await page.close(); }
}

test('long reads come first, then medium, then short, and each visit deals a new order', async () => {
  const first = await deal(), second = await deal();
  assert.ok(first.length >= 200, `the whole library is in the feed (${first.length})`);
  for (const feed of [first, second]) {
    const tiers = feed.map(card => card.tier);
    assert.deepEqual(tiers, tiers.slice().sort((a, b) => a - b), 'tiers never go back up');
    assert.equal(tiers[0], 0, 'a long read opens the feed');
  }
  assert.deepEqual(first.map(card => card.id).sort(), second.map(card => card.id).sort(), 'the same posts');
  assert.notDeepEqual(first.map(card => card.id), second.map(card => card.id), 'in a different order');
});
