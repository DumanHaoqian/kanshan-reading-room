// node tests/reader-blindbox.cjs, with Playwright and optional CHROME_PATH.
// 阅读盲盒: saving sentences, the box in Kanshan's corner, Kanshan running over to open it,
// and the way back to the page.
// The box only asks the companion service over http, so this serves the folder itself
// and answers /api/kanshan/related with fixed posts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.mp4':'video/mp4', '.jpg':'image/jpeg'};
const HERE = 'answer-2109240226686187278';      // 超分辨率图像重建原理是什么？
const LOCAL = {id:'article-652155049', url:'https://zhuanlan.zhihu.com/p/652155049',
  title:'如何抑制DHT改善脱发，让发量变得更浓密？', author:'作者甲', kind:'文章'};
const REMOTE = {url:'https://www.zhihu.com/question/9584376041/answer/1996701363841827967',
  title:'为什么扩散模型使用简单的自回归方式生成长视频会导致内容退化？', author:'作者乙', kind:'回答'};
// One sentence from 收藏这句, the list the capsule machine and the box share.
const SAVED = {id:`${HERE}:3:0`, sample:HERE, block:3, start:0, end:25, text:'超分辨率重建要从低分辨率图像里恢复丢失的高频细节。',
  title:'超分辨率图像重建原理是什么？', author:'某人', url:'https://www.zhihu.com/question/276891263/answer/2109240226686187278'};

// The library's long reads (3000+ characters), which the box falls back on.
const LONG = (() => {
  const sandbox = {window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'data', 'feed-data.js'), 'utf8'), sandbox);
  return new Set(sandbox.window.ZHIHU_OFFLINE_ARTICLES
    .filter(article => article.bodyHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length >= 3000).map(article => article.id));
})();

let browser, server, origin;
before(async () => {
  server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath:process.env.CHROME_PATH || undefined,
    args:['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
});
after(async () => { await browser?.close(); server?.close(); });

// pick(body, count) answers the n-th box request; posts it returns are recorded in page.asked.
async function openBook({saved = [], pick = () => LOCAL, storage = {}, sample = HERE, ...options} = {}) {
  const context = await browser.newContext({viewport:{width:1280, height:820}, ...options});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.asked = [];
  page.box = {states:[], errand:false, cards:[], covered:false};
  page.on('pageerror', error => page.errors.push(error.message));
  // What watchBox sees in the page, kept here because opening the post ends the page.
  page.on('console', message => {
    const [tag, data] = message.text().split('	');
    if (tag === 'ks-box:state') page.box.states.push(data);
    else if (tag === 'ks-box:errand') page.box.errand = true;
    else if (tag === 'ks-box:card') page.box.cards.push(JSON.parse(data));
    else if (tag === 'ks-box:covered') page.box.covered = true;
  });
  await page.addInitScript(([saved, storage]) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('kanshan.collection.sentences', JSON.stringify(saved));
      localStorage.removeItem('kanshan.collection.round');
      localStorage.removeItem('kanshan.blindbox.opened.v1');
      for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
    }
  }, [saved, storage]);
  await context.route('**/api/kanshan/status', route => route.fulfill({json:{chat:false, related:true}}));
  await context.route('**/api/kanshan/related', async route => {
    const body = route.request().postDataJSON();
    page.asked.push(body);
    const answer = await pick(body, page.asked.length);
    if (answer instanceof Error) return route.fulfill({status:503, json:{error:answer.message}});
    return route.fulfill({json:{items:answer ? [answer] : []}});
  });
  // Recommendations that live on Zhihu open there; stand in for it here.
  await context.route(/^https:\/\/(www|zhuanlan)\.zhihu\.com\//, route =>
    route.fulfill({contentType:'text/html; charset=utf-8', body:'<!doctype html><title>知乎</title><h1>知乎原文</h1>'}));
  await page.goto(`${origin}/index.html?sample=${sample}`);
  await page.locator('#open-reader').click();
  await ready(page);
  return page;
}
async function ready(page) {
  await page.waitForFunction(() => document.querySelector('.ks-reader')?.open &&
    document.querySelector('.ks-leaf .ks-body')?.textContent.trim() && window.KanshanReadingBox);
}
// Kanshan sits down with his book open before he can open the box.
const holdingBook = page => page.waitForFunction(() =>
  document.querySelector('.ks-reader .ks-pet .ks-pet-button .ks-fox')?.hasAttribute('data-book-open'), null, {timeout:15000});
