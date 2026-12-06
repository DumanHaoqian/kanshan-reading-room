// node tests/reader-agent.cjs [HTTP entry URL], with Playwright and optional CHROME_PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const entry = new URL(process.argv[2] || 'http://127.0.0.1/index.html');
entry.searchParams.set('sample', 'd-opsd');
let browser;
before(async () => {
  // A fake microphone (a steady tone) for 语音输入, granted without a prompt.
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
});
after(async () => { await browser?.close(); });

async function fixture({width = 390, evidenceFor, chatError, chatReply, chatDelay = 0, voice} = {}) {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height: 710 } });
  await context.grantPermissions(['microphone'], {origin: entry.origin});
  const calls = [], clips = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== entry.origin) return route.abort();
    if (url.pathname === '/api/kanshan/status') return route.fulfill({json:{chat:true, related:false, voice:!!voice}});
    if (url.pathname === '/api/kanshan/transcribe' && voice) {
      clips.push(route.request().postDataJSON().audio);
      const answer = voice(clips.length);
      return route.fulfill(answer.error ? {status:answer.status || 502, json:{error:answer.error}} : {json:{text:answer.text}});
    }
    if (url.pathname === '/api/kanshan/chat') {
      const payload = route.request().postDataJSON();
      calls.push(payload);
      if (payload.mode === 'chat' && chatDelay) await new Promise(resolve => setTimeout(resolve, chatDelay));
      const error = chatError?.(payload);
      if (error) return route.fulfill({status:502, json:{error}});
      const reply = payload.mode === 'invite' ? '为什么模型要观察自己的采样过程？' : chatReply || '已收到这次提问。';
      return route.fulfill({json:{reply, memory:'本篇摘要' + calls.length, evidence: evidenceFor?.(payload)}});
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({status:404, json:{error:'未知接口'}});
    if (process.argv[2]) return route.continue();
    // Serve the repository's real book and assets without starting a test server.
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + path.sep)) return route.abort();
    try {
      await fs.access(file);
      return await route.fulfill({path:file});
    } catch { return route.fulfill({status:404}); }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  return {context, page, calls, clips};
}

async function openBook(page, url = entry.href) {
  await page.goto(url);
  await page.locator('#open-reader').click();
}

const pngPath = path.join(root, 'assets', 'zhihu-logo.png');

test('a pasted image and caption can replace an uploaded attachment, and history keeps only its thumbnail', async () => {
  const {context, page, calls} = await fixture();
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.ks-agent-upload').click();
    await (await chooser).setFiles(pngPath);
    const tray = page.locator('.ks-agent-tray');
    await tray.getByRole('img').waitFor();
    await tray.getByRole('button', {name:'移除第 1 张图片'}).click();
    assert.ok(await tray.isHidden());
    const input = page.locator('.ks-agent-form textarea');
    await input.fill('比较：');
    const png = (await fs.readFile(pngPath)).toString('base64');
    await input.evaluate((el, encoded) => {
      const clipboard = new DataTransfer();
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      clipboard.items.add(new File([bytes], '截图.png', {type:'image/png'}));
      clipboard.setData('text/plain', '这个图和原文');
      el.setSelectionRange(el.value.length, el.value.length);
      el.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData:clipboard}));
    }, png);
    await tray.getByRole('img').waitFor();
    assert.equal(await input.inputValue(), '比较：这个图和原文');
    await input.press('Enter');
    await page.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    assert.equal(calls[1].images.length, 1);
    assert.equal(calls[1].images[0].dataUrl, 'data:image/png;base64,' + png);
    assert.equal(calls[1].question, '比较：这个图和原文');
    assert.ok(await tray.isHidden());
    await openBook(page);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    const thumb = page.locator('.ks-agent-message[data-role="user"] .ks-agent-thumb');
    await thumb.waitFor();
    assert.match(await thumb.getAttribute('src'), /^data:image\/(webp|png);base64,/);
    await input.fill('继续解释');
    await input.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.ks-agent-message').length === 5);
    assert.equal(calls[2].images, undefined);
    assert.doesNotMatch(JSON.stringify(calls[2].history), /base64|data:image/);
    assert.ok(calls[2].history.some(turn => turn.role === 'user' && turn.content.includes('比较：这个图和原文')));
  } finally { await context.close(); }
});

