// 伴读唱机: a small 3D turntable in the top-left corner that plays background
// music while reading. It folds into a mini record and opens into the full deck
// with the sleeve, 陪读导听, controls, volume and the track list. The last track,
// the volume and whether it was open are remembered in this browser.
(() => {
  'use strict';
  const tracks = window.KANSHAN_MUSIC || [];
  if (!tracks.length) return;
  const storageKey = 'kanshan.music.v1';
  const defaultTrack = tracks.findIndex(track => track.id === '09');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const rpm = 33 + 1 / 3, fullSpeed = rpm * 6; // degrees per second

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { /* Defaults below. */ }
  let index = tracks.findIndex(track => track.id === saved.track);
  if (index < 0) index = Math.max(0, defaultTrack);
  let volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : .5;
  let muted = saved.muted === true;
  let open = saved.open === true;
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ track: tracks[index].id, volume, muted, open }));
    } catch { /* Remember for this visit only. */ }
  }

  // Audio stays out of the DOM, so moving the deck into and out of the reader
  // never interrupts it. Nothing is downloaded until the first play.
  const audio = new Audio();
  audio.preload = 'none';
  let loaded = -1, wantPlaying = false, fade = 0;
  const level = () => (muted ? 0 : volume);

  const icons = {
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    pause: '<path d="M7.5 5.5h3v13h-3zM13.5 5.5h3v13h-3z"/>',
    prev: '<path d="M6.5 6v12M18 6.5v11l-8.5-5.5z"/>',
    next: '<path d="M17.5 6v12M6 6.5v11l8.5-5.5z"/>',
    list: '<path d="M5 7h10M5 12h10M5 17h6"/><path d="M17 15.5v-8l3-.8"/><circle cx="15.6" cy="16" r="1.8"/>',
    fold: '<path d="m15 6-6 6 6 6"/>',
    volume: '<path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3z"/><path class="ks-vinyl-wave" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/><path class="ks-vinyl-mute" d="m15.5 9.5 5 5m0-5-5 5"/>',
  };
  const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
  // One turntable, drawn at two sizes: the mini deck and the full one.
  const deck = size => `
    <span class="ks-vinyl-deck ks-vinyl-deck-${size}" aria-hidden="true">
      <span class="ks-vinyl-plinth">
        <span class="ks-vinyl-platter">
          <span class="ks-vinyl-disc"><span class="ks-vinyl-record">
            <span class="ks-vinyl-grooves"></span>
            <img class="ks-vinyl-label" alt="" draggable="false">
            <span class="ks-vinyl-spindle"></span>
          </span></span>
          <span class="ks-vinyl-sheen"></span>
        </span>
        <span class="ks-vinyl-arm"><span class="ks-vinyl-weight"></span><span class="ks-vinyl-arm-rod"></span><span class="ks-vinyl-head"></span></span>
        <span class="ks-vinyl-pivot"></span>
        ${size === 'full' ? '<span class="ks-vinyl-plate"><span class="ks-vinyl-led"></span>看山 · 33⅓</span><span class="ks-vinyl-knob"></span>' : ''}
      </span>
    </span>`;

  const root = document.createElement('section');
  root.className = 'ks-vinyl';
  root.setAttribute('aria-label', '伴读唱机');
  root.innerHTML = `
    <button type="button" class="ks-vinyl-mini" aria-expanded="false" aria-controls="ks-vinyl-panel">
      ${deck('mini')}
      <span class="ks-vinyl-mini-note" aria-hidden="true">♪</span>
    </button>
    <div class="ks-vinyl-panel" id="ks-vinyl-panel" role="group" aria-labelledby="ks-vinyl-heading" hidden>
      <div class="ks-vinyl-top">
        <h2 class="ks-vinyl-heading" id="ks-vinyl-heading">伴读唱机</h2>
        <button type="button" class="ks-vinyl-icon ks-vinyl-fold" aria-label="收起成小唱片" title="收起成小唱片">${icon('fold')}</button>
      </div>
      <div class="ks-vinyl-stage">${deck('full')}</div>
      <div class="ks-vinyl-now">
        <p class="ks-vinyl-scene"></p>
        <h3 class="ks-vinyl-title" aria-live="polite"></h3>
        <p class="ks-vinyl-artist"></p>
      </div>
      <div class="ks-vinyl-progress">
        <span class="ks-vinyl-time ks-vinyl-elapsed">0:00</span>
        <input type="range" class="ks-vinyl-seek" min="0" max="1000" value="0" step="1" aria-label="播放进度" disabled>
        <span class="ks-vinyl-time ks-vinyl-total">--:--</span>
      </div>
      <div class="ks-vinyl-controls">
        <button type="button" class="ks-vinyl-icon ks-vinyl-prev" aria-label="上一首" title="上一首">${icon('prev')}</button>
        <button type="button" class="ks-vinyl-play" aria-label="播放">${icon('play', 'ks-vinyl-show-play')}${icon('pause', 'ks-vinyl-show-pause')}</button>
        <button type="button" class="ks-vinyl-icon ks-vinyl-next" aria-label="下一首" title="下一首">${icon('next')}</button>
        <button type="button" class="ks-vinyl-icon ks-vinyl-pick" aria-expanded="false" aria-controls="ks-vinyl-list" aria-label="选曲" title="选曲">${icon('list')}</button>
      </div>
      <div class="ks-vinyl-volume">
        <button type="button" class="ks-vinyl-icon ks-vinyl-mute-button" aria-pressed="false" aria-label="静音" title="静音">${icon('volume')}</button>
        <input type="range" class="ks-vinyl-level" min="0" max="100" step="1" aria-label="音量">
        <output class="ks-vinyl-level-text"></output>
      </div>
      <section class="ks-vinyl-notes" aria-labelledby="ks-vinyl-notes-heading">
        <h3 id="ks-vinyl-notes-heading">陪读导听</h3>
        <p class="ks-vinyl-summary"></p>
        <button type="button" class="ks-vinyl-more" aria-expanded="false">展开</button>
      </section>
      <div class="ks-vinyl-list" id="ks-vinyl-list" role="group" aria-label="曲目" hidden></div>
      <p class="ks-vinyl-status" role="status"></p>
    </div>`;

  const $ = selector => root.querySelector(selector);
  const mini = $('.ks-vinyl-mini'), panel = $('.ks-vinyl-panel'), play = $('.ks-vinyl-play');
  const seek = $('.ks-vinyl-seek'), levelInput = $('.ks-vinyl-level'), muteButton = $('.ks-vinyl-mute-button');
  const list = $('.ks-vinyl-list'), pick = $('.ks-vinyl-pick'), status = $('.ks-vinyl-status');
  const summary = $('.ks-vinyl-summary'), more = $('.ks-vinyl-more');
  const fullRecord = $('.ks-vinyl-deck-full .ks-vinyl-disc');

  // The track list, grouped by the reading each piece suits.
  const scenes = [...new Set(tracks.map(track => track.scene))];
  list.innerHTML = scenes.map((scene, group) => `
    <p class="ks-vinyl-group" id="ks-vinyl-group-${group}">${scene}</p>
    <ul role="list" aria-labelledby="ks-vinyl-group-${group}">${tracks.map((track, i) => track.scene !== scene ? '' : `
      <li><button type="button" class="ks-vinyl-track" data-index="${i}">
        <img src="${encodeURI(track.cover)}" alt="" loading="lazy" draggable="false">
        <span class="ks-vinyl-track-text"><strong>${track.title}</strong><small>${track.original} · ${track.artist.replace(/（.*?）/g, '')}</small></span>
        <span class="ks-vinyl-eq" aria-hidden="true"><i></i><i></i><i></i></span>
      </button></li>`).join('')}</ul>`).join('');

  const time = seconds => {
    if (!Number.isFinite(seconds)) return '--:--';
    const s = Math.max(0, Math.floor(seconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  function renderTrack() {
    const track = tracks[index];
    for (const label of root.querySelectorAll('.ks-vinyl-label')) label.src = encodeURI(track.cover);
    $('.ks-vinyl-scene').textContent = track.scene;
    $('.ks-vinyl-title').textContent = track.title;
    $('.ks-vinyl-artist').textContent = track.original + ' · ' + track.artist;
    summary.textContent = track.summary;
    for (const button of list.querySelectorAll('.ks-vinyl-track')) {
      const current = Number(button.dataset.index) === index;
      if (current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    if (loaded !== index) {
      seek.value = 0;
      seek.disabled = true;
      $('.ks-vinyl-elapsed').textContent = '0:00';
      $('.ks-vinyl-total').textContent = '--:--';
      root.style.setProperty('--ks-vinyl-reach', 0);
    }
    renderPlaying();
    if ('mediaSession' in navigator && window.MediaMetadata) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist, album: '看山书房 · ' + track.scene,
        artwork: [{ src: new URL(encodeURI(track.cover), location.href).href }],
      });
    }
  }
  function renderPlaying() {
    const playing = wantPlaying;
    root.dataset.playing = String(playing);
    play.setAttribute('aria-label', playing ? '暂停' : '播放');
    play.title = playing ? '暂停' : '播放';
    mini.setAttribute('aria-label', `伴读唱机：${tracks[index].title}${playing ? '，播放中' : ''}`);
    mini.title = mini.getAttribute('aria-label');
    spin();
  }
  function renderVolume() {
    levelInput.value = Math.round(volume * 100);
    levelInput.style.setProperty('--ks-vinyl-fill', Math.round(volume * 100) + '%');
    $('.ks-vinyl-level-text').textContent = muted ? '静音' : Math.round(volume * 100) + '%';
    muteButton.setAttribute('aria-pressed', String(muted));
    muteButton.setAttribute('aria-label', muted ? '取消静音' : '静音');
    muteButton.title = muteButton.getAttribute('aria-label');
    root.dataset.muted = String(muted || volume === 0);
    if (!fade) audio.volume = level();
  }

  // The record spins up to 33⅓ rpm and coasts to a stop, like a real platter.
  let angle = 0, speed = 0, last = 0, frame = 0;
  function spin() {
    if (reduceMotion.matches) {
      speed = 0;
      cancelAnimationFrame(frame);
      frame = 0;
      return;
    }
    if (!frame && (wantPlaying || speed > 0)) {
      last = performance.now();
      frame = requestAnimationFrame(step);
    }
  }
  function step(now) {
    const dt = Math.min(.1, (now - last) / 1000);
    last = now;
    const target = wantPlaying && !root.dataset.cue ? fullSpeed : 0;
    speed += (target - speed) * Math.min(1, dt * (target ? 1.6 : 2.4));
    if (!target && speed < 1) speed = 0;
    angle = (angle + speed * dt) % 360;
    root.style.setProperty('--ks-vinyl-spin', angle.toFixed(2) + 'deg');
    frame = speed || target ? requestAnimationFrame(step) : 0;
  }

  // Volume glides in and out instead of starting or stopping abruptly.
  function glide(to, ms, done) {
    cancelAnimationFrame(fade);
    const from = audio.volume, start = performance.now();
    const tick = now => {
      const t = Math.min(1, (now - start) / ms);
      audio.volume = Math.min(1, Math.max(0, from + (to - from) * t));
      if (t < 1) fade = requestAnimationFrame(tick);
      else { fade = 0; done?.(); }
    };
    fade = requestAnimationFrame(tick);
  }
  function load() {
    if (loaded === index) return;
    loaded = index;
    audio.src = encodeURI(tracks[index].audio);
  }
  async function start() {
    load();
    wantPlaying = true;
    status.textContent = '';
    renderPlaying();
    audio.volume = 0;
    try {
      await audio.play();
      if (wantPlaying) glide(level(), 700);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      wantPlaying = false;
      renderPlaying();
      status.textContent = '这首曲子暂时放不了，换一首试试。';
    }
  }
  function stop() {
    wantPlaying = false;
    renderPlaying();
    glide(0, 260, () => { if (!wantPlaying) audio.pause(); });
  }
  function toggle() { (wantPlaying ? stop : start)(); }

  // Changing records: the arm lifts, the old record slides off, the new one
  // drops onto the platter and the arm sets down again.
  let swapping = Promise.resolve();
  function choose(next, { autoplay = wantPlaying } = {}) {
    next = (next + tracks.length) % tracks.length;
    if (next === index) { if (autoplay && !wantPlaying) start(); return; }
    swapping = swapping.then(async () => {
      const animate = !reduceMotion.matches && fullRecord.getClientRects().length;
      if (wantPlaying) glide(0, 220);
      root.dataset.cue = 'lift';
      if (animate) {
        await new Promise(resolve => setTimeout(resolve, 260));
        await fullRecord.animate([
          { transform: 'none', opacity: 1 },
          { transform: 'translate(-48%, -12%) rotate(-24deg)', opacity: 0 },
        ], { duration: 320, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }).finished.catch(() => {});
      }
      index = next;
      audio.pause();
      loaded = -1;
      save();
      renderTrack();
      if (animate) {
        await fullRecord.animate([
          { transform: 'translate(52%, -16%) rotate(30deg) scale(.96)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ], { duration: 420, easing: 'cubic-bezier(.2,.8,.25,1.15)' }).finished.catch(() => {});
        fullRecord.getAnimations().forEach(animation => animation.cancel());
      }
      delete root.dataset.cue;
      if (autoplay) await start();
      else renderPlaying();
    });
  }

  function setOpen(next, { focus = true } = {}) {
    open = next;
    root.dataset.open = String(open);
    mini.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    save();
    if (open) {
      place();
      if (!reduceMotion.matches) panel.animate([
        { opacity: 0, transform: 'translateY(-6px) scale(.94)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 240, easing: 'cubic-bezier(.2,.8,.25,1)' });
      if (focus) play.focus({ preventScroll: true });
    } else {
      setList(false);
      if (focus) mini.focus({ preventScroll: true });
    }
  }
  function setList(show) {
    list.hidden = !show;
    pick.setAttribute('aria-expanded', String(show));
    root.dataset.list = String(show);
    if (show) list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }

  mini.addEventListener('click', () => setOpen(!open));
  $('.ks-vinyl-fold').addEventListener('click', () => setOpen(false));
  play.addEventListener('click', toggle);
  $('.ks-vinyl-prev').addEventListener('click', () => {
    if (audio.currentTime > 4 && loaded === index) { audio.currentTime = 0; return; }
    choose(index - 1);
  });
  $('.ks-vinyl-next').addEventListener('click', () => choose(index + 1));
  pick.addEventListener('click', () => setList(list.hidden));
  list.addEventListener('click', event => {
    const button = event.target.closest('.ks-vinyl-track');
    if (button) choose(Number(button.dataset.index), { autoplay: true });
  });
  more.addEventListener('click', () => {
    const expanded = more.getAttribute('aria-expanded') !== 'true';
    more.setAttribute('aria-expanded', String(expanded));
    more.textContent = expanded ? '收起' : '展开';
    summary.classList.toggle('ks-vinyl-summary-open', expanded);
  });
  levelInput.addEventListener('input', () => {
    volume = Number(levelInput.value) / 100;
    if (volume > 0) muted = false;
    cancelAnimationFrame(fade); fade = 0;
    renderVolume();
    save();
  });
  muteButton.addEventListener('click', () => {
    muted = !muted;
    cancelAnimationFrame(fade); fade = 0;
    renderVolume();
    save();
  });
  seek.addEventListener('input', () => {
    if (Number.isFinite(audio.duration)) audio.currentTime = Number(seek.value) / 1000 * audio.duration;
  });
  audio.addEventListener('loadedmetadata', () => {
    seek.disabled = false;
    $('.ks-vinyl-total').textContent = time(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    if (!Number.isFinite(audio.duration)) return;
    const reach = audio.currentTime / audio.duration;
    if (document.activeElement !== seek) seek.value = Math.round(reach * 1000);
    seek.style.setProperty('--ks-vinyl-fill', (reach * 100).toFixed(1) + '%');
    $('.ks-vinyl-elapsed').textContent = time(audio.currentTime);
    // The needle creeps inward across the record as the piece plays.
    root.style.setProperty('--ks-vinyl-reach', reach.toFixed(3));
  });
  audio.addEventListener('ended', () => choose(index + 1, { autoplay: true }));
  audio.addEventListener('pause', () => { if (wantPlaying && !root.dataset.cue && !fade) { wantPlaying = false; renderPlaying(); } });
  audio.addEventListener('error', () => {
    if (loaded !== index || !audio.getAttribute('src')) return;
    wantPlaying = false;
    renderPlaying();
    status.textContent = '这首曲子没能加载，换一首试试。';
  });
  if ('mediaSession' in navigator) {
    const handlers = { play: start, pause: stop, previoustrack: () => choose(index - 1), nexttrack: () => choose(index + 1) };
    for (const [name, handler] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* Unsupported action. */ }
    }
  }
  reduceMotion.addEventListener('change', spin);

  // Escape folds the deck without closing the reader around it.
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (open && !root.contains(event.target)) setOpen(false, { focus: false });
  }, true);

  // The deck sits under the page's top bar, and moves into the reader (a modal
  // dialog) while it is open, just under its style bar.
  const reader = () => document.querySelector('.ks-reader');
  function place() {
    const host = reader()?.open ? reader() : document.body;
    if (root.parentElement !== host) host.append(root);
    const bar = host === document.body ? document.querySelector('.topbar') : host.querySelector('.ks-tools');
    const top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    root.style.setProperty('--ks-vinyl-top', Math.round(top) + 'px');
    root.dataset.place = host === document.body ? 'page' : 'reader';
  }
  document.addEventListener('ks:reader', () => requestAnimationFrame(place));
  addEventListener('resize', () => requestAnimationFrame(place));

  function mount() {
    reader()?.addEventListener('cancel', event => {
      if (open) { event.preventDefault(); setOpen(false); }
    });
    place();
    renderVolume();
    renderTrack();
    setOpen(open, { focus: false });
    window.KanshanVinyl = {
      play: start, pause: stop, next: () => choose(index + 1), previous: () => choose(index - 1),
      choose: i => choose(i, { autoplay: true }), get state() {
        return { track: tracks[index].id, playing: wantPlaying, volume, muted, open, loaded: loaded >= 0 ? tracks[loaded].id : null };
      },
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
