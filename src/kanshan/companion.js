(() => {
  'use strict';

  const source = document.getElementById('open-reader');
  const reader = document.querySelector('.ks-reader');
  if (!source || !reader) return;

  source.innerHTML = '<span class="ks-pet-sprite" aria-hidden="true"></span><b class="ks-pet-label" aria-hidden="true">陪读</b>';

  const pet = document.createElement('div');
  pet.className = 'ks-pet';
  pet.innerHTML = `
    <button type="button" class="ks-pet-button" aria-label="看山书房" title="看山书房"
      aria-expanded="false" aria-controls="ks-pet-panel"><span class="ks-pet-sprite" aria-hidden="true"></span></button>
    <section class="ks-pet-panel" id="ks-pet-panel" aria-labelledby="ks-pet-heading" hidden>
      <h2 class="ks-pet-heading" id="ks-pet-heading">看山书房</h2>
      <div class="ks-pet-menu">
      <div class="ks-pet-group" role="group" aria-labelledby="ks-pet-talk">
      <p class="ks-pet-caption" id="ks-pet-talk">聊天</p>
      <button type="button" class="ks-pet-chat" aria-controls="ks-agent-chat" hidden>和看山聊聊<span aria-hidden="true">›</span></button>
      </div>
      <div class="ks-pet-group" role="group" aria-labelledby="ks-pet-play">
      <p class="ks-pet-caption" id="ks-pet-play">互动</p>
      <button type="button" class="ks-pet-break" title="看山跑一圈，你也起来活动一下">运动一下</button>
      <button type="button" class="ks-pet-nuzzle">摸摸头</button>
      </div>
      <div class="ks-pet-group" role="group" aria-labelledby="ks-pet-picks">
      <p class="ks-pet-caption" id="ks-pet-picks">收藏与推荐</p>
      <button type="button" class="ks-pet-box" title="看山按你收藏的句子，挑一篇知乎文章装进盲盒" hidden>打开阅读盲盒</button>
      <button type="button" class="ks-pet-gacha" title="看山去扭一颗扭蛋，里面是你收藏过的一句话" hidden>看山扭蛋机</button>
      </div>
      <div class="ks-pet-group" role="group" aria-label="设置">
      <button type="button" class="ks-pet-customize" aria-controls="ks-pet-appearance">设置刘看山<span aria-hidden="true">›</span></button>
      </div>
      </div>
      <div class="ks-pet-appearance" id="ks-pet-appearance" hidden>
        <button type="button" class="ks-pet-close" aria-label="关闭设置" title="关闭设置">×</button>
        <div class="ks-pet-look" aria-hidden="true"><span><img src="assets/kanshan/official-idle-poster.webp" alt=""></span></div>
        <div class="ks-pet-outfits" role="radiogroup" aria-labelledby="ks-pet-outfits-label">
          <p class="ks-pet-outfits-label" id="ks-pet-outfits-label">换装</p>
          <div class="ks-pet-outfit-options"></div>
        </div>
        <div class="ks-pet-sizing" role="group" aria-label="刘看山大小">
          <span>大小</span>
          <button type="button" class="ks-pet-smaller" aria-label="缩小刘看山">−</button>
          <output aria-label="刘看山大小"></output>
          <button type="button" class="ks-pet-larger" aria-label="放大刘看山">+</button>
        </div>
        <button type="button" class="ks-pet-mirror" aria-pressed="false">左右镜像<span class="ks-pet-option-value" aria-hidden="true"></span></button>
        <button type="button" class="ks-pet-back">返回看山书房菜单</button>
      </div>
    </section>
    <div class="ks-pet-bubble" hidden><span role="status"></span>
      <button type="button" class="ks-pet-dismiss" aria-label="收起气泡" title="收起气泡">×</button></div>`;
  reader.querySelector('.ks-footer').append(pet);
  const find = name => pet.querySelector('.ks-pet-' + name);
  const button = find('button'), panel = find('panel'), bubble = find('bubble');
  const appearance = find('appearance'), customize = find('customize'), menu = find('menu'), gacha = find('gacha');
  const outfits = find('outfits'), previewImage = find('look').querySelector('img');
  // One card per outfit: Kanshan wearing it and its name. Picking one dresses him at once.
  find('outfit-options').append(...window.KanshanAppearance.wardrobe.map(({ id, name }) => {
    const card = document.createElement('label');
    card.className = 'ks-pet-outfit';
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'ks-outfit', value: id });
    const art = Object.assign(document.createElement('img'), { alt: '', loading: 'lazy', decoding: 'async' });
    art.src = window.KanshanAppearance.posterOf(id);
    const label = document.createElement('span');
    label.textContent = name;
    card.append(input, art, label);
    return card;
  }));
  let requestedPoster = previewImage.getAttribute('src');
  const smaller = find('smaller'), larger = find('larger'), mirror = find('mirror');
  const status = bubble.querySelector('[role="status"]');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const petAppearance = window.KanshanAppearance;
  let reading = false, contentsOpen = false, agentOpen = false, turnSerial = 0;
  let signature = null, elapsed = 0, startedAt = null, notified = false, blowing = false;
  let clockTimer, blowTimer, poseTimer, blinkTimer, position;
  let roaming, stillBreak = false;
  const dismiss = find('dismiss');
  // Foreground time on one spread. After a few settled seconds Kanshan lowers
  // the book and blows a bubble; at the deadline it pops and he looks back at
  // the page.
  const blowAfter = 5000, deadline = 180000;
  pet.dataset.lively = '';

  function rest() {
    clearTimeout(poseTimer);
    clearTimeout(blinkTimer);
    pet.dataset.pose = reading ? 'read' : 'idle';
    source.dataset.pose = 'idle';
    delete pet.dataset.action;
    delete source.dataset.action;
    if (!document.hidden && !reduceMotion.matches && !reading) {
      blinkTimer = setTimeout(() => play('blink', 160), 14000);
    }
  }
  function play(pose, duration, action = pose) {
    rest();
    if (reduceMotion.matches || document.hidden) return;
    clearTimeout(blinkTimer);
    const target = reading ? pet : source;
    target.dataset.pose = pose;
    target.dataset.action = action;
    if (action === 'turn') target.dataset.turnSerial = String(++turnSerial);
    poseTimer = setTimeout(rest, duration);
  }

  function renderAppearance() {
    const { size: petSize, mirrored, sizes, outfit, poster } = petAppearance;
    for (const option of outfits.querySelectorAll('input')) option.checked = option.value === outfit;
    if (requestedPoster !== poster) {
      requestedPoster = poster;
      if (previewImage.getAttribute('src') !== poster) {
        // Keep showing the previous outfit while the selected poster decodes.
        const next = new Image();
        next.src = poster;
        next.decode().then(() => {
          if (requestedPoster === poster) previewImage.src = poster;
        }).catch(() => {
          if (requestedPoster === poster) requestedPoster = previewImage.getAttribute('src');
        });
      }
    }
    pet.toggleAttribute('data-enlarged', petSize > 100);
    pet.toggleAttribute('data-large', petSize > 150);
    smaller.disabled = petSize === sizes[0];
    larger.disabled = petSize === sizes[sizes.length - 1];
    appearance.querySelector('output').textContent = petSize + '%';
    mirror.setAttribute('aria-pressed', String(mirrored));
    mirror.querySelector('.ks-pet-option-value').textContent = mirrored ? '朝左 ←' : '朝右 →';
    updateGaze();
  }
  function showPanelView(view) {
    delete panel.dataset.pinned;
    menu.hidden = view !== menu;
    appearance.hidden = view !== appearance;
    panel.scrollTop = 0;
    find('heading').textContent = view === appearance ? '设置刘看山' : '看山书房';
    position?.refresh();
    if (view === appearance) {
      // Keep repeated +/- clicks under the pointer as the character changes size.
      const box = panel.getBoundingClientRect();
      const face = button.getBoundingClientRect();
      const gap = 8, inset = 6;
      const above = face.top - gap - inset, below = innerHeight - face.bottom - gap - inset;
      const left = face.left - gap - inset, right = innerWidth - face.right - gap - inset;
      // The whole wardrobe when it fits; otherwise only the outfit list scrolls.
      const list = find('outfit-options'), look = find('look');
      panel.style.maxHeight = 'none';
      const natural = panel.offsetHeight;
      const least = natural - Math.max(0, list.offsetHeight - 96) - Math.max(0, look.offsetHeight - 60);
      panel.style.removeProperty('max-height');
      let height = Math.min(natural, innerHeight - 2 * inset);
      let x = box.left, y;
      if (Math.max(above, below) < height && Math.max(left, right) >= box.width) {
        x = left >= right ? face.left - gap - box.width : face.right + gap;
        y = face.bottom - height;
      } else if (Math.max(above, below) < least) {
        // A large Kanshan on a small screen: the panel may cover him rather than its own controls.
        y = (innerHeight - height) / 2;
      } else {
        height = Math.min(height, Math.max(above, below));
        y = above >= below ? face.top - gap - height : face.bottom + gap;
      }
      panel.style.setProperty('--ks-appearance-x', x + 'px');
      panel.style.setProperty('--ks-appearance-y', y + 'px');
      panel.style.setProperty('--ks-appearance-height', height + 'px');
      panel.dataset.pinned = 'true';
      const worn = list.querySelector(':checked')?.parentElement;
      if (worn) list.scrollTop = Math.max(0, worn.offsetTop - list.offsetTop - list.clientHeight / 2 + worn.offsetHeight / 2);
    }
  }
  customize.addEventListener('click', () => {
    showPanelView(appearance);
    (smaller.disabled ? larger : smaller).focus();
  });
  function backToMenu() {
    showPanelView(menu);
    customize.focus();
  }
  find('back').addEventListener('click', backToMenu);
  find('close').addEventListener('click', () => setPanel(false));
  outfits.addEventListener('change', event => petAppearance.setOutfit(event.target.value));
  for (const [control, direction] of [[smaller, -1], [larger, 1]]) {
    control.addEventListener('click', () => {
      const { sizes, size } = petAppearance;
      petAppearance.setSize(sizes[sizes.indexOf(size) + direction]);
      if (control.disabled) (control === smaller ? larger : smaller).focus();
    });
  }
  const previewFigure = find('look').firstElementChild;
  function stopPreviewHop() {
    for (const animation of previewFigure.getAnimations()) animation.cancel();
  }
  mirror.addEventListener('click', () => {
    petAppearance.flip();
    stopPreviewHop();
    if (reduceMotion.matches) return;
    const distance = petAppearance.mirrored ? -18 : 18;
    previewFigure.animate([
      { transform: 'translate(0, 0)' },
      { transform: 'translate(' + distance + 'px, -7px)', offset: .42 },
      { transform: 'translate(0, 0)' },
    ], { duration: 420, easing: 'ease-in-out' });
  });

  // Charge only active reading time. Opening the menu, the contents or another
  // tab pauses it; only an actual navigation starts the clock from zero.
  function stopClock() {
    clearTimeout(clockTimer);
    clearTimeout(blowTimer);
    if (startedAt !== null) elapsed += performance.now() - startedAt;
    startedAt = null;
  }
  // Both timers are set together, so a long stretch of reading reaches the
  // deadline even when the bubble only started part-way through it.
  function syncClock() {
    stopClock();
    if (!reading || notified || document.hidden || !panel.hidden || contentsOpen || agentOpen ||
        pet.hasAttribute('data-resting') || reader.hasAttribute('data-tour-open')) {
      settleBubble();
      return;
    }
    startedAt = performance.now();
    if (elapsed >= blowAfter) startBlowing();
    else blowTimer = setTimeout(startBlowing, blowAfter - elapsed);
    clockTimer = setTimeout(reachDeadline, Math.max(0, deadline - elapsed));
  }
  function readingTime() {
    return elapsed + (startedAt === null ? 0 : performance.now() - startedAt);
  }
  function startBlowing() {
    if (blowing) return;
    blowing = true;
    // The character paces the bubble so it is nearly full when the time is up.
    pet.dataset.dwellUntil = String(performance.now() + Math.max(0, deadline - readingTime()));
    pet.dataset.dwell = 'blow';
  }
  // A pause interrupts the blowing: the bubble deflates back into the mouth.
  function settleBubble() {
    if (!blowing) return;
    blowing = false;
    delete pet.dataset.dwell;
  }
  function reachDeadline() {
    stopClock();
    notified = true;
    blowing = false;
    pet.dataset.dwell = 'pop';
  }
  // A new page starts the clock from zero.
  function restartClock() {
    stopClock();
    elapsed = 0;
    notified = false;
    blowing = false;
    delete pet.dataset.dwell;
  }
  function setPage(detail) {
    signature = detail.signature;
  }
  // After the bubble bursts at three minutes, Kanshan asks whether the reader is still on this page.
  function askStillReading() {
    if (!reading || !reader.open || document.hidden || !panel.hidden || contentsOpen || agentOpen ||
        pet.hasAttribute('data-resting')) return;
    delete bubble.dataset.break;
    dismiss.textContent = '×';
    dismiss.title = '收起气泡';
    dismiss.setAttribute('aria-label', dismiss.title);
    status.textContent = '还在看这一页吗？';
    bubble.hidden = false;
    position?.refresh();
  }
  pet.addEventListener('ks:dwell', event => { if (event.detail?.type === 'prompt') askStillReading(); });
  // Just back from 知乎登录: Kanshan says hello by name, once per login
  // (zhihu-account.js keeps the name until someone says it).
  let welcomeTimer;
  function welcomeBack() {
    if (!reading || !reader.open || document.hidden || !panel.hidden || !bubble.hidden || contentsOpen || agentOpen ||
        pet.hasAttribute('data-resting')) return;
    const name = window.KanshanAccount?.takeWelcome?.();
    if (!name) return;
    const text = '欢迎回来，' + name + '！';
    delete bubble.dataset.break;
    dismiss.textContent = '×';
    dismiss.title = '收起气泡';
    dismiss.setAttribute('aria-label', dismiss.title);
    status.textContent = text;
    bubble.hidden = false;
    position?.refresh();
    clearTimeout(welcomeTimer);
    welcomeTimer = setTimeout(() => { if (status.textContent === text) hideBubble(); }, 5200);
  }
  document.addEventListener('ks:account', welcomeBack);
  function hideBubble() {
    const returnFocus = bubble.contains(document.activeElement) && reading && reader.open;
    bubble.hidden = true;
    status.textContent = '';
    if (returnFocus) button.focus({preventScroll: true});
  }
  function setResting(active) {
    pet.toggleAttribute('data-resting', active);
    syncClock();
  }
  function endBreak() {
    roaming?.cancel();
    if (!stillBreak) return;
    stillBreak = false;
    hideBubble();
    delete bubble.dataset.break;
    dismiss.textContent = '×';
    dismiss.title = '收起气泡';
    dismiss.setAttribute('aria-label', dismiss.title);
    setResting(false);
  }
  // 运动一下: Kanshan runs a lap of the screen. With reduced motion, or on a
  // crowded screen, he stays put and suggests the reader gets up for a moment.
  find('break').addEventListener('click', () => {
    setPanel(false);
    if (roaming?.start('break')) return;
    stillBreak = true;
    setResting(true);
    bubble.dataset.break = '';
    status.textContent = '起来活动一下';
    dismiss.textContent = '继续阅读';
    dismiss.title = '继续阅读';
    dismiss.setAttribute('aria-label', dismiss.title);
    bubble.hidden = false;
    position?.refresh();
    dismiss.focus({preventScroll: true});
  });
  // The capsule machine asks Kanshan to run over and turn its knob. On success
  // detail.runner steers him there; otherwise the machine turns by itself.
  pet.addEventListener('ks:errand', ({detail}) => {
    if (!reading || document.hidden || contentsOpen || agentOpen) return;
    if (!panel.hidden) setPanel(false, false);
    endBreak();
    hideBubble();
    if (roaming?.start('errand', detail)) detail.runner = roaming.errand;
  });
  document.addEventListener('ks:source-located', ({detail}) => {
    if (!reading || document.hidden || !panel.hidden || contentsOpen || agentOpen) return;
    endBreak();
    roaming?.start('source', detail?.side);
  });
  function setPanel(open, returnFocus = true) {
    panel.hidden = !open;
    if (open) endBreak();
    showPanelView(menu);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      hideBubble();
      play('wave', 700);
      // The capsule machine is offered while it stands in the corner (a narrow
      // window can leave no room for it).
      const machine = reader.querySelector('.ks-gacha');
      gacha.hidden = !(window.KanshanGashapon?.ready && machine?.getClientRects().length);
      panel.querySelector('button:enabled:not([hidden])').focus({preventScroll: true});
    } else {
      if (returnFocus) button.focus({preventScroll: true});
      rest();
    }
    syncClock();
  }

  button.addEventListener('click', () => {
    endBreak();
    if (panel.hidden && window.KanshanReaderAgent?.activatePet()) return;
    setPanel(panel.hidden);
  });
  find('chat').addEventListener('click', () => {
    setPanel(false, false);
    window.KanshanReaderAgent?.openChat();
  });
  pet.addEventListener('ks:pet-menu', () => setPanel(true));
  pet.addEventListener('ks:agent-panel', event => {
    agentOpen = event.detail.open;
    if (agentOpen) { endBreak(); hideBubble(); }
    syncClock();
  });
  reader.addEventListener('ks:tour', event => {
    if (event.detail?.open) { endBreak(); hideBubble(); }
    syncClock();
  });
  find('box').addEventListener('click', () => {
    setPanel(false, false);
    window.KanshanReadingBox?.open();
  });
  // The same as tapping the machine: Kanshan runs over and turns the knob.
  gacha.addEventListener('click', () => {
    setPanel(false, false);
    window.KanshanGashapon?.turn();
  });
  find('nuzzle').addEventListener('click', () => {
    setPanel(false);
    if (reduceMotion.matches) {
      pet.dataset.pose = 'nuzzle';
      poseTimer = setTimeout(rest, 1150);
    } else play('nuzzle', 1150);
  });
  dismiss.addEventListener('click', () => {
    if (stillBreak) { endBreak(); return; }
    hideBubble();
    rest();
  });
  pet.addEventListener('keydown', event => {
    if (panel.hidden || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!menu.hidden) setPanel(false);
      else backToMenu();
    } else if (event.key === 'Home' || event.key === 'End' ||
               (['ArrowDown', 'ArrowUp'].includes(event.key) && !outfits.contains(event.target))) {
      event.preventDefault();
      const options = Array.from(panel.querySelectorAll(':scope > div:not([hidden]) :is(button:enabled:not([hidden]), input:checked)'));
      let next = options.indexOf(document.activeElement) + (event.key === 'ArrowUp' ? -1 : 1);
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = options.length - 1;
      options[Math.max(0, Math.min(next, options.length - 1))].focus();
    }
    // Do not send menu keystrokes to pagination, font sizing or sentence tracking.
    event.stopPropagation();
  });
  reader.addEventListener('cancel', event => {
    if (pet.hasAttribute('data-resting')) {
      event.preventDefault();
      endBreak();
    } else if (!panel.hidden) {
      event.preventDefault();
      if (!menu.hidden) setPanel(false);
      else backToMenu();
    }
  });
  // Safari does not focus a tapped button: focus falls back to the reader around
  // it. That focusin is not leaving the menu; closing on it would hide the item
  // before its click arrives, so only the first (already focused) item worked.
  for (const eventName of ['pointerdown', 'focusin']) {
    reader.addEventListener(eventName, event => {
      if (panel.hidden || pet.contains(event.target)) return;
      if (eventName === 'focusin' && event.target.contains(pet)) return;
      setPanel(false, false);
    });
  }

  document.addEventListener('ks:reader', event => {
    const detail = event.detail;
    switch (detail.type) {
      case 'open':
        restartClock();
        reading = true;
        contentsOpen = false;
        setPage(detail);
        syncClock();
        rest();
        setTimeout(welcomeBack, 900);
        break;
      case 'close':
        reading = false;
        endBreak();
        restartClock();
        hideBubble();
        setPanel(false, false);
        break;
      case 'turn': {
        if (!reading) break;
        endBreak();
        hideBubble();
        // Restarting the clock in the same task as the turn lets the reading
        // bubble deflate as the paw moves in.
        restartClock();
        setPage(detail);
        pet.dataset.direction = detail.direction < 0 ? 'left' : 'right';
        play('read', window.KanshanBook?.turnDuration ?? 980, 'turn');
        syncClock();
        break;
      }
      case 'page':
        if (reading && signature !== detail.signature) { endBreak(); hideBubble(); setPage(detail); syncClock(); }
        break;
      case 'contents':
        contentsOpen = detail.open;
        if (contentsOpen) { endBreak(); hideBubble(); }
        syncClock();
        break;
    }
  });
  reduceMotion.addEventListener('change', () => { stopPreviewHop(); rest(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) endBreak();
    syncClock();
    rest();
  });
  let lastGreeting = -Infinity;
  function greet() {
    if (reading || performance.now() - lastGreeting < 4000) return;
    lastGreeting = performance.now();
    play('wave', 700);
  }
  source.addEventListener('pointerenter', greet);
  source.addEventListener('focus', greet);

  // A single pass across the face is ordinary pointing. Wait for two deliberate reversals.
  for (const handle of [source, button]) {
    let stroke = null, lastRub = -Infinity;
    handle.addEventListener('pointerleave', () => { stroke = null; });
    handle.addEventListener('pointermove', event => {
      if (event.buttons || event.pointerType === 'touch' || reduceMotion.matches || !panel.hidden || !bubble.hidden || pet.hasAttribute('data-resting')) {
        stroke = null;
        return;
      }
      const time = performance.now();
      if (time - lastRub < 2500) return;
      const face = handle.querySelector('.ks-pet-sprite').getBoundingClientRect();
      const physicalX = (event.clientX - face.left) / face.width;
      const x = petAppearance.mirrored ? 1 - physicalX : physicalX;
      const y = (event.clientY - face.top) / face.height;
      if (x < .32 || x > .76 || y < .17 || y > .50) { stroke = null; return; }
      if (!stroke || time - stroke.time > 700) stroke = { edge: x, direction: 0, turns: 0 };
      stroke.time = time;
      const delta = x - stroke.edge;
      if (stroke.direction && Math.sign(delta) === stroke.direction) stroke.edge = x;
      else if (Math.abs(delta) >= .13) {
        if (stroke.direction) stroke.turns++;
        stroke.direction = Math.sign(delta);
        stroke.edge = x;
        if (stroke.turns === 2) {
          lastRub = time;
          stroke = null;
          play('nuzzle', 1150);
        }
      }
    }, { passive: true });
  }

  const updateGaze = window.KanshanCharacter.attach({ source, pet, reduceMotion });
  roaming = window.KanshanReaderRun?.attach({pet, button, onChange: setResting});
  position = window.KanshanPosition.attach({
    source, pet, button, onMove: updateGaze,
    onDragStart(host) {
      if (host === pet) {
        endBreak();
        if (!panel.hidden) setPanel(false, false);
      }
    },
  });
  document.addEventListener('ks:appearance', renderAppearance);
  renderAppearance();
  rest();
})();
