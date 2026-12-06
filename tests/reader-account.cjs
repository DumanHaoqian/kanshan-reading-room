// node tests/reader-account.cjs, with Playwright and optional CHROME_PATH.
// 知乎登录 in the page: the top-right entry, 我的知乎书房, logging out, a session
// that ends on its own, the blind box with Zhihu collections, and Kanshan's welcome.
// Everything the service would answer is mocked; no real account or credential is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.mp4':'video/mp4', '.jpg':'image/jpeg'};
const HERE = 'answer-2109240226686187278';
const USER = {name:'测试读者', headline:'爱读书的人', avatar:'https://picx.zhimg.com/test-avatar.jpg'};
const LOCAL = {title:'如何抑制DHT改善脱发，让发量变得更浓密？', url:'https://zhuanlan.zhihu.com/p/652155049', kind:'文章',
  author:'作者甲', excerpt:'一段摘要。', favlist:'健康'};
const REMOTE = {title:'为什么扩散模型生成长视频会退化？', url:'https://www.zhihu.com/question/9584376041/answer/1996701363841827967',
  kind:'回答', author:'作者乙', excerpt:'', favlist:''};
// A 1×1 avatar, served in place of Zhihu's image host.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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

// login: is OAuth configured; user: who is signed in (null when nobody);
// collections: what /me/collections answers ({status, json}).
async function visit(file, {login = true, user = null, welcome = false, readable = true, collections = {json:{items:[LOCAL, REMOTE]}},
  saved = [], viewport = {width:1280, height:820}} = {}) {
  const context = await browser.newContext({viewport, ...(viewport.width < 600 ? {isMobile:true, hasTouch:true} : {})});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.calls = {login:[], logout:0, collections:0, related:[]};
  page.on('pageerror', error => page.errors.push(error.message));
  const state = {user, welcome};
  page.state = state;
  await page.addInitScript(saved => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('kanshan.collection.sentences', JSON.stringify(saved));
      localStorage.removeItem('kanshan.blindbox.opened.v1');
    }
  }, saved);
  await context.route('**/api/kanshan/status', route => route.fulfill({json:{chat:false, related:true, login}}));
  await context.route('**/api/kanshan/me', route => {
    const body = {login:true, user:state.user ? {...state.user, welcome:state.welcome} : null, collections:readable};
    state.welcome = false;
    return route.fulfill({json:body});
  });
  await context.route('**/api/kanshan/me/collections', route => {
    page.calls.collections++;
    return route.fulfill({status:collections.status || 200, json:collections.json});
  });
  await context.route('**/api/kanshan/oauth/logout', route => {
    page.calls.logout++;
    assert.equal(route.request().method(), 'POST');
    state.user = null;
    return route.fulfill({json:{user:null}});
  });
  await context.route('**/api/kanshan/oauth/login*', route => {
    page.calls.login.push(route.request().url());
    return route.fulfill({contentType:'text/html; charset=utf-8', body:'<!doctype html><title>知乎授权</title><h1>知乎授权页</h1>'});
  });
  await context.route('**/api/kanshan/related', route => {
    page.calls.related.push(route.request().postDataJSON());
    return route.fulfill({json:{items:[REMOTE]}});
  });
  await context.route(/^https:\/\/picx\.zhimg\.com\//, route => route.fulfill({contentType:'image/png', body:PIXEL}));
  await context.route(/^https:\/\/(www|zhuanlan)\.zhihu\.com\//, route =>
    route.fulfill({contentType:'text/html; charset=utf-8', body:'<!doctype html><title>知乎</title><h1>知乎原文</h1>'}));
  await page.goto(`${origin}/${file}`);
  return page;
}
const entry = page => page.locator('.top-actions .ks-account');
async function openReader(page) {
  await page.locator('#open-reader').click();
  await page.waitForFunction(() => document.querySelector('.ks-reader')?.open &&
    document.querySelector('.ks-leaf .ks-body')?.textContent.trim() && window.KanshanReadingBox);
}

test('without OAuth configured, or opened from a file, the avatar stays as it was', async () => {
  for (const file of [`index.html?sample=${HERE}`, 'home.html']) {
    const page = await visit(file, {login:false});
    try {
      await page.waitForFunction(() => window.KanshanAccount);
      await page.waitForTimeout(300);
      assert.equal(await entry(page).count(), 0, file);
      assert.equal(await page.locator('.top-actions img.viewer, .top-actions img.profile-dot').count(), 1, file);
      assert.equal(await page.evaluate(() => window.KanshanAccount.enabled), false);
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(pathToFileURL(path.join(root, 'home.html')).href);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.KanshanAccount), undefined, 'nothing to sign in to from file://');
    assert.equal(await page.locator('.ks-account').count(), 0);
  } finally { await context.close(); }
});

