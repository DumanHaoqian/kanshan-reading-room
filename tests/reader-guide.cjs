// Run with Node and Playwright: node tests/reader-guide.cjs [entry URL]
const assert = require('node:assert/strict');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const indexEntry = new URL(process.argv[2] || pathToFileURL(path.resolve(__dirname, '../index.html')));
const homeEntry = new URL('home.html', indexEntry);
let browser;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
});
after(async () => { await browser?.close(); });

async function expectInViewport(page, selector) {
  const locator = page.locator(selector);
  await locator.waitFor({ state: 'visible', timeout: 3000 });
  const box = await locator.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(box && box.width > 4 && box.height > 4, `${selector} has dimensions`);
  assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
    `${selector} stays inside ${width}×${height}: ${JSON.stringify(box)}`);
}

test('first-time visitors flow from home welcome into the 5-step reader tour and remember completion', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  try {
    await context.addInitScript(() => { window.__KANSHAN_FORCE_GUIDE = true; });
    const page = await context.newPage();
    await page.goto(homeEntry.href);

    const homeGuide = page.locator('#home-guide');
    await homeGuide.waitFor({ state: 'visible', timeout: 3000 });
    const go = homeGuide.locator('.home-guide-go');
    assert.equal(await go.innerText(), '带我逛逛书房');
    assert.match(await go.getAttribute('href'), /tour=1/);

    await go.click();
    await page.locator('.ks-reader[open]').waitFor({ state: 'visible', timeout: 4000 });
    const card = page.locator('.ks-guide-card');
    await card.waitFor({ state: 'visible', timeout: 3000 });
    assert.ok(!page.url().includes('tour=1'), 'tour=1 query flag is cleaned after launch');

    // Underlying controls remain interactive while the spotlight is open.
    assert.equal(await page.locator('.ks-reader').getAttribute('data-theme'), 'day');
    await page.locator('.ks-reader [data-action="theme"]').click();
    assert.equal(await page.locator('.ks-reader').getAttribute('data-theme'), 'night');

    const expectedTitles = [
      '四种伴读排版与夜读纸面',
      '逐句跟读与金句收藏',
      '33⅓ 转伴读黑胶唱机',
      '句子扭蛋机与阅读盲盒',
      '找我聊全文、换装与知乎登录',
    ];
    for (let i = 0; i < expectedTitles.length; i++) {
      assert.equal(await card.locator('.ks-guide-step-badge').innerText(), `看山导览 · ${i + 1} / 5`);
      assert.equal(await card.locator('.ks-guide-title').innerText(), expectedTitles[i]);
      await expectInViewport(page, '.ks-guide-card');
      await expectInViewport(page, '.ks-guide-spotlight');
      await card.locator('.ks-guide-next').click();
    }

    assert.ok(await card.isHidden(), 'finishing step 5 closes the tour');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kanshan.guide.v1')));
    assert.deepEqual(saved, { homeDismissed: true, readerDone: true });

    // Reloading does not pop the tour up again unsolicited.
    await page.reload();
    await page.locator('.ks-reader[open]').waitFor({ state: 'visible' });
    await page.waitForTimeout(150);
    assert.ok(await card.isHidden(), 'completed tour stays quiet on reload');
  } finally {
    await context.close();
  }
});

test('the top-bar 导览 button replays the tour on narrow screens and Escape closes the tour without exiting the book', async () => {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    const url = new URL(indexEntry.href);
    url.searchParams.set('sample', 'd-opsd');
    url.searchParams.set('reader', '1');
    await page.goto(url.href);
    await page.locator('.ks-reader[open]').waitFor({ state: 'visible' });

    const card = page.locator('.ks-guide-card');
    assert.ok(await card.isHidden(), 'default WebDriver run stays out of existing tests\' way');

    await page.locator('.ks-guide-trigger').click();
    await card.waitFor({ state: 'visible' });
    for (let step = 0; step < 5; step++) {
      if (step > 0) await card.locator(`.ks-guide-dot[data-step="${step}"]`).click();
      await expectInViewport(page, '.ks-guide-card');
      await expectInViewport(page, '.ks-guide-spotlight');
    }

    await page.keyboard.press('Escape');
    assert.ok(await card.isHidden(), 'Escape closes the guide card');
    assert.ok(await page.locator('.ks-reader[open]').isVisible(), 'Escape did not close the book dialog');
  } finally {
    await context.close();
  }
});