test('an image-only turn preserves the attachment and retry button through a separate file error', async () => {
  let failures = 0;
  const {context, page, calls} = await fixture({chatError: payload =>
    payload.mode === 'chat' && failures++ === 0 ? '模型临时中断。' : ''});
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const files = page.locator('.ks-agent-file');
    const tray = page.locator('.ks-agent-tray');
    const send = page.locator('.ks-agent-send');
    assert.ok(await send.isDisabled());
    await files.setInputFiles(pngPath);
    await tray.getByRole('img').waitFor();
    assert.ok(await send.isEnabled());
    await send.click();
    const status = page.locator('.ks-agent-status');
    const retry = status.getByRole('button', {name:'重试'});
    await retry.waitFor();
    await files.setInputFiles({name:'wrong.txt', mimeType:'text/plain', buffer:Buffer.from('wrong type')});
    const note = page.locator('.ks-agent-file-note');
    await note.filter({hasText:'PNG'}).waitFor();
    assert.match(await status.textContent(), /模型临时中断/);
    assert.equal(await tray.getByRole('img').count(), 1);
    await retry.click();
    await page.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1].images, calls[2].images);
    assert.deepEqual(calls[1].history, calls[2].history);
    assert.equal(await page.locator('.ks-agent-message[data-role="user"]').count(), 1);
    assert.ok(await tray.isHidden());
    assert.ok(await retry.isHidden());
  } finally { await context.close(); }
});

test('multiple-file selection respects the four-image limit and removing one frees a slot', async () => {
  const {context, page, calls} = await fixture();
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const png = await fs.readFile(pngPath);
    const files = Array.from({length:5}, (_, n) => ({name:'图' + n + '.png', mimeType:'image/png', buffer:png}));
    await page.locator('.ks-agent-file').setInputFiles(files);
    await page.locator('.ks-agent-file-note').filter({hasText:'4 张'}).waitFor();
    const tray = page.locator('.ks-agent-tray');
    assert.equal(await tray.getByRole('img').count(), 4);
    assert.ok(await page.locator('.ks-agent-upload').isDisabled());
    await tray.getByRole('button', {name:'移除第 2 张图片'}).click();
    assert.equal(await tray.getByRole('img').count(), 3);
    assert.ok(await page.locator('.ks-agent-upload').isEnabled());
    assert.equal(calls.length, 1, 'selecting files alone never contacts the model');
  } finally { await context.close(); }
});

test('an invitation uses the full article and later questions resume the saved conversation', async () => {
  const {context, page, calls} = await fixture();
  try {
    await openBook(page);
    const invite = page.locator('.ks-agent-invite');
    const panel = page.locator('.ks-agent-panel');
    const field = panel.getByRole('textbox');
    await invite.waitFor();
    assert.equal(await invite.locator('.ks-agent-answer span').textContent(), '回答他');
    const tail = (await page.locator('#article-body p').last().textContent()).trim().slice(-24);
    assert.ok(calls[0].article.text.includes(tail));
    assert.ok(calls[0].anchor && !calls[0].anchor.includes(tail), 'the current spread and the full article are distinct');
    assert.equal(calls[0].mode, 'invite');
    // Running to the capsule machine or the blind box, he leaves his question behind until he is back.
    const roam = kind => page.evaluate(kind => {
      const pet = document.querySelector('.ks-pet');
      if (kind) pet.dataset.roaming = kind; else delete pet.dataset.roaming;
    }, kind);
    await roam('errand');
    await invite.waitFor({state:'hidden'});
    await roam(null);
    await invite.waitFor();
    await invite.getByRole('button', {name:'收起阅读问题'}).click();
    // His question waits in the chat, which his menu reopens.
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    await panel.locator('.ks-agent-message').filter({hasText:'为什么模型要观察自己的采样过程？'}).waitFor();
    await field.fill('第一问');
    await field.press('Enter');
    await panel.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    assert.deepEqual(calls[1].history, [{role:'assistant', content:'为什么模型要观察自己的采样过程？'}]);
    assert.equal(calls[1].memory, '本篇摘要1');
    await field.fill('我还想问一个问题');
    await openBook(page);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    assert.equal(await field.inputValue(), '我还想问一个问题');
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.ks-agent-message').length === 5);
    assert.deepEqual(calls.map(call => call.mode), ['invite','chat','chat']);
    assert.equal(calls[2].memory, '本篇摘要2');
    assert.equal(calls[2].history[1].content, '第一问');
    assert.equal(calls[2].question, '我还想问一个问题');
  } finally { await context.close(); }
});

