// node tests/reader-gashapon.cjs [entry URL], with Playwright and optional CHROME_PATH.
// Saving sentences, drawing them in rounds, and the capsule machine in the reader.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');

const entry = new URL(process.argv[2] || pathToFileURL(path.resolve(__dirname, '../index.html')));
entry.searchParams.set('sample', 'su-yang');
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath:process.env.CHROME_PATH || undefined,
    args:['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
});
after(async () => { await browser?.close(); });

const saved = [
  {id:'su-yang:1:0', sample:'su-yang', block:1, start:0, end:8, text:'第一句收藏的话。', title:'书名', author:'作者'},
  {id:'other:2:0', sample:'other', block:2, start:0, end:8, text:'第二句收藏的话。', title:'别的书', author:'别人'},
];

async function openBook({sentences = [], look = {}, ...options} = {}) {
  const page = await browser.newPage({viewport:{width:1280, height:820}, ...options});
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('gashapon')) errors.push(message.text()); });
  page.errors = errors;
  await page.addInitScript(([sentences, look]) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('kanshan.collection.sentences', JSON.stringify(sentences));
      localStorage.removeItem('kanshan.collection.round');
      for (const [key, value] of Object.entries(look)) localStorage.setItem('kanshan.pet.' + key, value);
    }
  }, [sentences, look]);
  await page.route('**/api/kanshan/status', route => route.fulfill({json:{chat:false, related:false}}));
  await page.goto(entry.href);
  await page.locator('#open-reader').click();
  await page.waitForFunction(() => document.querySelector('.ks-leaf .ks-body')?.textContent.trim());
  await page.waitForFunction(() => window.KanshanGashapon?.ready, null, {timeout:20000});
  return page;
}