test('signed out: 知乎登录 takes the reader to Zhihu and back to the same page', async () => {
  const page = await visit(`index.html?sample=${HERE}`);
  try {
    const button = entry(page);
    await button.waitFor();
    assert.equal(await button.textContent(), '知乎登录');
    assert.match(await button.getAttribute('class'), /\bviewer\b/, 'keeps the class sample-library.js looks for');
    await button.click();
    await page.waitForURL(/\/api\/kanshan\/oauth\/login/);
    const url = new URL(page.calls.login[0]);
    assert.equal(url.searchParams.get('return'), `/index.html?sample=${HERE}`);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('signed in: the avatar and name open 我的知乎书房 with recent collections; logging out clears it', async () => {
  const page = await visit('home.html', {user:USER});
  try {
    const button = entry(page);
    await button.locator('.ks-account-face').waitFor();
    assert.equal(await button.locator('.ks-account-name').textContent(), USER.name);
    assert.equal(await button.locator('img').getAttribute('referrerpolicy'), 'no-referrer');
    // The sandbox shows only what stays inside it: no links out to zhihu.com in the top bar or a compose box.
    assert.equal(await page.locator('.topbar .brand').innerText(), '沙盒知乎');
    assert.deepEqual(await page.locator('.site-nav a').allTextContents(), ['推荐']);
    assert.equal(await page.locator('.topbar a[href*="zhihu.com"], .composer, .creator-card').count(), 0);
    await button.click();
    const panel = page.getByRole('dialog', {name:'我的知乎书房'});
    await panel.waitFor();
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    await panel.locator('.ks-account-card').nth(1).waitFor();
    const cards = await panel.locator('.ks-account-card').evaluateAll(nodes => nodes.map(node => ({
      title:node.querySelector('.ks-account-card-title').textContent,
      action:node.querySelector('.ks-account-actions a').textContent,
      href:node.querySelector('.ks-account-actions a').getAttribute('href'),
      target:node.querySelector('.ks-account-actions a').target,
      meta:node.querySelector('.ks-account-meta')?.textContent || '',
    })));
    assert.deepEqual(cards, [
      {title:LOCAL.title, action:'在看山书房读', href:'index.html?sample=article-652155049&reader=1', target:'', meta:'文章 · 作者甲 · 收藏夹「健康」'},
      {title:REMOTE.title, action:'去知乎看原文', href:REMOTE.url, target:'_blank', meta:'回答 · 作者乙'},
    ]);
    assert.equal(await panel.locator('.ks-account-related').count(), 0, 'no book open on the home page');
    // Escape closes and hands focus back; reopening reads the cached list.
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ks-account')), true);
    await button.click();
    await panel.locator('.ks-account-card').nth(1).waitFor();
    assert.equal(page.calls.collections, 1);
    await panel.getByRole('button', {name:'退出登录'}).click();
    await panel.waitFor({state:'hidden'});
    assert.equal(page.calls.logout, 1);
    assert.equal(await button.textContent(), '知乎登录');
    assert.match(await page.locator('.ks-account-toast').textContent(), /已退出/);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('a session Zhihu has ended signs the page out instead of showing anyone else\'s data', async () => {
  const page = await visit('home.html', {user:USER, collections:{status:401, json:{error:'请先登录知乎。'}}});
  try {
    await entry(page).locator('.ks-account-face').waitFor();
    await entry(page).click();
    await page.locator('.ks-account-toast').filter({hasText:'知乎登录已失效'}).waitFor();
    assert.equal(await entry(page).textContent(), '知乎登录');
    assert.equal(await page.locator('.ks-account-panel').isHidden(), true);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('without the open-platform secret the panel says why there are no collections; failures offer a retry', async () => {
  let page = await visit('home.html', {user:USER, readable:false});
  try {
    await entry(page).locator('.ks-account-face').waitFor();
    await entry(page).click();
    await page.locator('.ks-account-note').filter({hasText:'还没有接入知乎收藏'}).waitFor();
    assert.equal(page.calls.collections, 0);
  } finally { await page.context().close(); }
  page = await visit('home.html', {user:USER, collections:{status:429, json:{error:'知乎暂时没能读出收藏，请稍后再试。'}}});
  try {
    await entry(page).locator('.ks-account-face').waitFor();
    await entry(page).click();
    await page.getByRole('button', {name:'再试一次'}).waitFor();
    assert.equal(await entry(page).locator('.ks-account-name').textContent(), USER.name, 'still signed in');
  } finally { await page.context().close(); }
});

test('coming back from a refused login says so once and tidies the address', async () => {
  const page = await visit(`index.html?sample=${HERE}#zhihu-login-failed`);
  try {
    await page.locator('.ks-account-toast').filter({hasText:'知乎登录没有完成'}).waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(new URL(page.url()).search, `?sample=${HERE}`);
  } finally { await page.context().close(); }
});

test('in the book: Kanshan welcomes the reader once, and finds discussions about a collected post', async () => {
  const page = await visit(`index.html?sample=${HERE}`, {user:USER, welcome:true});
  try {
    await entry(page).locator('.ks-account-face').waitFor();
    await openReader(page);
    const bubble = page.locator('.ks-reader .ks-pet-bubble');
    await page.waitForFunction(() => /欢迎回来，测试读者/.test(document.querySelector('.ks-reader .ks-pet-bubble')?.textContent || ''),
      null, {timeout:8000});
    assert.equal(await bubble.isVisible(), true);
    assert.equal(await page.evaluate(() => window.KanshanAccount.takeWelcome()), null, 'said once');
    await page.reload();
    await openReader(page);
    await page.waitForTimeout(1500);
    assert.doesNotMatch(await bubble.textContent(), /欢迎回来/, 'not again after a reload');
    // The account button is in the page's top bar, under the open book; the
    // reader's own way to it is the same button, here driven directly.
    await page.evaluate(() => document.querySelector('.top-actions .ks-account').click());
    const related = page.locator('.ks-account-panel .ks-account-related').first();
    await related.waitFor();
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('the blind box: signed out it holds a library pick; signed in it works from Zhihu collections alone', async () => {
  let page = await visit(`index.html?sample=${HERE}`);
  try {
    await entry(page).waitFor();
    await openReader(page);
    const item = await page.evaluate(() => window.KanshanReadingBox.recommendation());
    assert.equal(item.library, true, 'nothing saved and signed out: a long read from the library');
    assert.equal(page.calls.related.length, 0, 'found without a search');
  } finally { await page.context().close(); }
  page = await visit(`index.html?sample=${HERE}`, {user:USER});
  try {
    await entry(page).locator('.ks-account-face').waitFor();
    await openReader(page);
    for (const end = Date.now() + 15000; !page.calls.related.length; await page.waitForTimeout(100))
      assert.ok(Date.now() < end, 'the box is packed with nothing saved here');
    assert.deepEqual(page.calls.related.at(-1).likes, [], 'the service adds the collections itself');
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('signed out on a phone, 知乎登录 shows in full without pushing the page sideways', async () => {
  for (const file of ['home.html', `index.html?sample=${HERE}`]) {
    for (const width of [360, 390]) {
      const page = await visit(file, {viewport:{width, height:800}});
      try {
        const button = entry(page);
        await page.waitForFunction(() => document.querySelector('.top-actions .ks-account')?.textContent === '知乎登录');
        const fit = await button.evaluate(node => {
          const box = node.getBoundingClientRect();
          return {clipped:node.scrollWidth > node.clientWidth + 1, right:box.right, inner:innerWidth,
            sideways:document.documentElement.scrollWidth > innerWidth};
        });
        assert.equal(fit.clipped, false, `${file} at ${width}px: the label is not cut off`);
        assert.ok(fit.right <= fit.inner, `${file} at ${width}px: the button is inside the screen`);
        assert.equal(fit.sideways, false, `${file} at ${width}px: no sideways scroll`);
        assert.deepEqual(page.errors, []);
      } finally { await page.context().close(); }
    }
  }
});

test('on a phone the entry stays in the top bar and the panel is a bottom sheet inside the screen', async () => {
  for (const file of ['home.html', `index.html?sample=${HERE}`]) {
    const page = await visit(file, {user:USER, viewport:{width:375, height:740}});
    try {
      const button = entry(page);
      await button.locator('.ks-account-face').waitFor();
      assert.equal(await button.isVisible(), true, file);
      assert.equal(await button.locator('.ks-account-name').isVisible(), false, 'the name gives way on a phone');
      const box = await button.boundingBox();
      assert.ok(box.x + box.width <= 375 && box.width >= 24, file + ' button inside the screen');
      await button.tap();
      const panel = page.locator('.ks-account-panel');
      await panel.locator('.ks-account-card').nth(1).waitFor();
      const sheet = await panel.boundingBox();
      assert.deepEqual([Math.round(sheet.x), Math.round(sheet.width), Math.round(sheet.y + sheet.height)], [0, 375, 740], file);
      const target = await panel.locator('.ks-account-actions a').first().boundingBox();
      assert.ok(target.height >= 38, 'thumb-sized actions');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, file + ' no sideways scroll');
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  }
});