// The corner's scene (and the box in it) is drawn once three.js has loaded.
const cornerReady = page => page.waitForFunction(() => window.KanshanBoxStand?.shown, null, {timeout:15000});
// Watch the show's stages, Kanshan's errand and the title card from the start, reporting through the console.
function watchBox(page) {
  return page.evaluate(() => {
    const reader = document.querySelector('.ks-reader'), pet = reader.querySelector('.ks-pet');
    new MutationObserver(() => { if (reader.dataset.boxShow) console.debug('ks-box:state\t' + reader.dataset.boxShow); })
      .observe(reader, {attributes:true, attributeFilter:['data-box-show']});
    new MutationObserver(() => { if (pet.dataset.roaming === 'errand') console.debug('ks-box:errand'); })
      .observe(pet, {attributes:true, attributeFilter:['data-roaming']});
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!node.classList?.contains('ks-bb-card')) continue;
        const rect = node.getBoundingClientRect();
        console.debug('ks-box:card\t' + JSON.stringify({title:node.querySelector('.ks-bb-title')?.textContent,
          kicker:node.querySelector('.ks-bb-kicker')?.textContent, rect:[rect.left, rect.top, rect.right, rect.bottom]}));
        const watch = () => {
          if (!node.isConnected) return;
          const r = node.getBoundingClientRect();
          if (r.left <= 1 && r.top <= 1 && r.right >= innerWidth - 1 && r.bottom >= innerHeight - 1) console.debug('ks-box:covered');
          else requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      }
    }).observe(reader, {childList:true, subtree:true});
  });
}
const until = async (test, ms = 8000) => {
  for (const end = Date.now() + ms; !test(); await new Promise(resolve => setTimeout(resolve, 20)))
    if (Date.now() > end) throw new Error('timed out: ' + test);
};
const counter = page => page.locator('.ks-reader .ks-counter').textContent();
// The way in from the keyboard and on narrow pages: Kanshan's menu.
async function fromMenu(page) {
  await page.locator('.ks-reader .ks-pet-button').click();
  await page.locator('.ks-pet-box').click();
}
const fromBox = page => page.locator('.ks-bb-stand').click();
// The whole show (Kanshan's run over, the bow, the lid, the card) takes a while under a software GPU.
const SHOW = 30000;
// Nothing of the show is left: no dimming, no push-in, the footer's controls back, the box closed.
const settled = page => page.evaluate(() => ({
  state: window.KanshanBoxStand.state,
  spot: document.querySelector('.ks-bb-spot').hasAttribute('data-on'),
  scale: document.querySelector('.ks-gacha').style.scale + document.querySelector('.ks-pet-button').style.scale,
  controls: getComputedStyle(document.querySelector('.ks-reader .ks-progress')).opacity,
  cards: document.querySelectorAll('.ks-bb-card').length,
  owner: window.KanshanCorner.owner,
}));
const calm = {state:'idle', spot:false, scale:'', controls:'1', cards:0, owner:null};
// Give the tidy-up (the pull back, the footer fading in) a moment, then compare.
async function assertCalm(page, message) {
  let last;
  for (const end = Date.now() + 3000; Date.now() < end; await page.waitForTimeout(100)) {
    last = await settled(page);
    if (JSON.stringify(last) === JSON.stringify(calm)) break;
  }
  assert.deepEqual(last, calm, message);
}