test('each saved sentence is drawn once per round, then a new round begins', async () => {
  const page = await openBook({sentences:saved});
  try {
    const result = await page.evaluate(() => {
      const c = window.KanshanCollection, out = [];
      for (let i = 0; i < 5; i++) { const d = c.draw(); out.push([d.item.id, d.round, d.remaining]); }
      return out;
    });
    const ids = result.map(row => row[0]);
    assert.equal(new Set(ids.slice(0, 2)).size, 2, 'the first round has no repeats');
    assert.equal(new Set(ids.slice(2, 4)).size, 2, 'the second round has no repeats');
    assert.deepEqual(result.map(row => row[1]), [1, 1, 2, 2, 3]);
    assert.deepEqual(result.slice(0, 2).map(row => row[2]), [1, 0]);
    // Removing a sentence takes it out of the current round too.
    const status = await page.evaluate(() => {
      window.KanshanCollection.remove('other:2:0');
      return window.KanshanCollection.status();
    });
    assert.equal(status.total, 1);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('selecting text offers to save the sentence, and the saved sentence is marked', async () => {
  const page = await openBook();
  try {
    await page.evaluate(() => {
      const piece = [...document.querySelectorAll('.ks-leaf .ks-body [data-ks-block]')]
        .find(node => !node.matches('h1,h2,h3') && node.textContent.trim().length > 30);
      const node = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(node, 1); range.setEnd(node, Math.min(node.length, 8));
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
    const chip = page.locator('.ks-save-chip');
    await chip.waitFor();
    await chip.click();
    await page.waitForFunction(() => window.KanshanCollection.status().total === 1);
    const item = await page.evaluate(() => window.KanshanCollection.list()[0]);
    assert.equal(item.sample, 'su-yang');
    assert.ok(item.text.length > 4, 'the whole sentence is kept, not only the selection');
    assert.ok(await page.evaluate(() => CSS.highlights.get('ks-saved-sentence')?.size > 0), 'saved sentences are underlined');
    assert.match(await page.locator('.ks-gacha-machine').getAttribute('aria-label'), /还剩 1 句/);
  } finally { await page.close(); }
});

test('an empty machine explains how to fill it', async () => {
  const page = await openBook();
  try {
    await page.locator('.ks-gacha-machine').click();
    await page.waitForFunction(() => document.querySelector('.ks-gacha-hint').textContent.includes('收藏这句'));
    assert.equal(await page.evaluate(() => window.KanshanGashapon.state), 'idle');
    assert.equal(await page.locator('.ks-pet').getAttribute('data-roaming'), null);
  } finally { await page.close(); }
});

test('Kanshan runs over, turns the knob, and the capsule opens to a saved sentence', async () => {
  const page = await openBook({sentences:saved});
  try {
    const machine = page.locator('.ks-gacha-machine');
    await machine.click();
    await page.waitForFunction(() => document.querySelector('.ks-pet').dataset.roaming === 'errand');
    await page.waitForFunction(() => document.querySelector('.ks-gacha').dataset.state === 'cranking', null, {timeout:15000});
    const atKnob = await page.evaluate(() => {
      const pet = document.querySelector('.ks-pet-button').getBoundingClientRect();
      const machine = document.querySelector('.ks-gacha-machine').getBoundingClientRect();
      return pet.left < machine.right + pet.width && pet.bottom > machine.top;
    });
    assert.ok(atKnob, 'Kanshan stands beside the machine while cranking');
    const capsule = page.locator('.ks-gacha-capsule');
    await capsule.waitFor({timeout:15000});
    await capsule.click();
    const slip = page.locator('.ks-gacha-slip');
    await slip.waitFor({timeout:8000});
    const text = await page.locator('.ks-gacha-slip-text').innerText();
    assert.ok(saved.some(item => item.text === text), 'the slip shows one of the saved sentences');
    assert.match(await page.locator('.ks-gacha-slip-meta').innerText(), /第 1 轮/);
    const find = page.locator('.ks-gacha-find');
    assert.equal(await find.isVisible(), text === saved[0].text, 'only sentences from this book can be found in it');
    await page.locator('.ks-gacha-keep').click();
    await page.waitForFunction(() => window.KanshanGashapon.state === 'idle');
    await page.waitForFunction(() => !document.querySelector('.ks-pet').dataset.roaming, null, {timeout:15000});
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'ks-gacha-machine');
    assert.deepEqual(await page.evaluate(() => window.KanshanCollection.status()), {total:2, remaining:1, round:1});
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('in a 职业装 at 300% and mirrored Kanshan runs to the knob dressed, and a change of clothes on the way does not stop him', async () => {
  const page = await openBook({sentences:saved, look:{outfit:'dj', size:'300', mirrored:'true'}});
  try {
    await page.locator('.ks-gacha-machine').click();
    await page.waitForFunction(() => document.querySelector('.ks-pet').dataset.roaming === 'errand');
    const garment = page.locator('.ks-reader .ks-run-garment');
    assert.match(await garment.getAttribute('href'), /run-dj\.webp$/);
    assert.equal(await garment.getAttribute('display'), null);
    await page.evaluate(() => window.KanshanAppearance.setOutfit('painter'));
    assert.match(await garment.getAttribute('href'), /run-painter\.webp$/, 'the runner is redressed where he is');
    assert.equal(await page.locator('.ks-pet').getAttribute('data-roaming'), 'errand', 'and keeps going');
    await page.waitForFunction(() => document.querySelector('.ks-gacha').dataset.state === 'cranking', null, {timeout:15000});
    await page.locator('.ks-gacha-capsule').waitFor({timeout:15000});
    assert.deepEqual(await page.evaluate(() => [window.KanshanAppearance.size, window.KanshanAppearance.mirrored]), [300, true]);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('signing in to Zhihu puts three gift capsules in the dome; signing out takes the rest away', async () => {
  const page = await openBook({reducedMotion:'reduce'});
  try {
    const account = user => page.evaluate(user =>
      document.dispatchEvent(new CustomEvent('ks:account', {detail:{enabled:true, user, collections:false}})), user);
    const label = () => page.locator('.ks-gacha-machine').getAttribute('aria-label');
    const draw = async () => {
      await page.locator('.ks-gacha-machine').click();
      await page.locator('.ks-gacha-capsule').waitFor({timeout:5000});
      await page.locator('.ks-gacha-capsule').click();
      await page.locator('.ks-gacha-slip').waitFor({timeout:4000});
      return {meta:await page.locator('.ks-gacha-slip-meta').innerText(), text:await page.locator('.ks-gacha-slip-text').innerText(),
        find:await page.locator('.ks-gacha-find').innerText()};
    };
    const keep = async () => {
      await page.locator('.ks-gacha-keep').click();
      await page.waitForFunction(() => window.KanshanGashapon.state === 'idle');
    };
    assert.match(await label(), /还没有收藏的句子/);
    await account({name:'读者'});
    assert.match(await label(), /登录礼物（还有 3 个）/);
    const first = await draw();
    assert.match(first.meta, /看山的登录礼物 · 还有 2 个/);
    assert.equal(first.find, '去读这篇', 'a gift from another article offers to open it');
    await keep();
    await account({name:'读者'});
    assert.match(await label(), /还有 2 个/, 'the same sign-in does not refill them');
    const second = await draw();
    assert.notEqual(second.text, first.text);
    await keep();
    await account(null);
    assert.match(await label(), /还没有收藏的句子/, 'signing out takes the rest away');
    await account({name:'读者'});
    assert.match(await label(), /还有 3 个/, 'the next sign-in brings three again');
    for (const left of ['还有 2 个', '还有 1 个']) {
      assert.match((await draw()).meta, new RegExp(left));
      await keep();
    }
    const last = await draw();
    assert.match(last.meta, /最后一个/);
    await page.locator('.ks-gacha-find').click();
    await page.waitForURL(url => url.searchParams.get('sample') === 'answer-2102915502440032022' && url.searchParams.get('reader') === '1');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('with reduced motion the capsule comes out without the errand, and Escape puts the slip away', async () => {
  const page = await openBook({sentences:saved, reducedMotion:'reduce'});
  try {
    await page.locator('.ks-gacha-machine').click();
    await page.locator('.ks-gacha-capsule').waitFor({timeout:4000});
    assert.equal(await page.locator('.ks-pet').getAttribute('data-roaming'), null);
    await page.locator('.ks-gacha-capsule').click();
    await page.locator('.ks-gacha-slip').waitFor({timeout:4000});
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.KanshanGashapon.state === 'idle');
    assert.ok(await page.evaluate(() => document.querySelector('.ks-reader').open), 'Escape closes the slip, not the book');
    // The second turn uses up the round; the third starts a new one.
    for (const round of [1, 2]) {
      await page.locator('.ks-gacha-machine').click();
      await page.locator('.ks-gacha-capsule').waitFor({timeout:5000});
      await page.locator('.ks-gacha-capsule').click();
      await page.locator('.ks-gacha-slip').waitFor({timeout:4000});
      assert.match(await page.locator('.ks-gacha-slip-meta').innerText(), new RegExp(`第 ${round} 轮`));
      await page.locator('.ks-gacha-keep').click();
      await page.waitForFunction(() => window.KanshanGashapon.state === 'idle');
    }
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

for (const width of [390, 700]) test('the machine fits beside the page counter at ' + width + 'px', async () => {
  const page = await openBook({viewport:{width, height:760}});
  try {
    const [machine, counter] = await Promise.all(['.ks-gacha-machine', '.ks-counter'].map(selector => page.locator(selector).boundingBox()));
    assert.ok(machine.x >= -2 && machine.width > 30, 'the machine is on screen');
    assert.ok(!counter || machine.x + machine.width <= counter.x + 4, 'the counter is not covered');
  } finally { await page.close(); }
});

test('a large Kanshan docked on a narrow screen keeps the footer controls clear', async () => {
  const context = await browser.newContext({viewport:{width:320, height:568}});
  try {
    await context.addInitScript(() => localStorage.setItem('kanshan.pet.size', '300'));
    const page = await context.newPage();
    await page.route('**/api/kanshan/status', route => route.fulfill({json:{chat:false, related:false}}));
    await page.goto(entry.href);
    await page.locator('#open-reader').click();
    await page.waitForFunction(() => window.KanshanGashapon?.ready, null, {timeout:20000});
    assert.equal(await page.locator('.ks-gacha-machine').isVisible(), false);
    await page.locator('.ks-ruler-toggle').click({timeout:3000});
  } finally { await context.close(); }
});
