(() => {
  'use strict';

  const reader = document.querySelector('.ks-reader');
  const pet = reader?.querySelector('.ks-pet');
  if (!pet || !window.KanshanArticleContext) return;
  const face = pet.querySelector('.ks-pet-button');
  const menu = pet.querySelector('.ks-pet-panel');
  const reminder = pet.querySelector('.ks-pet-bubble');
  const chatEntry = menu.querySelector('.ks-pet-chat');
  chatEntry.hidden = false;

  pet.insertAdjacentHTML('beforeend', `
    <aside class="ks-agent-popup ks-agent-invite" aria-label="看山的阅读问题" hidden>
      <button type="button" class="ks-agent-answer"><strong class="ks-agent-prompt"></strong><span>回答他</span></button>
      <button type="button" class="ks-agent-dismiss" aria-label="收起阅读问题">×</button>
    </aside>
    <section class="ks-agent-popup ks-agent-panel" id="ks-agent-chat" aria-labelledby="ks-agent-heading" hidden>
      <header class="ks-agent-head">
        <img src="assets/kanshan/official-idle-poster.webp" alt="">
        <strong id="ks-agent-heading">和刘看山聊聊</strong>
        <button type="button" class="ks-agent-clear" aria-controls="ks-agent-confirm" aria-expanded="false">清除记录</button>
        <button type="button" class="ks-agent-settings">陪读设置</button>
        <button type="button" class="ks-agent-close" aria-label="收起对话">×</button>
      </header>
      <div class="ks-agent-confirm" id="ks-agent-confirm" role="group" aria-labelledby="ks-agent-confirm-text" hidden>
        <p id="ks-agent-confirm-text">清除本篇对话、记忆和草稿？</p>
        <button type="button" class="ks-agent-cancel-clear">取消</button>
        <button type="button" class="ks-agent-do-clear">清除本篇对话</button>
      </div>
      <div class="ks-agent-scroll">
        <p class="ks-agent-storage" role="status" hidden>存储空间不足或不可用，本次对话只保存在此标签页。</p>
        <div class="ks-agent-log" role="log" aria-label="本篇对话"></div>
        <div class="ks-agent-status" role="status"></div>
        <div class="ks-agent-related" aria-live="polite"></div>
      </div>
      <form class="ks-agent-form">
        <div class="ks-agent-shortcuts">
          <button type="button" class="ks-agent-return">继续阅读</button>
          <button type="button" class="ks-agent-search" title="在知乎搜索输入框里的话题；留空时使用最近的提问，还没提问时使用文章标题">延伸阅读</button>
        </div>
        <div class="ks-agent-composer">
          <div class="ks-agent-tray" aria-label="待发送图片" hidden></div>
          <textarea rows="2" maxlength="4000" aria-label="回答看山或向他提问" placeholder="和看山聊聊，或粘贴截图…"></textarea>
          <input class="ks-agent-file" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden>
          <div class="ks-agent-actions">
            <button type="button" class="ks-agent-icon ks-agent-upload" aria-label="上传图片" title="上传图片（也可以直接粘贴截图）"><svg class="ks-agent-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.3l-8.2 8.2a5.3 5.3 0 0 1-7.5-7.5l8.6-8.6a3.5 3.5 0 0 1 5 5l-8.6 8.6a1.8 1.8 0 0 1-2.5-2.5l7.9-7.9"/></svg></button>
            <button type="button" class="ks-agent-icon ks-agent-voice" aria-label="语音输入" aria-pressed="false" title="语音输入：按一下开始说话，再按一下结束" hidden><svg class="ks-agent-glyph ks-agent-mic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg><svg class="ks-agent-glyph ks-agent-spin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5"/></svg></button>
            <span class="ks-agent-timer" aria-hidden="true" hidden></span>
            <button type="submit" class="ks-agent-send" aria-label="发送" title="发送（Enter）"><svg class="ks-agent-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5.5M6 11.5l6-6 6 6"/></svg></button>
          </div>
        </div>
        <p class="ks-agent-file-note" role="status" hidden></p>
      </form>
    </section>`);
  const get = name => pet.querySelector('.ks-agent-' + name);
  const invite = get('invite'), panel = get('panel'), log = get('log'), status = get('status');
  const related = get('related'), input = panel.querySelector('textarea');
  const scroll = get('scroll'), send = get('send'), search = get('search');
  const fileInput = get('file'), tray = get('tray'), upload = get('upload'), fileNote = get('file-note');
  const images = window.KanshanChatImages;
  const voice = get('voice'), timer = get('timer'), Voice = window.KanshanVoice;
  const VOICE_SECONDS = 60;
  let recording = null;
  const imageDrafts = new Map();
  const prefix = 'kanshan.agent.v1.';
  const volatileRecords = new Map();
  const conversationFields = ['history', 'memory', 'invite', 'attempted', 'skipInvite', 'version'];
  const http = /^https?:$/.test(location.protocol);
  const serviceHelp = '请运行 python scripts/kanshan_server.py，再从本地 AI 服务打开书页。';
  let session, statusPromise, contentsOpen = false;

  function readRecord(id) {
    let raw = volatileRecords.get(id);
    if (!raw) {
      try { raw = JSON.parse(localStorage.getItem(prefix + id)); } catch { /* New or unavailable storage. */ }
    }
    const history = Array.isArray(raw?.history) ? raw.history.filter(message =>
      ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string'
    ).slice(-8).map(({role, content, evidence, thumbs}) => ({
      role, content: content.slice(0, 4000),
      ...(role === 'user' && thumbs ? {thumbs: images.thumbnails(thumbs)} : {}),
      ...(role === 'assistant' && typeof evidence?.quote === 'string' && evidence.quote.length <= 360
        ? {evidence: {quote: evidence.quote}} : {}),
    })) : [];
    return {
      history,
      memory: typeof raw?.memory === 'string' ? raw.memory.slice(0, 1500) : '',
      draft: typeof raw?.draft === 'string' ? raw.draft.slice(0, 4000) : '',
      invite: typeof raw?.invite === 'string' ? raw.invite.slice(0, 4000) : '',
      attempted: raw?.attempted === true,
      skipInvite: raw?.skipInvite === true,
      version: typeof raw?.version === 'string' ? raw.version : '',
      dismissed: raw?.dismissed === true,
      lastView: raw?.lastView === 'chat' ? 'chat' : 'invite',
    };
  }

  function save(s, fields = Object.keys(s.record)) {
    const merged = readRecord(s.id);
    for (const field of fields) merged[field] = s.record[field];
    try {
      localStorage.setItem(prefix + s.id, JSON.stringify(merged));
      volatileRecords.delete(s.id);
    } catch { volatileRecords.set(s.id, merged); }
    if (session === s) get('storage').hidden = !volatileRecords.has(s.id);
  }
  function flushDraft(s) {
    if (!s.saveTimer) return;
    clearTimeout(s.saveTimer);
    s.saveTimer = null;
    save(s, ['draft']);
  }
  function nextVersion() {
    return window.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
  }

  async function request(path, body, signal) {
    let response;
    try {
      response = await fetch('/api/kanshan/' + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? {'Content-Type': 'application/json'} : undefined,
        body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error('连接不到陪读服务，请检查网络或本地服务。');
    }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('当前页面没有连接陪读服务。' + serviceHelp); }
    if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : '陪读服务暂时不可用。');
    return data;
  }
  function capabilities(refresh = false) {
    if (!http) return Promise.resolve({problem: serviceHelp});
    if (refresh || !statusPromise) {
      statusPromise = request('status', null, AbortSignal.timeout(8000)).then(data => {
        if (typeof data?.chat !== 'boolean' || typeof data?.related !== 'boolean') throw new Error(serviceHelp);
        return data;
      }).catch(error => ({problem: error.name === 'TimeoutError' ? '连接陪读服务超时，请重试。' : error.message}));
    }
    return statusPromise;
  }

  function place() {
    const popup = !panel.hidden ? panel : !invite.hidden ? invite : null;
    if (!popup) return;
    const view = window.visualViewport;
    const left = (view?.offsetLeft || 0) + 8, top = (view?.offsetTop || 0) + 8;
    const width = (view?.width || innerWidth) - 16, height = (view?.height || innerHeight) - 16;
    const box = face.getBoundingClientRect(), center = box.left + box.width / 2;
    popup.style.maxWidth = Math.max(1, width) + 'px';
    popup.style.maxHeight = Math.max(1, height) + 'px';
    const w = popup.offsetWidth, h = popup.offsetHeight;
    const x = Math.max(left, Math.min(left + width - w, center - w / 2));
    const above = box.top - top - 8, below = top + height - box.bottom - 8;
    const under = above < h && below > above;
    const y = Math.max(top, Math.min(top + height - h, under ? box.bottom + 8 : box.top - 8 - h));
    popup.style.left = x + 'px';
    popup.style.top = y + 'px';
    if (popup === invite) {
      invite.toggleAttribute('data-below', under);
      invite.style.setProperty('--ks-tail', Math.max(12, Math.min(w - 12, center - x)) + 'px');
    }
  }

  function showView() {
    const s = session;
    const wasOpen = !panel.hidden;
    panel.hidden = !s || s.view !== 'chat' || contentsOpen || !menu.hidden;
    const interrupted = s?.record.attempted && !s.pending && !s.record.history.length;
    invite.hidden = !s || s.view !== 'invite' || (!s.record.invite && !interrupted) ||
      contentsOpen || !menu.hidden || !reminder.hidden || pet.dataset.roaming === 'errand' ||
      reader.hasAttribute('data-tour-open');
    if (!invite.hidden) {
      get('prompt').textContent = s.record.invite || '这次没能生成阅读问题。';
      get('answer').lastElementChild.textContent = s.record.invite ? '回答他' : '查看';
    }
    if (wasOpen !== !panel.hidden) pet.dispatchEvent(new CustomEvent('ks:agent-panel', {detail:{open: !panel.hidden}}));
    if (s && menu.hidden) {
      face.setAttribute('aria-label', !panel.hidden ? '收起刘看山对话' : '看山书房');
      face.setAttribute('aria-expanded', String(!panel.hidden || !invite.hidden));
      face.setAttribute('aria-controls', 'ks-agent-chat ks-pet-panel');
      face.title = face.getAttribute('aria-label') + '（可拖动）';
      face.setAttribute('aria-description', '拖动可自由移动，也可用 Alt 加方向键移动。');
    }
    place();
  }
  const layout = new ResizeObserver(place);
  for (const el of [invite, panel, face, reader.querySelector('.ks-footer')]) layout.observe(el);
  new MutationObserver(place).observe(pet, {attributes: true, attributeFilter: ['style', 'data-positioned']});
  const visibility = new MutationObserver(showView);
  for (const el of [menu, reminder]) visibility.observe(el, {attributes: true, attributeFilter: ['hidden']});
  // While he runs to the capsule machine or the blind box, his question waits.
  visibility.observe(pet, {attributes: true, attributeFilter: ['data-roaming']});
  visibility.observe(reader, {attributes: true, attributeFilter: ['data-tour-open']});
  window.addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);

  function preview(src, label) {
    const img = document.createElement('img');
    img.className = 'ks-agent-thumb';
    img.src = src;
    img.alt = label;
    return img;
  }
  function showFiles(s) {
    tray.replaceChildren();
    tray.hidden = !s.images.length || s.pending?.mode === 'chat';
    if (tray.hidden) return;
    s.images.forEach((image, i) => {
      const item = document.createElement('span');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', '移除第 ' + (i + 1) + ' 张图片');
      remove.onclick = () => {
        s.images.splice(i, 1);
        fileNote.hidden = true;
        showFiles(s);
        buttons(s);
        input.focus();
      };
      item.append(preview(image.thumb, '待发送图片 ' + (i + 1)), remove);
      tray.append(item);
    });
  }
  function fileNotice(text) {
    fileNote.textContent = text;
    fileNote.hidden = !text;
  }
  function addFiles(files) {
    const s = session;
    if (!s || !files.length) return;
    if (s.pending?.mode === 'chat') { fileNotice('收到回复后可以继续添加图片。'); return; }
    const room = images.limit - s.images.length - (s.loadingImages || 0);
    const accepted = files.slice(0, Math.max(0, room));
    const limitMessage = accepted.length < files.length ? '每次最多发送 4 张图片。' : '';
    if (!accepted.length) { fileNotice(limitMessage); return; }
    s.loadingImages = (s.loadingImages || 0) + accepted.length;
    const draft = s.images;
    buttons(s);
    fileNotice('正在准备图片…');
    s.imageQueue = (s.imageQueue || Promise.resolve()).then(async () => {
      let errorText = '';
      for (const file of accepted) {
        if (session !== s || s.images !== draft) return;
        try {
          const attachment = await images.prepare(file);
          if (session === s && s.images === draft) draft.push(attachment);
        } catch (error) { errorText = error.message || '图片读取失败。'; }
      }
      if (session !== s || s.images !== draft) return;
      s.loadingImages -= accepted.length;
      showFiles(s);
      buttons(s);
      fileNotice(errorText || limitMessage || (s.loadingImages ? '正在准备图片…' : ''));
      place();
    });
  }
  upload.onclick = () => fileInput.click();
  fileInput.onchange = () => {
    addFiles(Array.from(fileInput.files));
    fileInput.value = '';
    input.focus();
  };
  panel.addEventListener('paste', event => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = Array.from(clipboard.files).filter(file => file.type.startsWith('image/'));
    if (!files.length) {
      for (const item of clipboard.items) {
        const file = item.kind === 'file' && item.type.startsWith('image/') && item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    event.preventDefault();
    const pasted = clipboard.getData('text/plain');
    if (pasted && event.target === input) {
      const room = input.maxLength - input.value.length + input.selectionEnd - input.selectionStart;
      input.setRangeText(pasted.slice(0, room), input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }
    addFiles(files);
  });
  // Kanshan quotes the article's formulas in TeX ($I_{\mathrm{LR}}$): show them as the
  // book does (rich-body.js's <ks-math>). A lone $ or "$5 to $10" stays text.
  const mathPattern = /\$\$([^$]{1,2000}?)\$\$|\\\[([\s\S]{1,2000}?)\\\]|\\\(([\s\S]{1,500}?)\\\)|\$([^\s$](?:[^$\n]{0,298}[^\s$])?)\$/g;
  function withMath(text) {
    const parts = document.createDocumentFragment();
    if (!customElements.get('ks-math')) { parts.append(text); return parts; }
    let last = 0;
    for (const match of text.matchAll(mathPattern)) {
      const display = match[1] ?? match[2], tex = (display ?? match[3] ?? match[4]).trim();
      if (!tex || (match[4] !== undefined && !/[\\^_{}]/.test(tex) && !/^[A-Za-z]$/.test(tex))) continue;
      parts.append(text.slice(last, match.index));
      const formula = document.createElement('ks-math');
      formula.dataset.tex = tex;
      if (display !== undefined) formula.dataset.display = 'block';
      formula.textContent = tex;   // copied text and the log's textContent keep the source
      parts.append(formula);
      last = match.index + match[0].length;
    }
    parts.append(text.slice(last));
    return parts;
  }
  function message({role, content, evidence, thumbs}) {
    const row = document.createElement('div');
    row.className = 'ks-agent-message';
    row.dataset.role = role;
    const name = document.createElement('small');
    name.textContent = role === 'user' ? '你' : '刘看山';
    row.append(name, role === 'assistant' ? withMath(content) : document.createTextNode(content));
    if (role === 'user' && thumbs?.length) {
      const pictures = document.createElement('div');
      pictures.className = 'ks-agent-pictures';
      pictures.append(...thumbs.map((src, i) => preview(src, '已发送图片 ' + (i + 1))));
      row.append(pictures);
    }
    if (role === 'assistant' && evidence && window.KanshanReaderSources?.findQuote(evidence.quote)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ks-agent-source';
      button.textContent = '看原文';
      button.title = evidence.quote;
      button.addEventListener('click', () => {
        const side = window.KanshanReaderSources.locate(evidence.quote);
        if (!side) {
          notice(status, '这句引文在当前文章中无法定位。');
          return;
        }
        setView('closed');
        document.dispatchEvent(new CustomEvent('ks:source-located', {detail: {side}}));
      });
      row.append(button);
    }
    return row;
  }
  function paintLog(s) {
    log.replaceChildren(...s.record.history.map(message));
    if (s.pending?.mode === 'chat') log.append(message({role:'user', content:s.pending.question, thumbs:s.pending.thumbs}));
  }
  function notice(node, text, label, action) {
    node.textContent = text || '';
    if (!label) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ks-agent-retry';
    button.textContent = label;
    button.addEventListener('click', action);
    node.append(button);
  }
  // 语音输入: one press starts recording, the next sends the clip to Doubao
  // and puts the words in the box, to be edited before sending.
  function paintVoice(s) {
    voice.hidden = !(s?.caps?.voice && Voice?.supported());
    const live = !!recording?.recorder && !recording.stopping;
    voice.classList.toggle('is-recording', live);
    voice.classList.toggle('is-busy', !!recording?.stopping);
    voice.setAttribute('aria-pressed', String(live));
    voice.disabled = !!recording?.stopping;
    const label = !recording ? '语音输入' : recording.stopping ? '正在识别' : !recording.recorder ? '取消' : '结束录音';
    voice.setAttribute('aria-label', label);
    voice.title = recording ? label : '语音输入：按一下开始说话，再按一下结束';
    timer.hidden = !live;
    if (live) {
      const seconds = Math.floor((Date.now() - recording.started) / 1000);
      timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
  }
  function cancelVoice() {
    const op = recording;
    if (!op) return;
    recording = null;
    clearInterval(op.timer);
    op.recorder?.cancel();
    op.controller?.abort();
    voice.style.removeProperty('--ks-voice-level');
    if (session) paintVoice(session);
  }
  async function startVoice(s) {
    if (recording || !Voice) return;
    const op = recording = {session: s};
    fileNotice('正在打开麦克风…');
    paintVoice(s);
    try {
      const recorder = await Voice.start({onLevel: level =>
        voice.style.setProperty('--ks-voice-level', Math.min(1, level * 4).toFixed(2))});
      if (recording !== op) { recorder.cancel(); return; }
      op.recorder = recorder;
      op.started = Date.now();
      op.timer = setInterval(() => {
        if (Date.now() - op.started >= VOICE_SECONDS * 1000) finishVoice();
        else paintVoice(s);
      }, 250);
      fileNotice('正在听…说完再按一下麦克风。');
    } catch (error) {
      if (recording !== op) return;
      recording = null;
      fileNotice(['NotAllowedError', 'SecurityError'].includes(error?.name) ? '没有麦克风权限：请在浏览器地址栏允许使用麦克风。'
        : error?.name === 'NotFoundError' ? '没有找到麦克风。' : '无法打开麦克风，请重试。');
    }
    if (session === s) paintVoice(s);
  }
  async function finishVoice() {
    const op = recording;
    if (!op?.recorder || op.stopping) return;
    op.stopping = true;
    clearInterval(op.timer);
    voice.style.removeProperty('--ks-voice-level');
    paintVoice(op.session);
    fileNotice('正在识别…');
    try {
      const {audio, seconds} = await op.recorder.stop();
      if (seconds < 0.4) throw new Error('录音太短了，请再说一次。');
      op.controller = new AbortController();
      const data = await request('transcribe', {audio}, op.controller.signal);
      if (recording !== op) return;
      const text = typeof data?.text === 'string' ? data.text.trim() : '';
      if (!text) fileNotice('没听清，请再说一次。');
      else {
        fileNotice('');
        input.value = (input.value + text).slice(0, 4000);
        input.focus({preventScroll: true});
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event('input'));
      }
    } catch (error) {
      if (recording === op && error?.name !== 'AbortError') fileNotice(error?.message || '语音识别失败，请重试。');
    } finally {
      if (recording === op) recording = null;
      if (session) paintVoice(session);
    }
  }
  voice.onclick = () => {
    if (!recording) startVoice(session);
    else if (!recording.recorder) cancelVoice();
    else finishVoice();
  };

  function buttons(s) {
    paintVoice(s);
    send.disabled = (!input.value.trim() && !s.images.length) || !!s.loadingImages || s.pending?.mode === 'chat';
    upload.disabled = s.images.length + (s.loadingImages || 0) >= images.limit || s.pending?.mode === 'chat';
    search.disabled = !!s.searching;
  }
  function paint(s) {
    if (session !== s) return;
    showFiles(s);
    paintLog(s);
    if (s.pending) notice(status, s.pending.mode === 'chat' ? '看山正在读你的消息…' : '看山正在读这篇文章…');
    else if (s.failure) {
      const {mode, message: explanation} = s.failure;
      notice(status, explanation, http ? '重试' : '', () => converse(s, mode, true));
    } else if (s.caps && !s.caps.chat) {
      notice(status, s.caps.problem || '陪读问答尚未启用。请在服务端设置 POE_API_KEY 后重启服务。', http ? '重新连接' : '', () => converse(s, 'invite', true));
    } else if (!s.record.history.length && s.record.attempted) {
      notice(status, '上次的阅读问题尚未生成。', '重新生成', () => converse(s, 'invite', true));
    } else notice(status, s.record.history.length ? '' : s.record.skipInvite ? '本篇对话已清除，可以重新提问。' : '你想聊聊文章里的哪一段？');
    buttons(s);
    showView();
    scroll.scrollTop = scroll.scrollHeight;
  }

  function setView(view, focus = false) {
    const s = session;
    if (!s) return;
    s.view = view;
    confirmClear(false);
    if (view !== 'closed') s.record.lastView = view;
    s.record.dismissed = true;
    save(s, ['dismissed', 'lastView']);
    showView();
    if (focus) (view === 'chat' ? input : view === 'invite' ? get('answer') : face).focus({preventScroll: true});
    if (view === 'chat') scroll.scrollTop = scroll.scrollHeight;
  }
  function end() {
    cancelVoice();
    if (!session) return;
    flushDraft(session);
    session.pending?.controller.abort();
    session.searching?.abort();
    if (session.images.length) imageDrafts.set(session.id, session.images);
    else imageDrafts.delete(session.id);
    session = null;
    contentsOpen = false;
    showView();
  }
  function begin(ctx) {
    if (!ctx?.id || !ctx.text?.trim()) return;
    end();
    const record = readRecord(ctx.id);
    const s = session = {id: ctx.id, record, images:imageDrafts.get(ctx.id) || [], view: record.dismissed ? 'closed' : 'invite'};
    fileNotice('');
    get('storage').hidden = !volatileRecords.has(s.id);
    input.value = record.draft;
    confirmClear(false);
    related.replaceChildren();
    paint(s);
    capabilities().then(caps => {
      if (session !== s) return;
      s.caps = caps;
      if (caps.chat && !s.record.attempted && !s.record.skipInvite && !s.record.history.length && !s.pending) converse(s, 'invite');
      else paint(s);
    });
  }
  function currentContext(s) {
    const ctx = window.KanshanArticleContext.read();
    if (ctx?.id === s.id) return ctx;
    end();
    if (ctx) begin(ctx);
    return null;
  }

  async function converse(s, mode, refresh = false) {
    if (session !== s || s.pending?.mode === 'chat') return;
    const question = mode === 'chat' ? input.value.trim() : '';
    const attachments = mode === 'chat' ? s.images.slice() : [];
    if (mode === 'chat' && (s.loadingImages || (!question && !attachments.length))) { input.focus(); return; }
    if (mode === 'invite' && s.pending) return;
    if (mode === 'chat') flushDraft(s);
    const ctx = currentContext(s);
    if (!ctx) return;
    const replacingInvite = mode === 'chat' && s.pending?.mode === 'invite';
    s.pending?.controller.abort();
    const controller = new AbortController();
    const thumbs = attachments.map(image => image.thumb);
    const op = s.pending = {controller, mode, question, thumbs};
    if (mode === 'chat') fileNotice('');
    if (mode === 'chat' && question) {
      // The question moves into the conversation at once, leaving the box
      // empty for the next one; a failed send puts it back.
      input.value = s.record.draft = '';
      clearTimeout(s.saveTimer);
      s.saveTimer = null;
      save(s, ['draft']);
    }
    const active = () => session === s && s.pending === op;
    s.failure = null;
    paint(s);
    const timeout = setTimeout(() => controller.abort(), 150000);
    try {
      const caps = await capabilities(refresh);
      if (!active()) return;
      s.caps = caps;
      if (!caps.chat) throw new Error(caps.problem || '陪读问答尚未启用。请在服务端设置 POE_API_KEY 后重启服务。');
      async function exchange() {
        if (!active()) return;
        const prior = readRecord(s.id);
        for (const field of conversationFields) s.record[field] = prior[field];
        if (mode === 'invite') {
          if (prior.history.length || (!refresh && (prior.attempted || prior.skipInvite))) return;
          s.record.attempted = true;
          save(s, ['attempted']);
        }
        const {id, title, author, text, anchor} = ctx;
        const history = prior.history.map(({role, content, thumbs}) => ({
          role, content: (thumbs?.length ? '[附图 ' + thumbs.length + ' 张] ' + content : content).slice(0, 4000),
        }));
        const data = await request('chat', {article:{id, title, author, text}, anchor, history,
          memory:prior.memory, question, mode,
          ...(attachments.length ? {images: attachments.map(({dataUrl}) => ({dataUrl}))} : {})}, controller.signal);
        if (!active()) return;
        const latest = readRecord(s.id);
        if (latest.version !== prior.version) throw new Error('本篇对话已在另一标签页更新，请重新发送。');
        if (typeof data?.reply !== 'string' || !data.reply.trim() || typeof data.memory !== 'string') {
          throw new Error('没有收到完整的模型回复，请重试。');
        }
        const fields = [...conversationFields];
        const reply = data.reply.trim().slice(0, 4000);
        if (mode === 'invite') s.record.invite = reply;
        else {
          s.record.history.push({role:'user', content:question, ...(thumbs.length ? {thumbs} : {})});
          s.images = [];
          imageDrafts.delete(s.id);
        }
        const answer = {role:'assistant', content:reply};
        if (mode === 'chat' && window.KanshanReaderSources?.findQuote(data.evidence?.quote))
          answer.evidence = {quote: data.evidence.quote};
        s.record.history.push(answer);
        s.record.history = s.record.history.slice(-8);
        s.record.memory = data.memory.slice(0, 1500);
        s.record.version = nextVersion();
        save(s, fields);
      }
      if (navigator.locks) {
        // Our own aborted invitation may still hold this article's lock until
        // its fetch unwinds. Let the user's first question take the next turn.
        const lockOptions = replacingInvite ? {signal: controller.signal} : {ifAvailable: true};
        await navigator.locks.request(prefix + s.id, lockOptions, lock => {
          if (lock) return exchange();
          if (mode === 'chat' || refresh) throw new Error('另一标签页正在等待看山回复，请稍后重试。');
        });
      } else await exchange();
    } catch (error) {
      if (active()) s.failure = {mode, message:controller.signal.aborted ? '模型回复超时，请重试。' : error.message};
      if (mode === 'chat' && question && !s.record.draft.trim()) {
        s.record.draft = question;
        save(s, ['draft']);
        if (session === s && !input.value.trim()) input.value = question;
      }
    } finally {
      clearTimeout(timeout);
      if (active()) { s.pending = null; paint(s); }
    }
  }

  // Zhihu finds, as the cards the 阅读盲盒 and 找相关讨论 share, at most `limit`.
  const cards = window.KanshanZhihuCards;
  function cardList(items, className, limit, {excerpt = false, skip = () => false} = {}) {
    const list = document.createElement(className === 'ks-agent-discussions' ? 'ol' : 'ul');
    list.className = 'ks-zh-cards ' + className;
    for (const item of items) {
      const post = cards.describe(item);
      if (!post || skip(post)) continue;
      const li = document.createElement('li');
      li.append(cards.card(item, {excerpt}));
      list.append(li);
      if (list.children.length === limit) break;
    }
    return list.children.length ? list : null;
  }
  function relatedLinks(items, ctx) {
    let original;
    try { original = new URL(ctx.url); } catch { /* Some offline samples omit the source URL. */ }
    const path = url => url.pathname.replace(/\/+$/, '');
    const here = post => {
      const url = new URL(post.url);
      return post.title === ctx.title.trim() || (original && original.hostname === url.hostname && path(original) === path(url));
    };
    const list = cardList(items, 'ks-agent-further', 5, {excerpt: true, skip: here});
    if (!list) return null;
    const tip = document.createElement('p');
    tip.className = 'ks-agent-discussion-tip';
    tip.textContent = '有全文的在书页里打开，其余在知乎打开；按浏览器的返回回到这里。';
    const fragment = document.createDocumentFragment();
    fragment.append(list, tip);
    return fragment;
  }
  // One Zhihu search at a time fills the related area; a newer one replaces it,
  // and a search that was replaced or abandoned never writes there.
  async function searchZhihu(s, {body, loading, show, empty, retry, refresh = false}) {
    s.searching?.abort();
    const controller = s.searching = new AbortController();
    const current = () => session === s && s.searching === controller;
    buttons(s);
    notice(related, loading);
    scroll.scrollTop = scroll.scrollHeight;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    try {
      const caps = await capabilities(refresh);
      if (!current()) return;
      s.caps = caps;
      if (!caps.related) throw new Error(caps.problem || '知乎检索尚未启用。请在服务端配置知乎检索凭据后重启服务。');
      const data = await request('related', body, controller.signal);
      if (!current()) return;
      if (!Array.isArray(data?.items)) throw new Error('没有收到完整的搜索结果，请重试。');
      const results = show(data.items);
      if (results) related.replaceChildren(results);
      else notice(related, empty);
    } catch (error) {
      if (current()) notice(related, timedOut ? '知乎检索超时，请重试。' : error.message, http ? '再查一次' : '', retry);
    } finally {
      clearTimeout(timeout);
      if (current()) { s.searching = null; buttons(s); place(); scroll.scrollTop = scroll.scrollHeight; }
    }
  }
  function findRelated(s, query, ctx, refresh = false) {
    if (!s || s.searching) return;
    return searchZhihu(s, {body: {query}, refresh, loading: '正在知乎查找延伸阅读…',
      empty: '没有找到相关内容，可以在输入框换一个关键词再查。', retry: () => findRelated(s, query, ctx, true),
      show: items => relatedLinks(items, ctx)});
  }

  // 找相关讨论: up to three Zhihu answers and articles about one sentence from the book.
  function discussionList(items, sentence) {
    const list = cardList(items, 'ks-agent-discussions', 3);
    if (!list) return null;
    const intro = document.createElement('p');
    intro.className = 'ks-agent-discussion-intro';
    const quote = sentence.length > 60 ? sentence.slice(0, 58) + '…' : sentence;
    intro.textContent = `看山在知乎找到 ${list.children.length} 篇讨论「${quote}」的内容：`;
    const tip = document.createElement('p');
    tip.className = 'ks-agent-discussion-tip';
    tip.textContent = '有全文的在书页里打开，其余在知乎打开；按返回回到这里。收起对话，就回到这句话继续读。';
    const fragment = document.createDocumentFragment();
    fragment.append(intro, list, tip);
    return fragment;
  }
  function findDiscussions(s, sentence, ctx, refresh = false) {
    return searchZhihu(s, {refresh, body: {sentence, article: {url: ctx.url || '', title: ctx.title || '', author: ctx.author || ''}},
      loading: '看山正在知乎找讨论这句话的回答和文章…', empty: '知乎上暂时没找到讨论这句话的内容。可以换一句试试。',
      retry: () => findDiscussions(s, sentence, ctx, true), show: items => discussionList(items, sentence)});
  }

  // Closing the chat after 找相关讨论 returns to the discussed sentence; otherwise focus goes back to Kanshan.
  function closeChat(focus = true) {
    cancelVoice();
    const wasOpen = !panel.hidden;
    setView('closed');
    if (wasOpen && window.KanshanReaderDiscussion?.resume()) return;
    if (focus) face.focus({preventScroll: true});
  }
  window.KanshanReaderAgent = {
    openChat() { setView('chat', true); },
    findDiscussions({sentence}) {
      const s = session;
      sentence = typeof sentence === 'string' ? sentence.replace(/\s+/g, ' ').trim().slice(0, 1200) : '';
      if (!s || !sentence) return false;
      const ctx = currentContext(s);
      if (!ctx) return false;
      setView('chat');
      findDiscussions(s, sentence, ctx);
      related.tabIndex = -1;
      related.focus({preventScroll: true});
      return true;
    },
    // A tap on Kanshan closes an open chat; otherwise it opens his menu, where
    // 和看山聊聊 brings the conversation (and his opening question) back.
    activatePet() {
      if (!session || panel.hidden) return false;
      closeChat();
      return true;
    },
  };
  get('answer').onclick = () => setView('chat', true);
  function confirmClear(open) {
    get('confirm').hidden = !open;
    get('clear').setAttribute('aria-expanded', String(open));
    if (open) get('cancel-clear').focus();
    place();
  }
  get('clear').onclick = () => confirmClear(get('confirm').hidden);
  get('cancel-clear').onclick = () => {
    confirmClear(false);
    get('clear').focus();
  };
  get('do-clear').onclick = () => {
    const s = session;
    if (!s) return;
    end();
    imageDrafts.delete(s.id);
    fileNotice('');
    const clean = session = {id:s.id, view:'chat', caps:s.caps, images:[], record:{
      history:[], memory:'', draft:'', invite:'', attempted:false, skipInvite:true, dismissed:true, lastView:'chat', version:nextVersion(),
    }};
    input.value = '';
    related.replaceChildren();
    confirmClear(false);
    save(clean);
    paint(clean);
    input.focus({preventScroll: true});
  };
  get('dismiss').onclick = () => setView('closed', true);
  get('close').onclick = () => closeChat();
  get('settings').onclick = () => {
    setView('closed');
    pet.dispatchEvent(new Event('ks:pet-menu'));
  };
  get('return').onclick = () => {
    closeChat(false);
    if (reader.querySelector('.ks-leaf .ks-body:focus')) return;
    const passage = [...reader.querySelectorAll('.ks-leaf .ks-body')].find(el => el.getClientRects().length);
    if (passage) { passage.tabIndex = -1; passage.focus({preventScroll: true}); }
  };
  search.onclick = () => {
    const s = session;
    if (!s) return;
    const ctx = currentContext(s);
    const lastQuestion = s.record.history.findLast(message => message.role === 'user')?.content;
    if (ctx) findRelated(s, (input.value.trim() || lastQuestion || ctx.title).slice(0, 200), ctx);
  };
  get('form').onsubmit = event => {
    event.preventDefault();
    if (session) converse(session, 'chat', !!session.failure || !session.caps?.chat);
  };
  input.oninput = () => {
    const s = session;
    if (!s) return;
    s.record.draft = input.value;
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(() => flushDraft(s), 200);
    buttons(s);
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      get('form').requestSubmit();
    }
  };
  for (const popup of [invite, panel]) popup.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (popup === panel) closeChat(); else setView('closed', true);
    }
  });
  reader.addEventListener('cancel', event => {
    if (!panel.hidden) { event.preventDefault(); closeChat(); }
  });
  window.addEventListener('pagehide', () => { cancelVoice(); if (session) flushDraft(session); });
  window.addEventListener('storage', event => {
    const s = session;
    if (!s || event.key !== prefix + s.id || volatileRecords.has(s.id)) return;
    const latest = readRecord(s.id);
    if (s.record.version !== latest.version) {
      for (const field of conversationFields) s.record[field] = latest[field];
      if (latest.skipInvite && !latest.history.length) {
        s.failure = null;
        clearTimeout(s.saveTimer);
        s.saveTimer = null;
        input.value = s.record.draft = latest.draft;
        s.pending?.controller.abort();
        s.pending = null;
        s.images = [];
        s.loadingImages = 0;
        s.imageQueue = null;
        imageDrafts.delete(s.id);
        fileNotice('');
        related.replaceChildren();
      }
      paint(s);
    }
  });
  document.addEventListener('ks:reader', ({detail}) => {
    if (detail.type === 'close') end();
    else if (detail.type === 'open') begin(window.KanshanArticleContext.read());
    else if (detail.type === 'contents') { contentsOpen = detail.open; showView(); }
    else if (detail.type === 'turn' || detail.type === 'page') {
      if (session) currentContext(session);
      place();
    }
  });
  if (reader.open) begin(window.KanshanArticleContext.read());
})();
