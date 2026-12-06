// 知乎登录: when the reading service has Zhihu OAuth configured, the avatar in
// the top bar becomes a 知乎登录 entry. Signed in, it shows the reader's own
// avatar and opens 我的知乎书房: their 近期收藏, each opened in our reader when
// we hold the full text, otherwise on Zhihu. Without the service, or without
// OAuth configured, the page stays exactly as it is: nobody has to sign in.
//
// The browser never sees a token: the session is an HttpOnly cookie, and this
// file only asks the service who is signed in.
(() => {
  'use strict';
  if (!/^https?:$/.test(location.protocol)) return;
  const welcomeKey = 'kanshan.account.welcome';
  const state = { enabled: false, user: null, collections: false };
  let button = null, panel = null, items = null, loading = null;

  const announce = (extra = {}) =>
    document.dispatchEvent(new CustomEvent('ks:account', { detail: { ...state, ...extra } }));
  const get = path => fetch(path, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(15000) });
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  function login() {
    if (!state.enabled) return false;
    const back = location.pathname + location.search;
    location.assign('/api/kanshan/oauth/login?return=' + encodeURIComponent(back));
    return true;
  }

  // A small note under the top bar, for what happened on Zhihu's side.
  let toastTimer;
  function toast(text) {
    let note = document.querySelector('.ks-account-toast');
    if (!note) {
      note = element('div', 'ks-account-toast');
      note.setAttribute('role', 'status');
      document.body.append(note);
    }
    note.textContent = text;
    note.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { note.hidden = true; }, 4200);
  }

  function avatar(user, className) {
    if (user.avatar) {
      const image = element('img', className);
      image.src = user.avatar;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.decoding = 'async';
      image.addEventListener('error', () => image.replaceWith(avatar({ name: user.name }, className)), { once: true });
      return image;
    }
    const initial = element('span', className + ' ks-account-initial', [...(user.name || '知')][0]);
    initial.setAttribute('aria-hidden', 'true');
    return initial;
  }

  // The avatar the page already shows stays where it is (sample-library.js
  // finds it by its class), now as a button.
  function mountButton() {
    const old = document.querySelector('.top-actions .viewer, .top-actions .profile-dot:not(.small)');
    if (!old) return;
    const base = old.classList.contains('viewer') ? 'viewer' : 'profile-dot';
    button = element('button', base + ' ks-account');
    button.type = 'button';
    old.replaceWith(button);
    button.addEventListener('click', () => {
      if (!state.user) login();
      else setPanel(panel?.hidden ?? true);
    });
  }

  function renderButton() {
    if (!button) return;
    button.replaceChildren();
    button.dataset.state = state.user ? 'in' : 'out';
    if (state.user) {
      button.append(avatar(state.user, 'ks-account-face'), element('span', 'ks-account-name', state.user.name));
      button.setAttribute('aria-label', '我的知乎书房：' + state.user.name);
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', String(!!panel && !panel.hidden));
    } else {
      button.append(element('span', 'ks-account-login', '知乎登录'));
      button.setAttribute('aria-label', '用知乎账号登录');
      button.removeAttribute('aria-haspopup');
      button.removeAttribute('aria-expanded');
    }
    // The compose box on the home page shows the same face.
    const small = document.querySelector('.compose-prompt .profile-dot.small');
    if (small) {
      if (!small.dataset.original) small.dataset.original = small.getAttribute('src') || '';
      if (state.user?.avatar) { small.src = state.user.avatar; small.referrerPolicy = 'no-referrer'; }
      else small.src = small.dataset.original;
    }
  }

  // ---- 我的知乎书房 --------------------------------------------------------
  function buildPanel() {
    panel = element('section', 'ks-account-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '我的知乎书房');
    panel.hidden = true;
    document.body.append(panel);
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); setPanel(false); }
    });
  }

  function renderPanel() {
    const user = state.user;
    const head = element('header', 'ks-account-head');
    const who = element('div', 'ks-account-who');
    who.append(element('strong', '', user.name));
    if (user.headline) who.append(element('span', '', user.headline));
    const close = element('button', 'ks-account-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '收起我的知乎书房');
    close.addEventListener('click', () => setPanel(false));
    head.append(avatar(user, 'ks-account-big'), who, close);

    const title = element('h2', 'ks-account-title', '近期收藏');
    const list = element('div', 'ks-account-list');
    list.setAttribute('aria-live', 'polite');
    const foot = element('footer', 'ks-account-foot');
    const out = element('button', 'ks-account-logout', '退出登录');
    out.type = 'button';
    out.addEventListener('click', logout);
    foot.append(element('span', '', '看山只读你的公开资料和收藏，退出后立即清除。'), out);
    panel.replaceChildren(head, title, list, foot);
    renderItems(list);
  }

  function note(list, text, retry) {
    const line = element('p', 'ks-account-note', text);
    if (retry) {
      const again = element('button', 'ks-account-retry', '再试一次');
      again.type = 'button';
      again.addEventListener('click', () => { items = null; renderItems(list); });
      line.append(again);
    }
    list.replaceChildren(line);
  }

  async function renderItems(list) {
    if (!state.collections) return note(list, '这个站点还没有接入知乎收藏，暂时只能看到你的头像和名字。');
    if (!items) {
      note(list, '正在读取你的知乎收藏…');
      try {
        items = await (loading ||= loadItems());
      } catch (error) {
        if (!state.user) return;
        return note(list, error.message, true);
      } finally {
        loading = null;
      }
    }
    if (!list.isConnected) return;
    if (!items.length) return note(list, '你还没有收藏过知乎内容。去知乎收藏几篇，看山就能照着它们挑书。');
    list.replaceChildren(...items.map(card));
  }

  async function loadItems() {
    let response, data;
    try {
      response = await get('/api/kanshan/me/collections');
      data = await response.json();
    } catch {
      throw new Error('连接不到陪读服务，请稍后再试。');
    }
    if (response.status === 401) { expired(); throw new Error('知乎登录已失效。'); }
    if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : '暂时没能读出收藏。');
    // Only https links become cards, whatever the service sends.
    return Array.isArray(data?.items) ? data.items.filter(item => item && typeof item.title === 'string'
      && typeof item.url === 'string' && /^https:\/\//.test(item.url)) : [];
  }

  function card(item) {
    const entry = element('article', 'ks-account-card');
    const sample = window.KanshanArticles?.sampleFor?.(item.url) || null;
    const href = sample ? 'index.html?sample=' + encodeURIComponent(sample) + '&reader=1' : item.url;
    const heading = element('a', 'ks-account-card-title', item.title);
    heading.href = href;
    if (!sample) { heading.target = '_blank'; heading.rel = 'noopener noreferrer'; }
    const meta = [item.kind, item.author, item.favlist && '收藏夹「' + item.favlist + '」'].filter(Boolean).join(' · ');
    entry.append(heading);
    if (meta) entry.append(element('p', 'ks-account-meta', meta));
    if (item.excerpt) entry.append(element('p', 'ks-account-excerpt', item.excerpt));
    const actions = element('div', 'ks-account-actions');
    const open = element('a', sample ? 'ks-account-read' : 'ks-account-zhihu', sample ? '在看山书房读' : '去知乎看原文');
    open.href = href;
    if (!sample) { open.target = '_blank'; open.rel = 'noopener noreferrer'; }
    actions.append(open);
    // While a book is open, Kanshan can look for discussions about this post.
    const agent = window.KanshanReaderAgent;
    if (agent?.findDiscussions && document.querySelector('.ks-reader')?.open) {
      const related = element('button', 'ks-account-related', '让看山找相关');
      related.type = 'button';
      related.addEventListener('click', () => {
        if (agent.findDiscussions({ sentence: [item.title, item.excerpt].filter(Boolean).join('。') })) setPanel(false, false);
        else toast('先打开一本书，看山才能在旁边帮你找。');
      });
      actions.append(related);
    }
    entry.append(actions);
    return entry;
  }

  function place() {
    const box = button.getBoundingClientRect();
    const width = Math.min(352, innerWidth - 16);
    panel.style.width = width + 'px';
    panel.style.left = Math.max(8, Math.min(innerWidth - width - 8, box.right - width)) + 'px';
    panel.style.top = Math.round(box.bottom + 8) + 'px';
  }

  function setPanel(open, focus = true) {
    if (!state.user || !button) return;
    if (!panel) buildPanel();
    if (open === !panel.hidden) return;
    if (open) {
      renderPanel();
      panel.hidden = false;
      place();
      panel.querySelector('.ks-account-close').focus({ preventScroll: true });
    } else {
      const inside = panel.contains(document.activeElement);
      panel.hidden = true;
      if (focus || inside) button.focus({ preventScroll: true });
    }
    button.setAttribute('aria-expanded', String(open));
  }
  document.addEventListener('pointerdown', event => {
    if (panel && !panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) setPanel(false, false);
  });
  addEventListener('resize', () => { if (panel && !panel.hidden) place(); });

  // ---- Signing out, or a session that ended on its own ----------------------
  function signedOut() {
    state.user = null;
    items = null;
    if (panel) panel.hidden = true;
    sessionStorage.removeItem(welcomeKey);
    renderButton();
    announce();
  }
  function expired() {
    if (!state.user) return;
    signedOut();
    toast('知乎登录已失效，请重新登录。');
  }
  async function logout() {
    try {
      const response = await fetch('/api/kanshan/oauth/logout', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!response.ok) throw new Error();
    } catch {
      toast('没能退出，请稍后再试。');
      return;
    }
    signedOut();
    toast('已退出知乎登录。');
  }

  // Coming back from Zhihu after a refusal or an error.
  function cameBack() {
    if (location.hash !== '#zhihu-login-failed') return;
    history.replaceState(history.state, '', location.pathname + location.search);
    toast('知乎登录没有完成，可以再试一次。');
  }

  async function start() {
    try {
      const status = await (await get('/api/kanshan/status')).json();
      if (!status?.login) return;
      state.enabled = true;
      const me = await (await get('/api/kanshan/me')).json();
      state.collections = !!me?.collections;
      const user = me?.user;
      if (user && typeof user.name === 'string') {
        state.user = { name: user.name, headline: user.headline || '', avatar: /^https:\/\//.test(user.avatar || '') ? user.avatar : '' };
        if (user.welcome) sessionStorage.setItem(welcomeKey, state.user.name);
      }
    } catch {
      return;
    }
    mountButton();
    renderButton();
    cameBack();
    // Kanshan says the welcome in the reader; the home page has no Kanshan to say it.
    if (!document.querySelector('.ks-reader') && takeWelcome()) toast('欢迎回来，' + state.user.name + '。');
    announce({ welcome: !!sessionStorage.getItem(welcomeKey) });
  }

  // The welcome is said once per login, by whoever gets to it first.
  function takeWelcome() {
    const name = sessionStorage.getItem(welcomeKey);
    if (!name || !state.user) return null;
    sessionStorage.removeItem(welcomeKey);
    return name;
  }

  window.KanshanAccount = {
    get enabled() { return state.enabled; },
    get user() { return state.user ? { ...state.user } : null; },
    get collections() { return state.collections; },
    login, takeWelcome,
  };
  start();
})();