test('a sent question leaves the box at once, and comes back to it if sending fails', async () => {
  let fail = false;
  const {context, page} = await fixture({chatDelay:600, chatError: payload => fail && payload.mode === 'chat' && '模型暂时不可用。'});
  try {
    await openBook(page);
    await page.locator('.ks-agent-invite').waitFor();
    await page.locator('.ks-agent-answer').click();
    const panel = page.locator('.ks-agent-panel');
    const field = panel.getByRole('textbox');
    await field.fill('好的，谢谢你');
    await field.press('Enter');
    await panel.locator('.ks-agent-message').filter({hasText:'好的，谢谢你'}).waitFor();
    assert.equal(await field.inputValue(), '', 'the box is empty while Kanshan reads it');
    await panel.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    assert.equal(await field.inputValue(), '');
    fail = true;
    await field.fill('再问一个');
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ks-agent-panel textarea').value === '');
    await page.waitForFunction(() => document.querySelector('.ks-agent-panel textarea').value === '再问一个', null, {timeout:5000});
    // Reopening the book keeps the unsent question as the draft.
    await openBook(page);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    assert.equal(await field.inputValue(), '再问一个');
  } finally { await context.close(); }
});

test('语音: one press records, the next puts the recognised words in the box; a failure says why', async () => {
  const {context, page, clips} = await fixture({voice: n => n === 1 ? {text:'第二段讲的是什么'} : {status:503, error:'豆包语音拒绝了密钥。'}});
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const panel = page.locator('.ks-agent-panel'), field = panel.getByRole('textbox');
    const mic = panel.locator('.ks-agent-voice'), note = panel.locator('.ks-agent-file-note');
    await mic.waitFor();
    await field.fill('请问：');
    await mic.click();
    await page.waitForFunction(() => document.querySelector('.ks-agent-voice').getAttribute('aria-label') === '结束录音');
    assert.equal(await mic.getAttribute('aria-pressed'), 'true');
    assert.match(await panel.locator('.ks-agent-timer').textContent(), /^0:0[0-9]$/, 'the time shows beside the microphone');
    await page.waitForTimeout(1300);
    await mic.click();
    await page.waitForFunction(() => document.querySelector('.ks-agent-panel textarea').value === '请问：第二段讲的是什么');
    assert.equal(await mic.getAttribute('aria-label'), '语音输入');
    assert.equal(await mic.getAttribute('aria-pressed'), 'false');
    assert.ok(await panel.locator('.ks-agent-timer').isHidden());
    assert.ok(await note.isHidden());
    // The clip is a 16 kHz mono WAV of about the time recorded.
    const clip = Buffer.from(clips[0], 'base64');
    assert.equal(clip.toString('latin1', 0, 4) + clip.toString('latin1', 8, 12), 'RIFFWAVE');
    assert.equal(clip.readUInt16LE(22), 1);
    assert.equal(clip.readUInt32LE(24), 16000);
    const seconds = (clip.length - 44) / 32000;
    assert.ok(seconds > 1 && seconds < 3, `recorded ${seconds}s`);
    // The words are an ordinary draft: kept, and sendable.
    assert.equal(await panel.locator('.ks-agent-send').isEnabled(), true);
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('kanshan.agent.v1.')
      && JSON.parse(localStorage.getItem(key)).draft === '请问：第二段讲的是什么'));
    await mic.click();
    await page.waitForTimeout(700);
    await mic.click();
    await note.filter({hasText:'豆包语音拒绝了密钥。'}).waitFor();
    assert.equal(await field.inputValue(), '请问：第二段讲的是什么', 'a failed clip leaves the box as it was');
    assert.equal(await mic.getAttribute('aria-label'), '语音输入');
    // Closing the chat mid-recording stops the microphone without sending anything.
    await mic.click();
    await page.waitForFunction(() => document.querySelector('.ks-agent-voice').getAttribute('aria-label') === '结束录音');
    await panel.locator('.ks-agent-close').click();
    await page.waitForTimeout(300);
    assert.equal(clips.length, 2);
    assert.equal(await mic.getAttribute('aria-label'), '语音输入');
  } finally { await context.close(); }
});

