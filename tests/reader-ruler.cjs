// Run with Node and Playwright: node tests/reader-ruler.cjs [entry URL]
const assert = require('node:assert/strict');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = new URL(process.argv[2] || pathToFileURL(path.resolve(__dirname, '../index.html')));
const article = 'article-2082792378637758790';
let browser;
before(async () => { browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined}); });
after(async () => { await browser?.close(); });

async function openArticle(page, sample = article) {
  const url = new URL(entry);
  url.searchParams.set('sample', sample);
  url.searchParams.set('reader', '1');
  await page.goto(url.href);
  await page.locator('.ks-leaf p').first().waitFor();
}

// 阅读尺 is one of four exclusive page styles; any other style turns it off.
// Turning the ruler on reflows the page; wait until fonts and layout settle so
// word positions measured next are where a click will land.
async function rulerOn(page) {
  await page.locator('.ks-ruler-toggle').click();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}
async function style(page, name) { await page.locator('.ks-style-switch').getByRole('button', {name, exact: true}).click(); }
function rulerSentence(page) {
  return page.evaluate(() => [...(CSS.highlights.get('ks-ruler-sentence') || [])].map(range => range.toString()).join(''));
}
// The ruler repaints a frame after the page turns; give it a moment before reading it.
async function settledSentence(page, expected) {
  await page.waitForFunction(text => [...(CSS.highlights.get('ks-ruler-sentence') || [])]
    .map(range => range.toString()).join('') === text, expected, {timeout: 3000}).catch(() => {});
  return rulerSentence(page);
}
function handle(page) { return page.getByRole('button', {name: '移动阅读尺'}); }
async function wordPosition(block, word) {
  return block.evaluate((el, text) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const start = node.data.indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      const r = range.getBoundingClientRect();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2};
    }
    throw Error('Text not found: ' + text);
  }, word);
}

test('阅读尺 is a fourth style: four colours at standard strength, no settings, and the other styles turn it off', async () => {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  try {
    await openArticle(page);
    const reader = page.locator('.ks-reader');
    const toggle = page.locator('.ks-ruler-toggle');
    const pressed = () => page.locator('.ks-style-switch [aria-pressed="true"]').evaluateAll(els => els.map(el => el.textContent.trim()));
    // The bands go over the plain page without repaginating it.
    await style(page, '原文');
    const pageCount = await page.locator('.ks-counter').innerText();
    const left = page.locator('.ks-leaf').first(), right = page.locator('.ks-leaf').last();
    assert.ok(await handle(page).isHidden());
    await rulerOn(page);
    assert.equal(await page.locator('#ks-ruler-panel, .ks-ruler-panel').count(), 0, 'no settings panel opens');
    assert.deepEqual(await pressed(), ['阅读尺'], 'only the ruler is chosen');
    assert.equal(await reader.getAttribute('data-style'), 'plain', 'under the bands the page is plain');
    const colors = await left.locator('.ks-ruler-band').evaluateAll(els =>
      [...new Set(els.map(el => getComputedStyle(el).backgroundColor))]);
    assert.equal(colors.length, 4);
    assert.ok(await left.locator('.ks-ruler-bands').evaluate(el => Number(getComputedStyle(el).opacity)) > .7, 'standard strength');
    assert.equal(await right.locator('.ks-ruler-band').count(), 0);
    assert.equal(await page.locator('.ks-counter').innerText(), pageCount);

    const text = right.locator('p').filter({hasText: '这里说明一下'});
    const point = await wordPosition(text, '这里');
    await page.mouse.click(point.x, point.y);
    assert.equal(await left.locator('.ks-ruler-band').count(), 0);
    assert.ok(await right.locator('.ks-ruler-band').count() > 0);
    assert.equal(await settledSentence(page, '这里说明一下'), '这里说明一下');
    assert.equal(await page.evaluate(() => CSS.highlights.get('ks-word-key')?.size || 0), 0, '字底提亮 is off');
    await handle(page).press('ArrowDown');
    assert.match(await rulerSentence(page), /细柳镇中学/);
    const grip = await handle(page).boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, point.y, {steps: 8});
    await page.mouse.up();
    assert.equal(await settledSentence(page, '这里说明一下'), '这里说明一下');

    await rulerOn(page);
    assert.deepEqual(await pressed(), ['阅读尺'], 'clicking it again keeps it on');
    for (const name of ['彩字批注', '词首色块', '原文']) {
      await style(page, name);
      assert.deepEqual(await pressed(), [name]);
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('.ks-ruler-band').count(), 0);
      assert.ok(await handle(page).isHidden());
      if (name !== '原文') await rulerOn(page);
    }
  } finally { await page.close(); }
});

