// node tests/reader-mobile.cjs, with Playwright and optional CHROME_PATH.
// Phones: the home page, the article and the reader fit the screen upright and
// on their side, and what the corner cannot hold is still reachable from Kanshan.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.mp4':'video/mp4', '.jpg':'image/jpeg', '.mp3':'audio/mpeg'};
const HERE = 'answer-2109240226686187278';
const SAVED = [{id:`${HERE}:3:0`, sample:HERE, block:3, start:0, end:25, text:'超分辨率重建要从低分辨率图像里恢复丢失的高频细节。',
  title:'超分辨率图像重建原理是什么？', author:'某人'}];
const UPRIGHT = {width:390, height:844}, SIDEWAYS = {width:844, height:390};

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

async function phone(file, viewport, saved = []) {
  const context = await browser.newContext({viewport, isMobile:true, hasTouch:true, deviceScaleFactor:1});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  await page.addInitScript(saved => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('kanshan.collection.sentences', JSON.stringify(saved));
    }
  }, saved);
  await context.route('**/api/kanshan/status', route => route.fulfill({json:{chat:false, related:true, login:false}}));
  await context.route('**/api/kanshan/related', route => route.fulfill({json:{items:[]}}));
  await page.goto(`${origin}/${file}`);
  return page;
}
async function openReader(page) {
  await page.locator('#open-reader').click();
  await page.waitForFunction(() => document.querySelector('.ks-reader')?.open &&
    document.querySelector('.ks-leaf .ks-body')?.textContent.trim());
  await page.waitForFunction(() => window.KanshanGashapon?.ready, null, {timeout:20000});
  await page.waitForTimeout(600);
}
const noSidewaysScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// Boxes of the selector's visible elements that leave the screen.
const outside = (page, selector) => page.locator(selector).evaluateAll(nodes => nodes
  .filter(node => node.checkVisibility())
  .map(node => node.getBoundingClientRect())
  .filter(box => box.width && (box.left < -1 || box.right > innerWidth + 1))
  .map(box => [Math.round(box.left), Math.round(box.right)]));
const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('upright: the home page and the article fit, and the article\'s contents scroll instead of cutting titles short', async () => {
  for (const file of ['home.html', `index.html?sample=${HERE}`]) {
    const page = await phone(file, UPRIGHT);
    try {
      await page.waitForTimeout(800);
      assert.equal(await noSidewaysScroll(page), true, file);
      assert.deepEqual(await outside(page, '.topbar *'), [], file + ': the top bar stays on screen');
      if (file.startsWith('index')) {
        const strip = await page.locator('#toc-links').evaluate(list => ({
          scrolls: list.scrollWidth > list.clientWidth,
          widths: [...list.querySelectorAll('a')].slice(0, 3).map(link => link.getBoundingClientRect().width),
        }));
        assert.equal(strip.scrolls, true, 'the strip scrolls sideways');
        for (const width of strip.widths) assert.ok(width >= 100, `chapter names keep enough room (${width}px)`);
        const size = await page.locator('.float-tools').evaluate(tools => parseFloat(getComputedStyle(tools).getPropertyValue('--pet-base-size')));
        assert.equal(size, 60, 'Kanshan floats smaller over the article on a phone');
      }
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  }
});

test('upright: the reader fits, with the record player in the top bar and the controls on screen', async () => {
  const page = await phone(`index.html?sample=${HERE}`, UPRIGHT, SAVED);
  try {
    await openReader(page);
    assert.equal(await noSidewaysScroll(page), true);
    assert.deepEqual(await outside(page, '.ks-reader .ks-tools *, .ks-reader .ks-footer button'), []);
    const [book, deck] = await Promise.all([page.locator('.ks-reader .ks-volume').boundingBox(), page.locator('.ks-vinyl-mini').boundingBox()]);
    assert.ok(!overlap(book, deck), 'the record player is not on the book');
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('on its side: the book keeps the screen, the machine shrinks, and the box stands clear of the controls', async () => {
  const page = await phone(`index.html?sample=${HERE}`, SIDEWAYS, SAVED);
  try {
    await openReader(page);
    assert.equal(await noSidewaysScroll(page), true);
    const book = await page.locator('.ks-reader .ks-volume').boundingBox();
    const machine = await page.locator('.ks-gacha-machine').boundingBox();
    assert.ok(machine && machine.width <= 80, 'the capsule machine takes its phone size');
    // A phone on its side has room for the box beside the machine, clear of the book and the footer's buttons.
    await page.waitForFunction(() => window.KanshanBoxStand.shown);
    const stand = await page.locator('.ks-bb-stand').boundingBox();
    assert.ok(!overlap(book, stand), 'the box is not on the book');
    for (const control of await page.locator('.ks-reader .ks-footer > :is(.ks-modes, .ks-font)').all())
      assert.ok(!overlap(stand, await control.boundingBox()), 'the box is clear of the footer buttons');
    assert.ok(!overlap(book, await page.locator('.ks-vinyl-mini').boundingBox()), 'the record player is not on the book');
    assert.deepEqual(await outside(page, '.ks-reader .ks-tools *, .ks-reader .ks-footer button'), []);
    assert.ok(book.height >= 180, `the book keeps its height (${book.height}px)`);
    // Both are one tap away in Kanshan's menu.
    await page.locator('.ks-reader .ks-pet-button').click();
    await page.locator('.ks-pet-box').waitFor();
    assert.equal(await page.locator('.ks-pet-gacha').isVisible(), true);
    await page.locator('.ks-pet-gacha').click();
    await page.locator('.ks-gacha-slip, .ks-gacha-capsule').first().waitFor({timeout:20000});
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});
