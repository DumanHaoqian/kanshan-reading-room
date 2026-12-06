// 书房导览: welcomes first-time visitors on home.html and walks through the
// five key corners of .ks-reader with a non-blocking spotlight card.
(() => {
  'use strict';

  const STORAGE_KEY = 'kanshan.guide.v1';
  const memoryState = { homeDismissed: false, readerDone: false };

  function readState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && typeof raw === 'object') {
        return {
          homeDismissed: raw.homeDismissed === true,
          readerDone: raw.readerDone === true,
        };
      }
    } catch { /* Fall back to in-memory state when storage is unavailable. */ }
    return { ...memoryState };
  }

  function writeState(patch) {
    const next = { ...readState(), ...patch };
    memoryState.homeDismissed = next.homeDismissed;
    memoryState.readerDone = next.readerDone;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch { /* In-memory state still tracks this session. */ }
    return next;
  }

  function hasTourParam() {
    return new URLSearchParams(location.search).get('tour') === '1';
  }

  // Avoid popping unsolicited overlays over existing WebDriver suites unless a
  // test explicitly requests the guide via ?tour=1 or __KANSHAN_FORCE_GUIDE.
  function autoStartAllowed() {
    return hasTourParam() || window.__KANSHAN_FORCE_GUIDE === true || !navigator.webdriver;
  }

  function clearTourParam() {
    if (!hasTourParam()) return;
    const url = new URL(location.href);
    url.searchParams.delete('tour');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  // ---- 1. Home page welcome hook (home.html) ---------------------------------
  const homeGuide = document.getElementById('home-guide');
  const homePet = document.querySelector('.home-pet');
  if (homeGuide && homePet) {
    const goLink = homeGuide.querySelector('.home-guide-go');
    const syncHomeLink = () => {
      if (!goLink) return;
      const state = readState();
      try {
        const target = new URL(goLink.getAttribute('href') || 'index.html?sample=d-opsd&reader=1', location.href);
        if (!state.readerDone) {
          target.searchParams.set('tour', '1');
          if (goLink.textContent !== '带我逛逛书房') goLink.textContent = '带我逛逛书房';
        } else {
          target.searchParams.delete('tour');
          if (goLink.textContent !== '带我读这篇') goLink.textContent = '带我读这篇';
        }
        const nextHref = target.pathname.split('/').pop() + target.search;
        if (goLink.getAttribute('href') !== nextHref) goLink.setAttribute('href', nextHref);
      } catch { /* Keep existing href on malformed base. */ }
    };

    if (goLink) {
      new MutationObserver(syncHomeLink).observe(goLink, { attributes: true, attributeFilter: ['href'] });
      goLink.addEventListener('click', () => writeState({ homeDismissed: true }));
    }
    for (const selector of ['.home-guide-close', '.home-guide-ok']) {
      homeGuide.querySelector(selector)?.addEventListener('click', () => writeState({ homeDismissed: true }));
    }
    homeGuide.addEventListener('keydown', event => {
      if (event.key === 'Escape') writeState({ homeDismissed: true });
    });

    const initial = readState();
    syncHomeLink();
    if ((hasTourParam() || (!initial.homeDismissed && autoStartAllowed())) && homeGuide.hidden) {
      clearTourParam();
      requestAnimationFrame(() => {
        if (homeGuide.hidden && !homePet.hidden) {
          homePet.click();
          syncHomeLink();
        }
      });
    }
  }

  // ---- 2. Book reader 5-step spotlight tour (index.html) ---------------------
  const reader = document.querySelector('.ks-reader');
  if (!reader) return;

  function visibleRects(selectors) {
    const boxes = [];
    for (const selector of selectors) {
      for (const el of reader.querySelectorAll(selector)) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 2 && rect.height > 2 && getComputedStyle(el).visibility !== 'hidden') {
          boxes.push(rect);
        }
      }
    }
    if (!boxes.length) return null;
    const left = Math.min(...boxes.map(b => b.left));
    const top = Math.min(...boxes.map(b => b.top));
    const right = Math.max(...boxes.map(b => b.right));
    const bottom = Math.max(...boxes.map(b => b.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  const STEPS = [
    {
      id: 'styles',
      title: '四种伴读排版与夜读纸面',
      targets: () => visibleRects(['.ks-style-switch']),
      body: () => '在顶部切换<b>彩字批注</b>、<b>词首色块</b>或四色<b>阅读尺</b>减轻长文视觉疲劳；点月亮图标可切换深色护眼纸面（现在就能点一下试试！）。',
    },
    {
      id: 'sentences',
      title: '逐句跟读与金句收藏',
      targets: () => visibleRects(['.ks-spread']),
      pad: -4,
      body: () => '按键盘 <kbd>↑</kbd> <kbd>↓</kbd> 可逐句移动视线；在书页上划选喜欢的一句话，即可<b>收藏这句</b>或让看山<b>找相关讨论</b>。',
    },
    {
      id: 'vinyl',
      title: '33⅓ 转伴读黑胶唱机',
      targets: () => visibleRects(['.ks-vinyl-mini', '.ks-vinyl-panel']),
      body: () => '点开左上角的小唱片，10 首公版曲目按「深度专注」「人文漫读」「轻松扫读」分好了组，边听边读更容易沉进去。',
    },
    {
      id: 'corner',
      title: '句子扭蛋机与阅读盲盒',
      targets: () => visibleRects(['.ks-gacha-machine', '.ks-bb-stand']) || visibleRects(['.ks-pet-button']),
      body: () => visibleRects(['.ks-gacha-machine', '.ks-bb-stand'])
        ? '左下角扭一颗扭蛋重温你收藏过的金句；拆开旁边的<b>阅读盲盒</b>，我会按你的口味去知乎挑一篇惊喜好文！'
        : '点开我的菜单选<b>看山扭蛋机</b>或<b>打开阅读盲盒</b>，随时重温收藏金句、抽取知乎惊喜好文！',
    },
    {
      id: 'kanshan',
      title: '找我聊全文、换装与知乎登录',
      targets: () => visibleRects(['.ks-pet-button']),
      body: () => '点我可以带着整篇文章发图或语音提问、试穿 12 套职业装！返回页面右上角点头像还能<b>知乎一键登录</b>，同步你的近期收藏。',
    },
  ];

  // Add top-bar "?" trigger inside .ks-style-tools
  const styleTools = reader.querySelector('.ks-style-tools');
  let triggerBtn = null;
  if (styleTools) {
    triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'ks-guide-trigger';
    triggerBtn.setAttribute('aria-label', '书房导览');
    triggerBtn.title = '30 秒了解看山书房用法';
    triggerBtn.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/>' +
      '<path d="M9.6 9.3a2.5 2.5 0 1 1 3.5 2.3c-.7.35-1.1.85-1.1 1.6v.4"/>' +
      '<circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/></svg>' +
      '<span>导览</span>';
    styleTools.append(triggerBtn);
  }

  // Build spotlight + card layer inside .ks-reader (so it sits in the dialog's top layer)
  const layer = document.createElement('div');
  layer.className = 'ks-guide-layer';
  layer.hidden = true;
  layer.innerHTML = `
    <div class="ks-guide-spotlight" aria-hidden="true"></div>
    <section class="ks-guide-card" role="dialog" aria-modal="false" aria-labelledby="ks-guide-title">
      <header class="ks-guide-head">
        <img class="ks-guide-avatar" src="assets/kanshan/official-idle-poster.webp" alt="">
        <span class="ks-guide-step-badge"></span>
        <button type="button" class="ks-guide-skip" aria-label="跳过导览">跳过</button>
      </header>
      <h3 class="ks-guide-title" id="ks-guide-title"></h3>
      <p class="ks-guide-body"></p>
      <footer class="ks-guide-foot">
        <div class="ks-guide-dots" role="tablist" aria-label="导览步骤">
          ${STEPS.map((s, i) => `<button type="button" class="ks-guide-dot" data-step="${i}" aria-label="第 ${i + 1} 步：${s.title}"></button>`).join('')}
        </div>
        <div class="ks-guide-actions">
          <button type="button" class="ks-guide-prev">上一步</button>
          <button type="button" class="ks-guide-next">下一步</button>
        </div>
      </footer>
    </section>`;
  reader.append(layer);

  const spotlight = layer.querySelector('.ks-guide-spotlight');
  const card = layer.querySelector('.ks-guide-card');
  const badge = layer.querySelector('.ks-guide-step-badge');
  const titleEl = layer.querySelector('.ks-guide-title');
  const bodyEl = layer.querySelector('.ks-guide-body');
  const prevBtn = layer.querySelector('.ks-guide-prev');
  const nextBtn = layer.querySelector('.ks-guide-next');
  const skipBtn = layer.querySelector('.ks-guide-skip');
  const dots = [...layer.querySelectorAll('.ks-guide-dot')];

  let stepIndex = 0;
  let open = false;
  let layoutFrame = 0;

  function place() {
    if (!open || !reader.open) return;
    const step = STEPS[stepIndex];
    const raw = step.targets();
    const vw = window.innerWidth, vh = window.innerHeight;
    const margin = 10, gap = 12;

    if (!raw) {
      spotlight.style.opacity = '0';
      const cw = card.offsetWidth, ch = card.offsetHeight;
      card.style.left = Math.max(margin, (vw - cw) / 2) + 'px';
      card.style.top = Math.max(margin, (vh - ch) / 2) + 'px';
      return;
    }

    spotlight.style.opacity = '1';
    const pad = step.pad ?? 6;
    const sx = Math.max(4, raw.left - pad);
    const sy = Math.max(4, raw.top - pad);
    const sw = Math.min(vw - 8, raw.right + pad) - sx;
    const sh = Math.min(vh - 8, raw.bottom + pad) - sy;
    spotlight.style.left = sx.toFixed(1) + 'px';
    spotlight.style.top = sy.toFixed(1) + 'px';
    spotlight.style.width = Math.max(0, sw).toFixed(1) + 'px';
    spotlight.style.height = Math.max(0, sh).toFixed(1) + 'px';

    const cw = card.offsetWidth, ch = card.offsetHeight;
    const centerX = sx + sw / 2, centerY = sy + sh / 2;
    const clampX = x => Math.max(margin, Math.min(vw - cw - margin, x));
    const clampY = y => Math.max(margin, Math.min(vh - ch - margin, y));

    // For a large central area (such as .ks-spread), float neatly near the bottom-center of the spread.
    if (sw > vw * .55 && sh > vh * .45) {
      card.style.left = clampX(centerX - cw / 2) + 'px';
      card.style.top = clampY(sy + sh - ch - 18) + 'px';
      return;
    }

    const spaces = [
      { side: 'bottom', room: vh - (sy + sh) - gap - margin, fits: vh - (sy + sh) >= ch + gap + margin },
      { side: 'top', room: sy - gap - margin, fits: sy >= ch + gap + margin },
      { side: 'left', room: sx - gap - margin, fits: sx >= cw + gap + margin },
      { side: 'right', room: vw - (sx + sw) - gap - margin, fits: vw - (sx + sw) >= cw + gap + margin },
    ];
    const chosen = (spaces.filter(s => s.fits).sort((a, b) => b.room - a.room)[0] ||
                    spaces.sort((a, b) => b.room - a.room)[0]).side;

    let left, top;
    if (chosen === 'bottom') {
      left = clampX(centerX - cw / 2);
      top = clampY(sy + sh + gap);
    } else if (chosen === 'top') {
      left = clampX(centerX - cw / 2);
      top = clampY(sy - ch - gap);
    } else if (chosen === 'left') {
      left = clampX(sx - cw - gap);
      top = clampY(centerY - ch / 2);
    } else {
      left = clampX(sx + sw + gap);
      top = clampY(centerY - ch / 2);
    }
    card.style.left = left.toFixed(1) + 'px';
    card.style.top = top.toFixed(1) + 'px';
  }

  function schedulePlace() {
    if (!open || layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      place();
    });
  }

  function renderStep(focusButton = false) {
    const step = STEPS[stepIndex];
    badge.textContent = `看山导览 · ${stepIndex + 1} / ${STEPS.length}`;
    titleEl.textContent = step.title;
    bodyEl.innerHTML = step.body();
    prevBtn.hidden = stepIndex === 0;
    nextBtn.textContent = stepIndex === STEPS.length - 1 ? '开始阅读' : '下一步';
    dots.forEach((dot, i) => {
      if (i === stepIndex) dot.setAttribute('aria-current', 'step');
      else dot.removeAttribute('aria-current');
    });
    place();
    if (focusButton) nextBtn.focus({ preventScroll: true });
  }

  function setTourOpen(nextOpen, { markDone = false, returnFocus = false } = {}) {
    if (markDone) writeState({ homeDismissed: true, readerDone: true });
    if (open === nextOpen) return;
    open = nextOpen;
    layer.hidden = !open;
    reader.toggleAttribute('data-tour-open', open);
    reader.dispatchEvent(new CustomEvent('ks:tour', { detail: { open } }));
    if (open) {
      // Close overlapping popovers before highlighting reader corners.
      const petPanel = reader.querySelector('.ks-pet-panel');
      if (petPanel && !petPanel.hidden) petPanel.querySelector('.ks-pet-close')?.click();
      renderStep(true);
    } else if (returnFocus) {
      (triggerBtn || reader.querySelector('.ks-pet-button'))?.focus({ preventScroll: true });
    }
  }

  function start(startAt = 0) {
    if (!reader.open) return false;
    stepIndex = Math.max(0, Math.min(STEPS.length - 1, Number(startAt) || 0));
    if (open) renderStep(true);
    else setTourOpen(true);
    return true;
  }

  function close({ markDone = true, returnFocus = true } = {}) {
    setTourOpen(false, { markDone, returnFocus });
  }

  triggerBtn?.addEventListener('click', () => {
    if (open) close({ markDone: true, returnFocus: true });
    else start(0);
  });
  prevBtn.addEventListener('click', () => {
    if (stepIndex > 0) { stepIndex--; renderStep(false); }
  });
  nextBtn.addEventListener('click', () => {
    if (stepIndex < STEPS.length - 1) { stepIndex++; renderStep(false); }
    else close({ markDone: true, returnFocus: true });
  });
  skipBtn.addEventListener('click', () => close({ markDone: true, returnFocus: true }));
  dots.forEach((dot, idx) => dot.addEventListener('click', () => {
    stepIndex = idx;
    renderStep(false);
  }));

  card.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close({ markDone: true, returnFocus: true });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      if (stepIndex < STEPS.length - 1) { stepIndex++; renderStep(false); }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      if (stepIndex > 0) { stepIndex--; renderStep(false); }
    }
  });

  // Pressing Esc anywhere while the tour is open closes the tour first, not the book.
  reader.addEventListener('cancel', event => {
    if (open) {
      event.preventDefault();
      close({ markDone: true, returnFocus: true });
    }
  });

  window.addEventListener('resize', schedulePlace);
  new ResizeObserver(schedulePlace).observe(reader);

  function maybeAutoStart() {
    const requested = hasTourParam();
    const state = readState();
    if (requested) clearTourParam();
    if (requested || (!state.readerDone && autoStartAllowed())) {
      // Wait two animation frames so reader pagination and corner widgets settle.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (reader.open && !open) start(0);
      }));
    }
  }

  document.addEventListener('ks:reader', ({ detail }) => {
    if (detail.type === 'open') maybeAutoStart();
    else if (detail.type === 'close') setTourOpen(false, { markDone: false, returnFocus: false });
    else if (open) schedulePlace();
  });

  if (reader.open) maybeAutoStart();

  window.KanshanGuide = {
    start,
    close: () => close({ markDone: true, returnFocus: false }),
    isOpen: () => open,
    reset: () => writeState({ homeDismissed: false, readerDone: false }),
  };
})();