test('the ruler and its sentence survive paging, resizing and reloading, and stay with their own article', async () => {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  try {
    await openArticle(page);
    await rulerOn(page);
    const original = page.locator('.ks-leaf:visible p').filter({hasText: '这里说明一下'});
    const mark = await wordPosition(original, '说明');
    await page.mouse.click(mark.x, mark.y);
    await page.locator('.ks-next').click();
    assert.equal(await original.count(), 0);
    assert.ok(await handle(page).isVisible(), 'the next spread has its own movable handle');
    await page.locator('.ks-larger').click();
    await page.setViewportSize({width: 390, height: 780});
    await page.reload();
    await page.locator('.ks-reader[open]').waitFor();
    assert.equal(await page.locator('.ks-ruler-toggle').getAttribute('aria-pressed'), 'true', 'the ruler stays chosen');
    assert.equal(await page.locator('.ks-reader').getAttribute('data-style'), 'plain');
    for (let i = 0; i < 40 && !(await original.count()); i++) await page.locator('.ks-prev').click();
    await original.waitFor();
    assert.equal(await settledSentence(page, '这里说明一下'), '这里说明一下', 'the saved sentence comes back');
    const target = await wordPosition(original, '说明');
    const grip = await handle(page).boundingBox();
    assert.ok(Math.abs(grip.y + grip.height / 2 - target.y) < 17, 'the marker returns to the actual line');
    assert.equal(await page.locator('.ks-font output').innerText(), '17 px');

    await openArticle(page, 'd-opsd');
    assert.notEqual(await rulerSentence(page), '这里说明一下', 'a different article does not inherit it');
  } finally { await page.close(); }
});

test('the ruler keeps adjacent short sentences distinct, while links, selections and tables keep their original behaviour', async () => {
  const page = await browser.newPage({viewport: {width: 1100, height: 780}, reducedMotion: 'reduce'});
  try {
    const url = new URL(entry);
    url.searchParams.set('sample', 'd-opsd');
    await page.goto(url.href);
    await page.locator('#article-body').evaluate(el => {
      el.innerHTML = '<p>窗外雨停了。树叶还挂着水珠。她推开窗。</p><p><a href="#local-reference">资料来源</a></p><table><tr><td>表格中的文字。</td></tr></table>';
    });
    await page.locator('#open-reader').click();
    await rulerOn(page);
    const body = page.locator('.ks-leaf .ks-body').first();
    const text = body.locator('p').first();
    const middle = await wordPosition(text, '树叶');
    await page.mouse.click(middle.x, middle.y);
    const marked = '树叶还挂着水珠。';
    assert.equal(await settledSentence(page, marked), marked);
    const first = await wordPosition(text, '窗外');
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    await page.mouse.move(middle.x, middle.y, {steps: 5});
    await page.mouse.up();
    assert.ok((await page.evaluate(() => getSelection().toString())).includes('雨停'));
    assert.equal(await settledSentence(page, marked), marked);
    await page.evaluate(() => getSelection().removeAllRanges());
    const link = body.getByRole('link', {name: '资料来源'});
    // Observe real hit-testing while keeping this test on the local page.
    await link.evaluate(el => el.addEventListener('click', event => { event.preventDefault(); el.dataset.visited = 'yes'; }));
    await link.click();
    assert.equal(await link.getAttribute('data-visited'), 'yes');
    await body.getByText('表格中的文字。').click();
    assert.equal(await settledSentence(page, marked), marked);
    await style(page, '原文');
    assert.equal(await settledSentence(page, ''), '');
  } finally { await page.close(); }
});

test('with the ruler off, ↑ ↓ mark and move the sentence being read in 原文, 词首色块 and 彩字批注 alike', async () => {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  try {
    await openArticle(page);
    const marked = () => page.evaluate(() => [...(CSS.highlights.get('ks-follow-sentence') || [])].map(r => r.toString()).join(''));
    const save = page.locator('.ks-sentence-save');
    // 阅读尺 sits in the top bar between 原文 and 词首色块.
    const bar = await page.locator('.ks-style-switch > button, .ks-style-switch > .ks-ruler-tools > .ks-ruler-toggle')
      .evaluateAll(items => items.map(item => item.textContent.trim()));
    assert.deepEqual(bar, ['原文', '阅读尺', '词首色块', '彩字批注']);
    assert.equal(await page.locator('.ks-style-switch .ks-mode-icon').count(), 4, 'each has its little picture');
    await style(page, '原文');
    await page.locator('.ks-ruler-toggle').focus();
    assert.ok(await save.isDisabled(), 'nothing to save until a sentence is marked');
    await page.keyboard.press('ArrowDown');
    const first = await marked();
    assert.ok(first.length > 4, 'the first ↓ marks the sentence being read');
    assert.ok(await save.isEnabled());
    await page.keyboard.press('ArrowDown');
    const second = await marked();
    assert.ok(second && second !== first, 'the next ↓ moves on');
    await style(page, '词首色块');
    await page.waitForFunction(text => [...(CSS.highlights.get('ks-follow-sentence') || [])].map(r => r.toString()).join('') === text, second);
    await page.keyboard.press('ArrowDown');
    const third = await marked();
    assert.ok(third && third !== second);
    await style(page, '彩字批注');
    await page.waitForFunction(text => [...(CSS.highlights.get('ks-follow-sentence') || [])].map(r => r.toString()).join('') === text, third);
    await page.locator('.ks-sentence-prev').click();
    assert.equal(await marked(), second);
    // 阅读尺 replaces the style; under its bands ↓ moves the ruler's own marker.
    await rulerOn(page);
    assert.equal(await marked(), '');
    assert.equal(await page.locator('.ks-reader').getAttribute('data-style'), 'plain');
    assert.ok(await save.isEnabled(), 'the sentence under the bands can be saved');
  } finally { await page.close(); }
});