test('the composer names its icon buttons: a paperclip for pictures, a round send button', async () => {
  const {context, page} = await fixture({voice: () => ({text:''})});
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const panel = page.locator('.ks-agent-panel');
    await panel.getByRole('button', {name:'语音输入'}).waitFor();
    const send = panel.getByRole('button', {name:'发送'});
    assert.ok(await panel.getByRole('button', {name:'上传图片'}).isVisible());
    assert.ok(await send.isDisabled(), 'nothing to send yet');
    await panel.getByRole('textbox').fill('你好');
    assert.ok(await send.isEnabled());
    for (const name of ['继续阅读', '延伸阅读']) assert.ok(await panel.getByRole('button', {name}).isVisible());
  } finally { await context.close(); }
});

test('语音 stays hidden while the server has no Doubao key', async () => {
  const {context, page} = await fixture();
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    await page.locator('.ks-agent-panel .ks-agent-send').waitFor();
    assert.ok(await page.locator('.ks-agent-voice').isHidden());
  } finally { await context.close(); }
});

test('after a chat, a tap on Kanshan still opens his menu, and the menu brings the chat back', async () => {
  const {context, page} = await fixture({width: 1100});
  try {
    await openBook(page);
    const pet = page.locator('.ks-reader .ks-pet-button'), menu = page.locator('.ks-pet-panel');
    const chat = page.locator('.ks-agent-panel'), field = chat.getByRole('textbox');
    await page.locator('.ks-agent-answer').click();
    await field.fill('第一问');
    await field.press('Enter');
    await chat.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    // Kanshan closes the open chat ...
    assert.equal(await pet.getAttribute('aria-label'), '收起刘看山对话');
    await pet.click();
    await chat.waitFor({state:'hidden'});
    // ... and from then on opens his menu, not the chat.
    assert.equal(await pet.getAttribute('aria-label'), '看山书房');
    await pet.click();
    await menu.waitFor();
    assert.ok(await menu.getByRole('button', {name: '运动一下'}).isVisible(), 'the menu, not the chat');
    assert.ok(await chat.isHidden());
    await pet.click();
    await menu.waitFor({state:'hidden'});
    // Leaving with 继续阅读 is the same.
    await pet.click();
    await page.locator('.ks-pet-chat').click();
    await chat.waitFor();
    assert.equal(await chat.locator('.ks-agent-message').count(), 3, 'his question, mine and his reply');
    await chat.locator('.ks-agent-return').click();
    await chat.waitFor({state:'hidden'});
    await pet.click();
    await menu.waitFor();
    assert.ok(await menu.getByRole('button', {name: '运动一下'}).isVisible());
  } finally { await context.close(); }
});

test('formulas Kanshan quotes in TeX show as math in his reply, while prices with $ stay text', async () => {
  const reply = '同一张 $I_{\\mathrm{LR}}$ 对应许多 \\(I_{\\mathrm{HR}}\\)，而价格从 $5 到 $10 不等。';
  const {context, page} = await fixture({chatReply: reply});
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const field = page.locator('.ks-agent-panel').getByRole('textbox');
    await field.fill('有公式吗');
    await field.press('Enter');
    const answer = page.locator('.ks-agent-message[data-role="assistant"]').last();
    await answer.locator('ks-math').first().waitFor();
    const formulas = await answer.locator('ks-math').evaluateAll(all => all.map(el => [el.dataset.tex, !!el.shadowRoot?.querySelector('math')]));
    assert.deepEqual(formulas, [['I_{\\mathrm{LR}}', true], ['I_{\\mathrm{HR}}', true]]);
    const text = await answer.textContent();
    assert.ok(text.includes('价格从 $5 到 $10 不等'), text);
    assert.ok(!text.includes('$I_'), 'the TeX delimiters are gone');
  } finally { await context.close(); }
});

