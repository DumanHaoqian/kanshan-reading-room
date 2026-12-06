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

test('Kanshan stands in the corner; a tap opens his guide to the reading mode, which ends on the post in view', async () => {
  const page = await browser.newPage({viewport:{width:1280, height:800}});
  // A returning reader who has taken the tour; first visits are covered in reader-guide.cjs.
  await page.addInitScript(() => localStorage.setItem('kanshan.guide.v1', JSON.stringify({homeDismissed:true, readerDone:true})));
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(home);
    await page.locator('.feed-card').first().waitFor();
    const pet = page.getByRole('button', {name:'刘看山：怎么进入阅读模式'});
    assert.match(await pet.locator('img').getAttribute('src'), /official-idle-poster\.webp$/, 'the corner shows Kanshan himself');
    const guide = page.getByRole('dialog', {name:/我来带路/});
    assert.ok(await guide.isHidden());
    await pet.click();
    await guide.waitFor();
    assert.equal(await pet.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await guide.locator('.home-guide-steps b').allTextContents(), ['点开文章', '点「陪读」', '翻开书本']);
    const go = guide.getByRole('link', {name:'带我读这篇'});
    assert.ok(await go.evaluate(el => el === document.activeElement), 'focus moves into the guide');
    const href = await go.getAttribute('href');
    const id = new URLSearchParams(href.split('?')[1]).get('sample');
    assert.match(href, /^index\.html\?sample=.+&reader=1$/);
    const title = await page.locator(`.feed-card[data-sample-id="${id}"] h2`).first().textContent();
    assert.equal(await guide.locator('.home-guide-pick strong').textContent(), title, 'the guide names the post it opens');
    const [bubble, him] = [await guide.boundingBox(), await pet.boundingBox()];
    assert.ok(bubble.y + bubble.height <= him.y && bubble.x + bubble.width <= 1280, 'the bubble sits above him, inside the window');
    await page.keyboard.press('Escape');
    await guide.waitFor({state:'hidden'});
    assert.ok(await pet.evaluate(el => el === document.activeElement), 'Escape returns focus to him');
    await pet.click();
    await guide.waitFor();
    await page.mouse.click(640, 30); // an empty spot in the top bar
    await guide.waitFor({state:'hidden'});
    assert.equal(await pet.getAttribute('aria-expanded'), 'false');
    await pet.click();
    await guide.getByRole('button', {name:'知道了'}).click();
    await guide.waitFor({state:'hidden'});
    await pet.click();
    await go.click();
    await page.waitForURL(url => url.pathname.endsWith('/index.html') && url.searchParams.get('reader') === '1', {waitUntil:'commit'});
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