test('the box stands in Kanshan\'s corner beside the capsule machine, clear of the page counter', async () => {
  const page = await openBook({saved:[SAVED]});
  try {
    await cornerReady(page);
    const rects = await page.evaluate(() => Object.fromEntries(['.ks-bb-stand', '.ks-gacha-machine', '.ks-reader .ks-counter'].map(s => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [s, [r.left, r.top, r.right, r.bottom]];
    })));
    const [stand, machine, count] = Object.values(rects);
    assert.ok(stand[0] >= machine[0] + (machine[2] - machine[0]) * .6, `right of the machine: ${stand} / ${machine}`);
    assert.ok(stand[2] <= count[0], `clear of the counter: ${stand} / ${count}`);
    assert.ok(stand[3] <= 820 && stand[1] >= 820 - 160, `in the corner, inside the window: ${stand}`);
    assert.ok(stand[2] - stand[0] >= 40 && stand[3] - stand[1] >= 40, `big enough to tap: ${stand}`);
    assert.match(await page.locator('.ks-bb-stand').getAttribute('aria-label'), /阅读盲盒/);
    // It packs itself once something is saved, and says so.
    await page.waitForFunction(() => /挑好了/.test(document.querySelector('.ks-bb-stand').getAttribute('aria-label')));
    // A phone keeps the box beside the machine, the footer's buttons slimming to
    // fit beside it: every common Android and iPhone width, and a larger system
    // font (which an app's own browser applies). Only narrower than any of them
    // does the box open from Kanshan's menu instead.
    const clear = () => page.evaluate(() => {
      const stand = document.querySelector('.ks-bb-stand').getBoundingClientRect();
      const controls = [...document.querySelectorAll('.ks-reader .ks-footer > :is(.ks-modes, .ks-font)')]
        .filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect());
      return {stand: [stand.left, stand.top, stand.right, stand.bottom], width: innerWidth,
        clear: controls.every(c => c.left >= stand.right || c.bottom <= stand.top || c.top >= stand.bottom),
        inside: controls.every(c => c.right <= innerWidth)};
    });
    const check = async (width, font) => {
      await page.setViewportSize({width, height:820});
      await page.waitForTimeout(400);
      const shown = await page.evaluate(() => window.KanshanBoxStand.shown);
      const label = `${width}px${font ? ', larger font' : ''}`;
      if (width >= 360) assert.equal(shown, true, `a ${label} phone shows the box`);
      const where = await clear();
      assert.ok(where.inside, `${label}: the buttons stay inside the window: ${JSON.stringify(where)}`);
      if (shown) assert.ok(where.clear, `${label}: the box stays clear of the buttons: ${JSON.stringify(where)}`);
      else assert.equal(await page.locator('.ks-bb-stand').isHidden(), true);
    };
    for (const width of [412, 393, 390, 384, 375, 360, 320]) await check(width, false);
    await page.addStyleTag({content:'.ks-reader .ks-footer, .ks-reader .ks-footer * { font-size: 130% !important; }'});
    for (const width of [393, 360]) await check(width, true);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('with nothing saved, the box still holds one of the library\'s long reads, found without a search', async () => {
  const page = await openBook({reducedMotion:'reduce'});
  try {
    await cornerReady(page);
    assert.equal(page.asked.length, 0, 'no search without a saved sentence');
    const item = await page.evaluate(async () => {
      const item = await window.KanshanReadingBox.recommendation();
      return {...item, sample:window.KanshanArticles.sampleFor(item.url)};
    });
    assert.ok(item.library && LONG.has(item.sample), 'a long read from the library');
    await fromBox(page);
    await page.waitForURL(url => url.searchParams.get('sample') !== HERE, {timeout:SHOW});
    const opened = new URL(page.url()).searchParams.get('sample');
    assert.ok(LONG.has(opened), `${opened} is one of the library's long reads`);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('a sentence saved from the page packs the box from it', async () => {
  const page = await openBook();
  try {
    await page.evaluate(() => window.KanshanReaderSaved.trySentence());
    const selected = await page.evaluate(() => getSelection().toString().trim());
    assert.ok(selected.length >= 16 && /[。！？.!?」”]$/.test(selected), `a whole sentence is selected: ${selected}`);
    // The selection offers one way to keep a sentence: 收藏这句.
    assert.equal(await page.locator('.ks-like-chip').count(), 0);
    const chip = page.locator('.ks-save-chip');
    await chip.waitFor({state:'visible'});
    assert.equal(await chip.textContent(), '收藏这句');
    await chip.click();
    assert.equal(await chip.textContent(), '已收藏，扭蛋机和盲盒都会用到');
    const [like] = await page.evaluate(() => window.KanshanCollection.list());
    assert.equal(like.text.trim(), selected);
    assert.equal(like.url, SAVED.url);
    assert.match(like.id, new RegExp(`^${HERE}:\\d+:\\d+$`));
    assert.equal(await page.evaluate(() => CSS.highlights.get('ks-saved-sentence')?.size > 0), true, 'the saved sentence is marked');
    // Saving packs the box ahead of the click.
    await until(() => page.asked.length >= 1, 3000);
    assert.equal(page.asked.at(-1).likes[0].text, like.text);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('Kanshan runs over and opens the box into our reader; Back returns to the same page, and the next box differs', async () => {
  const page = await openBook({saved:[SAVED], pick:(body, n) => body.exclude.includes(LOCAL.url) ? REMOTE : LOCAL});
  try {
    await holdingBook(page);
    await cornerReady(page);
    for (let i = 0; i < 3; i++) await page.locator('.ks-next').click();
    const before = await counter(page);
    assert.notEqual(before, '');
    await watchBox(page);
    await page.locator('.ks-bb-stand').click();
    await page.waitForURL(url => url.searchParams.get('sample') === LOCAL.id, {timeout:SHOW});
    assert.deepEqual(page.box.states, ['calling', 'opening', 'leaving'], 'the show runs through each stage');
    assert.equal(page.box.errand, true, 'Kanshan runs over to the box');
    assert.equal(page.box.covered, true, 'the card covers the window before the article opens');
    assert.equal(new URL(page.url()).searchParams.get('reader'), '1');
    // The box was packed on the page we were reading; once the opened post
    // loads, its own corner may already be packing the next box.
    const body = page.asked.findLast(asked => asked.article.url === SAVED.url);
    assert.ok(body, 'the box was packed from the page we were reading');
    assert.deepEqual(body.likes, [{text:SAVED.text, title:SAVED.title}]);
    assert.deepEqual(body.exclude, [SAVED.url]);
    assert.equal(body.article.title, '超分辨率图像重建原理是什么？');
    await ready(page);
    assert.match(await page.locator('#question-title').textContent(), /DHT/);

    await page.goBack();
    await ready(page);
    const back = new URL(page.url());
    assert.equal(back.searchParams.get('sample'), HERE);
    await page.waitForFunction(text => document.querySelector('.ks-reader .ks-counter')?.textContent === text, before);
    await cornerReady(page);
    await assertCalm(page, 'nothing of the show is left over');
    assert.deepEqual(await page.evaluate(() => window.KanshanArticles.opened()), [LOCAL.url]);

    // Kanshan's menu opens it the same way.
    await holdingBook(page);
    await fromMenu(page);
    await page.waitForURL(url => url.hostname === 'www.zhihu.com', {timeout:SHOW});
    assert.ok(page.url().startsWith(REMOTE.url));
    assert.ok(page.asked.at(-1).exclude.includes(LOCAL.url), 'the opened post is left out of the second box');
    await page.goBack();
    await ready(page);
    await page.waitForFunction(text => document.querySelector('.ks-reader .ks-counter')?.textContent === text, before);
    assert.deepEqual((await page.evaluate(() => window.KanshanArticles.opened())).sort(), [LOCAL.url, REMOTE.url].sort());
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('a slow search: the lid opens on a glow while Kanshan chooses, and the title stays hidden until then', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const page = await openBook({saved:[SAVED], pick:async () => { await held; return REMOTE; }});
  try {
    await holdingBook(page);
    await cornerReady(page);
    await watchBox(page);
    await fromBox(page);
    const hint = page.locator('.ks-bb-hint');
    await hint.waitFor({state:'visible', timeout:SHOW});
    assert.match(await hint.textContent(), /看山在挑/);
    assert.equal(await page.evaluate(() => window.KanshanBoxStand.state), 'opening');
    assert.equal(await page.locator('.ks-bb-card').count(), 0, 'the title stays hidden until the box has it');
    const navigated = page.waitForURL(url => url.hostname === 'www.zhihu.com', {timeout:SHOW});
    release();
    await navigated;
    assert.equal(page.box.covered, true, 'the card covers the window before the post opens');
    const [first] = page.box.cards;
    assert.equal(first.title, REMOTE.title);
    assert.equal(first.kicker, '阅读盲盒 · 回答 · 作者乙');
    assert.ok(first.rect[2] - first.rect[0] < 400, 'the card starts small, by the box');
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('Escape stops the show: nothing opens and the corner goes back to how it was', async () => {
  const page = await openBook({saved:[SAVED], pick:() => REMOTE});
  try {
    await holdingBook(page);
    await cornerReady(page);
    await page.evaluate(() => window.KanshanReadingBox.recommendation());
    await page.locator('.ks-bb-stand').click();
    await page.waitForFunction(() => window.KanshanBoxStand.state === 'opening', null, {timeout:SHOW});
    assert.equal(await page.evaluate(() => document.querySelector('.ks-bb-spot').hasAttribute('data-on')), true, 'the page dims');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.querySelector('.ks-reader').open), true, 'Escape does not close the reader');
    await assertCalm(page);
    // Kanshan runs back to his place.
    await page.waitForFunction(() => !document.querySelector('.ks-reader .ks-pet').dataset.roaming, null, {timeout:15000});
    assert.equal(new URL(page.url()).searchParams.get('sample'), HERE);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('when Kanshan is busy he drops it and runs over, and the box still opens with the whole show', async () => {
  const busy = {
    '翻页': page => page.locator('.ks-next').click(),
    '跑去歇一下': async page => {
      await page.locator('.ks-reader .ks-pet-button').click();
      await page.getByRole('button', {name:'运动一下', exact:true}).click();
      await page.locator('.ks-pet[data-resting]').waitFor();
      await page.waitForTimeout(600);
    },
    '菜单开着': page => page.locator('.ks-reader .ks-pet-button').click(),
  };
  for (const [name, start] of Object.entries(busy)) {
    const page = await openBook({saved:[SAVED], pick:() => REMOTE});
    try {
      await holdingBook(page);
      await cornerReady(page);
      await page.evaluate(() => window.KanshanReadingBox.recommendation());
      await watchBox(page);
      await start(page);
      const navigated = page.waitForURL(url => url.hostname === 'www.zhihu.com', {timeout:SHOW});
      await fromBox(page);
      await navigated;
      assert.equal(page.box.errand, true, `${name}: Kanshan runs over to the box`);
      assert.equal(page.box.covered, true, `${name}: the card grows from the box to the window`);
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  }
});

test('a failed or empty search still opens one of the library\'s long reads', async () => {
  for (const result of [new Error('知乎检索暂时不可用'), null]) {
    const page = await openBook({saved:[SAVED], reducedMotion:'reduce', pick:() => result});
    try {
      await fromMenu(page);
      await page.waitForURL(url => url.searchParams.get('sample') !== HERE, {timeout:SHOW});
      const opened = new URL(page.url()).searchParams.get('sample');
      assert.ok(LONG.has(opened), `${opened} is one of the library's long reads`);
      assert.equal(page.asked.length >= 1, true, 'the search was tried first');
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  }
});

test('a search that turns out empty only once the lid is open still ends on a long read', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const page = await openBook({saved:[SAVED], pick:async () => { await held; return null; }});
  try {
    await holdingBook(page);
    await cornerReady(page);
    await page.locator('.ks-bb-stand').click();
    await page.locator('.ks-bb-hint').waitFor({state:'visible', timeout:SHOW});   // 看山在挑…
    release();
    await page.waitForURL(url => url.searchParams.get('sample') !== HERE, {timeout:SHOW});
    assert.ok(LONG.has(new URL(page.url()).searchParams.get('sample')));
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('with reduced motion a post we hold opens in our reader, and Back returns', async () => {
  const page = await openBook({saved:[SAVED], reducedMotion:'reduce', pick:() => LOCAL});
  try {
    await watchBox(page);
    await fromMenu(page);
    await page.waitForURL(url => url.searchParams.get('sample') === LOCAL.id);
    await ready(page);
    await page.goBack();
    await ready(page);
    const opened = await page.evaluate(() => window.KanshanArticles.opened());
    assert.deepEqual(opened, [LOCAL.url]);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('with reduced motion Kanshan does not act it out: one still card shows the title', async () => {
  const page = await openBook({saved:[SAVED], reducedMotion:'reduce', pick:() => REMOTE});
  try {
    await watchBox(page);
    const navigated = page.waitForURL(url => url.hostname === 'www.zhihu.com');
    await fromMenu(page);
    await navigated;
    const box = page.box;
    assert.deepEqual(box.states, [], 'no show');
    assert.equal(box.errand, false, 'Kanshan stays put');
    assert.equal(box.cards.length, 1);
    assert.equal(box.cards[0].title, REMOTE.title);
  } finally { await page.context().close(); }
});

test('at 300% and mirrored Kanshan opens the box without the page scrolling, the card inside the window', async () => {
  const page = await openBook({saved:[SAVED], pick:() => REMOTE,
    storage:{'kanshan.pet.size':'300', 'kanshan.pet.mirrored':'true'}});
  try {
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-ks-pet-mirrored')), true);
    await holdingBook(page);
    await cornerReady(page);
    const stand = await page.locator('.ks-bb-stand').boundingBox();
    assert.ok(stand.y + stand.height <= 820, `the box fits in the window: ${JSON.stringify(stand)}`);
    await page.evaluate(() => window.KanshanReadingBox.recommendation());
    await watchBox(page);
    const navigated = page.waitForURL(url => url.hostname === 'www.zhihu.com', {timeout:SHOW});
    await page.locator('.ks-bb-stand').click();
    await page.waitForFunction(() => window.KanshanBoxStand.state === 'opening', null, {timeout:SHOW});
    assert.equal(await page.evaluate(() => document.querySelector('.ks-reader').scrollTop + scrollY), 0, 'nothing scrolls');
    await until(() => page.box.cards.length > 0, SHOW);
    const [card] = page.box.cards;
    const [left, top, right, bottom] = card.rect;
    assert.ok(left >= 0 && top >= 0 && right <= 1280 && bottom <= 820, `card inside the window: ${card.rect}`);
    await navigated;
    assert.equal(page.box.errand && page.box.covered, true);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('sentences liked before 喜欢 joined 收藏 move in once, and the capsule machine keeps its round', async () => {
  const older = {...SAVED, id:`${HERE}:5:0`, block:5, text:'早先喜欢过的一句话，讲的是插值和重建的区别。', at:1000};
  const page = await openBook({saved:[{...SAVED, savedAt:2000}], storage:{
    // The same sentence liked and saved is kept once.
    'kanshan.likes.v1':JSON.stringify([{...SAVED, at:3000}, older]),
    'kanshan.collection.round':JSON.stringify({number:2, drawn:[SAVED.id]}),
  }});
  try {
    const state = await page.evaluate(() => ({
      ids:window.KanshanCollection.list().map(item => item.id),
      likes:localStorage.getItem('kanshan.likes.v1'),
      round:JSON.parse(localStorage.getItem('kanshan.collection.round')),
      status:window.KanshanCollection.status(),
    }));
    assert.deepEqual(state.ids, [older.id, SAVED.id], 'oldest first, each sentence once');
    assert.equal(state.likes, null, 'the old list is gone');
    assert.deepEqual(state.round, {number:2, drawn:[SAVED.id]});
    assert.deepEqual(state.status, {total:2, remaining:1, round:2}, 'the moved-in sentence waits in this round');
    // The box asks with the newest sentence first.
    await page.evaluate(() => window.KanshanReadingBox.recommendation());
    assert.deepEqual(page.asked.at(-1).likes.map(like => like.text), [SAVED.text, older.text]);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});