test('confirmed deletion clears only this article and reopening it does not generate a new invitation', async () => {
  const {context, page, calls} = await fixture();
  try {
    await openBook(page);
    await page.locator('.ks-agent-answer').click();
    const panel = page.locator('.ks-agent-panel');
    const field = panel.getByRole('textbox');
    await field.fill('留在第一篇的草稿');
    const other = new URL(entry);
    other.searchParams.set('sample','su-yang');
    await openBook(page, other.href);
    await page.locator('.ks-agent-answer').click();
    assert.equal(await field.inputValue(), '');
    await field.fill('会被清除的草稿');
    await panel.getByRole('button',{name:'清除记录'}).click();
    await panel.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await field.inputValue(), '会被清除的草稿');
    await panel.getByRole('button',{name:'清除记录'}).click();
    await panel.getByRole('button',{name:'清除本篇对话'}).click();
    await openBook(page, other.href);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    assert.equal(await field.inputValue(), '');
    assert.equal(await panel.locator('.ks-agent-message').count(), 0);
    await field.fill('重新开始');
    await field.press('Enter');
    await panel.locator('.ks-agent-message').filter({hasText:'已收到这次提问。'}).waitFor();
    assert.deepEqual(calls.map(call => call.mode), ['invite','invite','chat']);
    assert.deepEqual(calls[2].history, []);
    assert.equal(calls[2].memory, '');
    await openBook(page);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    assert.equal(await field.inputValue(), '留在第一篇的草稿');
  } finally { await context.close(); }
});

test('an offline file explains how to connect and makes no API requests', async () => {
  const context = await browser.newContext({reducedMotion:'reduce'});
  try {
    const page = await context.newPage();
    const requests = [];
    page.on('request', request => { if (request.url().includes('/api/kanshan/')) requests.push(request.url()); });
    const file = pathToFileURL(path.join(root,'index.html'));
    file.searchParams.set('sample','d-opsd');
    await openBook(page, file.href);
    await page.locator('.ks-pet-button').click();
    await page.getByRole('button', {name:'和看山聊聊'}).click();
    assert.match(await page.locator('.ks-agent-status').textContent(), /本地 AI 服务/);
    assert.equal(await page.locator('.ks-agent-message').count(), 0);
    assert.deepEqual(requests, []);
  } finally { await context.close(); }
});

for (const width of [390, 1300]) test('a verified answer returns to the cited words at width ' + width, async () => {
  let quote;
  const {context, page} = await fixture({width, evidenceFor: ({mode, question}) =>
    mode === 'chat' ? {quote: question === '再确认' ? '正文中并不存在的引用' : quote} : undefined});
  try {
    await openBook(page);
    quote = (await page.locator('#article-body p').last().textContent()).trim().slice(-24);
    await page.locator('.ks-agent-answer').click();
    const field = page.locator('.ks-agent-panel textarea');
    await field.fill('文末的依据在哪？');
    await field.press('Enter');
    const button = page.getByRole('button', {name:'看原文', exact:true});
    await button.waitFor();
    await field.fill('再确认');
    await field.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.ks-agent-message').length === 5);
    assert.equal(await button.count(), 1, 'unverified evidence never produces an action');
    await openBook(page);
    await page.locator('.ks-pet-button').click();
    await page.locator('.ks-pet-chat').click();
    await button.waitFor();
    assert.equal(await button.getAttribute('title'), quote, 'evidence survives reopening alongside the reply');
    await page.evaluate(() => {
      document.addEventListener('ks:source-located', ({detail}) => { document.body.dataset.locatedSide = detail.side; }, {once:true});
    });
    await button.click();
    assert.equal(await page.locator('.ks-agent-panel').isHidden(), true);
    assert.ok(Number(await page.locator('.ks-progress-slider').inputValue()) > 1);
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ks-body')), true);
    const readHighlight = () => page.evaluate(() => Array.from(CSS.highlights.get('ks-cited-quote') || [], r => r.toString()).join(''));
    assert.equal(await readHighlight(), quote);
    assert.match(await page.locator('body').getAttribute('data-located-side'), width === 390 ? /^single$/ : /^(left|right)$/);
    await page.getByRole('button', {name:'词首色块',exact:true}).click();
    await page.waitForFunction(() => {
      const range = [...CSS.highlights.get('ks-cited-quote') || []][0];
      return range?.startContainer.isConnected && document.querySelector('.ks-leaf .rps-prefix');
    });
    assert.equal(await readHighlight(), quote);
  } finally { await context.close(); }
});

