(() => {
  'use strict';

  // 看山扭蛋机: a small 3D capsule machine in the reader's bottom-left corner.
  // Tapping it sends Kanshan over to turn the knob; a capsule rolls out, and
  // tapping the capsule opens it on one of the reader's saved sentences.
  // Three.js draws the machine, GSAP times every move, and the sounds are
  // synthesised with Web Audio. Both libraries load when the reader first opens.
  const reader = document.querySelector('.ks-reader');
  const footer = reader?.querySelector('.ks-footer');
  const collection = window.KanshanCollection;
  if (!footer || !collection) return;

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const libraries = ['assets/vendor/gsap.min.js', 'assets/vendor/three.js'];

  // Sizes, in units of the reader's Kanshan (the pet's sprite size).
  const stageWidth = 3.2, stageHeight = 2.7;         // the two canvases
  const originLeft = .62, originBottom = .2;          // the machine's foot, from the stage's corner
  const yaw = .36;                                    // the machine turns its front toward Kanshan
  const floorDepth = .45;                             // Kanshan's feet stand this far forward
  const maxDome = 14;                                 // capsules the dome can show
  const palette = ['#ff8f8f', '#ffd36e', '#7fd8b0', '#8fc8ff', '#c7a8ff', '#ffa96b'];
  // Kanshan's paw, measured in his 192-unit frame when he faces left: how far
  // the grip sits from his sprite's left edge and above his feet.
  const pawFromLeft = 33.7, feetFromTop = 188.5, spriteUnits = 192;

  const root = document.createElement('div');
  root.className = 'ks-gacha';
  root.dataset.loading = '';   // keeps its footer space while the libraries load
  root.innerHTML = `
    <canvas class="ks-gacha-back" aria-hidden="true"></canvas>
    <canvas class="ks-gacha-front" aria-hidden="true"></canvas>
    <button type="button" class="ks-gacha-machine"></button>
    <button type="button" class="ks-gacha-capsule" aria-label="打开扭蛋，看看里面的句子" hidden></button>
    <p class="ks-gacha-hint" role="status"></p>
    <section class="ks-gacha-slip" role="dialog" aria-labelledby="ks-gacha-slip-text" hidden>
      <div class="ks-gacha-paper">
        <p class="ks-gacha-slip-meta"></p>
        <blockquote class="ks-gacha-slip-text" id="ks-gacha-slip-text"></blockquote>
        <p class="ks-gacha-slip-source"></p>
        <div class="ks-gacha-slip-actions">
          <button type="button" class="ks-gacha-find">在书里找到这句</button>
          <button type="button" class="ks-gacha-keep">收好</button>
        </div>
      </div>
      <span class="ks-gacha-slip-tape" aria-hidden="true"></span>
    </section>`;
  // Before the pet, so Kanshan stands in front of the machine but behind the
  // capsule that rolls out toward the reader.
  footer.prepend(root);
  const $ = selector => root.querySelector(selector);
  const machineButton = $('.ks-gacha-machine'), capsuleButton = $('.ks-gacha-capsule');
  const hint = $('.ks-gacha-hint'), slip = $('.ks-gacha-slip');

  // ---- Login gifts -------------------------------------------------------------
  // Each time a reader signs in with Zhihu, three capsules Kanshan picked from
  // the library wait in the dome, ahead of the reader's own sentences. They are
  // kept for this tab only and go when the reader signs out.
  const giftKey = 'kanshan.gacha.gifts';
  const giftPicks = [
    { sample: 'answer-2106408412678460898', title: '为什么现在文科被贬得近乎“一文不值”？', author: '阿磊',
      text: '吃饱了的人和快饿死的人在文科方面打擂，这本就不是一场公平比试。' },
    { sample: 'answer-2108560765854798172', title: '为什么图像可以被压缩？', author: '叫我Alonzo就好了',
      text: '既然决定图像内容变化的真实自由度远小于像素总数，对原始pixel space执行降维压缩便具备坚实的数学依据。' },
    { sample: 'answer-2102915502440032022', title: '有哪些优秀耐玩的独立游戏？', author: 'Asher',
      text: '端上一杯热茶，听着船舱里机械仪表盘的低鸣，在璀璨的土星光环里悠闲地敲石头、捡飞船残骸、跟路过的矿工聊天，一玩就是一个通宵。' },
  ].map((pick, index) => ({ ...pick, id: 'gift:' + index, gift: true }));
  let giftMemory = null;   // when this tab cannot use sessionStorage
  function giftsLeft() {
    let left = giftMemory;
    try { left = JSON.parse(sessionStorage.getItem(giftKey)); } catch { /* use the in-memory copy */ }
    return Array.isArray(left) ? giftPicks.filter((_, index) => left.includes(index)) : [];
  }
  function setGifts(left) {
    giftMemory = left;
    try {
      if (left) sessionStorage.setItem(giftKey, JSON.stringify(left));
      else sessionStorage.removeItem(giftKey);
    } catch { /* the in-memory copy stands in */ }
  }
  function giftsGiven() {
    try { return sessionStorage.getItem(giftKey) !== null; } catch { return giftMemory !== null; }
  }
  // What the dome holds: this round's saved sentences plus the gifts left.
  function counts() {
    const status = collection.status(), gifts = giftsLeft().length;
    return { ...status, gifts, total: status.total + gifts, remaining: status.remaining + gifts };
  }

  // ---- Sound -----------------------------------------------------------------
  // Everything is synthesised: filtered noise for plastic and paper, short
  // pitch sweeps for knocks and pops, two sine bells for the reveal.
  const sound = (() => {
    let context, master, noiseBuffer;
    function ready() {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      if (!context) {
        context = new Context();
        master = context.createGain();
        master.gain.value = .55;
        master.connect(context.destination);
        noiseBuffer = context.createBuffer(1, context.sampleRate * .8, context.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume();
      return context;
    }
    function envelope(at, attack, peak, length) {
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + attack);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      gain.connect(master);
      return gain;
    }
    function hiss(at, { frequency, q = 1, type = 'bandpass', peak, length, attack = .002 }) {
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      source.connect(filter).connect(envelope(at, attack, peak, length));
      source.start(at, Math.random() * .3, length + .05);
    }
    function tone(at, { from, to = from, length, peak, type = 'sine', attack = .004 }) {
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(from, at);
      if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
      oscillator.connect(envelope(at, attack, peak, length));
      oscillator.start(at);
      oscillator.stop(at + length + .05);
    }
    const play = (fn, delay = 0) => { if (ready()) fn(context.currentTime + delay); };
    return {
      ready,
      // One ratchet click of the knob.
      click: () => play(t => {
        hiss(t, { frequency: 3300, q: 7, peak: .5, length: .035 });
        tone(t, { from: 1900, to: 1400, length: .045, peak: .1, type: 'triangle' });
      }),
      // Capsules knocking about inside the dome.
      rattle: (length = .4, knocks = 8) => play(t => {
        for (let i = 0; i < knocks; i++) {
          hiss(t + Math.random() * length, { frequency: 1500 + Math.random() * 2200, q: 9, peak: .12 + Math.random() * .2, length: .03 });
        }
      }),
      // A capsule dropping onto the floor.
      thunk: () => play(t => {
        tone(t, { from: 200, to: 72, length: .15, peak: .45 });
        hiss(t, { frequency: 1100, q: 2, peak: .25, length: .05 });
      }),
      // A plastic ball rolling: low noise that wobbles and fades.
      roll: (length = .6) => play(t => {
        const source = context.createBufferSource();
        source.buffer = noiseBuffer;
        const filter = context.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 650;
        const gain = context.createGain();
        gain.gain.setValueAtTime(0, t);
        for (let s = 0; s < length; s += .045) {
          gain.gain.linearRampToValueAtTime(.22 * (1 - s / length) * (.6 + .4 * Math.random()), t + s);
        }
        gain.gain.linearRampToValueAtTime(0, t + length);
        source.connect(filter).connect(gain).connect(master);
        source.start(t, 0, length + .05);
      }),
      pop: () => play(t => {
        tone(t, { from: 330, to: 1000, length: .08, peak: .35 });
        hiss(t, { frequency: 4200, q: .8, peak: .3, length: .06 });
      }),
      // A paper slip unrolling.
      paper: () => play(t => {
        for (let i = 0; i < 6; i++) hiss(t + i * .045, { frequency: 5200 + i * 300, q: .9, peak: .09, length: .06 });
      }),
      chime: () => play(t => {
        tone(t, { from: 1318.5, length: .7, peak: .13, attack: .01 });
        tone(t + .09, { from: 1975.5, length: .8, peak: .1, attack: .01 });
      }),
      // An empty machine: a soft, sagging boing.
      boing: () => play(t => {
        tone(t, { from: 300, to: 150, length: .32, peak: .25 });
        tone(t + .05, { from: 460, to: 230, length: .26, peak: .07 });
      }),
      // A new capsule landing in the dome.
      clack: () => play(t => {
        hiss(t, { frequency: 2200, q: 6, peak: .22, length: .04 });
        hiss(t + .08, { frequency: 2700, q: 7, peak: .12, length: .03 });
      }),
      // A satin ribbon drawn through a knot: a rising, airy sweep.
      swish: (length = .45) => play(t => {
        const source = context.createBufferSource();
        source.buffer = noiseBuffer;
        const filter = context.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 1.6;
        filter.frequency.setValueAtTime(900, t);
        filter.frequency.exponentialRampToValueAtTime(4200, t + length);
        source.connect(filter).connect(envelope(t, length * .55, .2, length));
        source.start(t, Math.random() * .2, length + .05);
      }),
      // A lid lifting off its box: a soft cardboard rub.
      creak: () => play(t => {
        hiss(t, { frequency: 520, q: 3, peak: .2, length: .16, attack: .05 });
        tone(t, { from: 150, to: 190, length: .16, peak: .06, type: 'triangle', attack: .04 });
      }),
      // Light pouring out: three bright bells rising.
      sparkle: () => play(t => {
        [1568, 2093, 2637].forEach((from, i) => tone(t + i * .07, { from, length: .55, peak: .07, attack: .006 }));
        hiss(t, { frequency: 7000, q: .7, peak: .06, length: .35 });
      }),
      // A card sliding up past cardboard.
      slide: () => play(t => {
        hiss(t, { frequency: 2600, type: 'highpass', peak: .07, length: .3, attack: .08 });
      }),
    };
  })();

  // ---- State -----------------------------------------------------------------
  let T, gsap, scene, frontScene, camera, backRenderer, frontRenderer;
  let machine, knob, flap, dome, domeCapsules = [], outCapsule = null, slipPaper;
  let unit = 76, ready = false, busy = false, hovering = false;
  let raf = 0, awakeUntil = 0, run = 0, timeline = null, waiting = null;
  let current = null;           // { item, color, runner, timer }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
  let loading = null;
  function load() {
    loading ||= (async () => {
      if (!window.gsap) await loadScript(libraries[0]);
      if (!window.THREE) await loadScript(libraries[1]);
      T = window.THREE;
      gsap = window.gsap;
      build();
    })().catch(() => { root.hidden = true; });
    return loading;
  }

  // ---- The model ---------------------------------------------------------------
  let ramp, ink;
  const toon = (color, extra = {}) => new T.MeshToonMaterial({ color, gradientMap: ramp, ...extra });
  function inked(mesh, thickness = .012) {
    mesh.geometry.computeBoundingSphere();
    const hull = new T.Mesh(mesh.geometry, ink);
    hull.scale.setScalar(1 + thickness / mesh.geometry.boundingSphere.radius);
    mesh.add(hull);
    return mesh;
  }
  function roundedRect(width, height, radius) {
    const shape = new T.Shape(), w = width / 2, h = height / 2, r = Math.min(radius, w, h);
    shape.moveTo(-w + r, -h);
    shape.lineTo(w - r, -h); shape.quadraticCurveTo(w, -h, w, -h + r);
    shape.lineTo(w, h - r); shape.quadraticCurveTo(w, h, w - r, h);
    shape.lineTo(-w + r, h); shape.quadraticCurveTo(-w, h, -w, h - r);
    shape.lineTo(-w, -h + r); shape.quadraticCurveTo(-w, -h, -w + r, -h);
    return shape;
  }
  function roundedBox(width, height, depth, radius) {
    const geometry = new T.ExtrudeGeometry(roundedRect(width - 2 * radius, height - 2 * radius, radius * .6), {
      depth: depth - 2 * radius, bevelEnabled: true, bevelThickness: radius, bevelSize: radius,
      bevelSegments: 4, curveSegments: 6,
    });
    geometry.center();
    return geometry;
  }
  function label(text) {
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 80;
    const g = canvas.getContext('2d');
    g.fillStyle = '#2a64c8';
    g.font = '700 50px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 160, 43);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  function capsule(color, radius) {
    const group = new T.Group();
    const top = new T.Mesh(new T.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), toon(color));
    const bottom = new T.Mesh(new T.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), toon('#fbfaf5'));
    const seam = new T.Mesh(new T.TorusGeometry(radius * 1.004, radius * .07, 6, 32), toon('#e9e3d6'));
    seam.rotation.x = Math.PI / 2;
    const hull = new T.Mesh(new T.SphereGeometry(radius, 20, 12), ink);
    hull.scale.setScalar(1 + .011 / radius);
    group.add(top, bottom, seam, hull);
    group.userData = { top, bottom, seam, hull, radius };
    return group;
  }

  // Resting places in the dome, bottom layer first; a little jitter keeps the
  // pile from looking stacked by a machine.
  const slots = (() => {
    const list = [[0, .79, 0]];
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + .3; list.push([Math.cos(a) * .22, .79, Math.sin(a) * .22]); }
    list.push([0, .955, 0]);
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + .8; list.push([Math.cos(a) * .15, .94, Math.sin(a) * .15]); }
    list.push([-.05, 1.08, .03], [.06, 1.075, -.04]);
    return list.map(([x, y, z], i) => [x + Math.sin(i * 12.9) * .012, y + Math.cos(i * 7.3) * .01, z + Math.sin(i * 3.7) * .012]);
  })();

  function build() {
    ramp = new T.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1);
    ramp.minFilter = ramp.magFilter = T.NearestFilter;
    ramp.needsUpdate = true;
    ink = new T.MeshBasicMaterial({ color: '#22344d', side: T.BackSide });

    const lights = () => {
      const group = new T.Group();
      group.add(new T.HemisphereLight('#ffffff', '#b9c8de', 1.5));
      const sun = new T.DirectionalLight('#ffffff', 1.7);
      sun.position.set(-2, 3, 4);
      group.add(sun);
      return group;
    };
    scene = new T.Scene();
    frontScene = new T.Scene();
    scene.add(lights());
    frontScene.add(lights());
    camera = new T.PerspectiveCamera(20, 1, .1, 60);
    const options = { alpha: true, antialias: true, powerPreference: 'low-power' };
    backRenderer = new T.WebGLRenderer({ canvas: $('.ks-gacha-back'), ...options });
    frontRenderer = new T.WebGLRenderer({ canvas: $('.ks-gacha-front'), ...options });
    for (const renderer of [backRenderer, frontRenderer]) renderer.setClearColor(0x000000, 0);

    machine = new T.Group();
    machine.rotation.y = yaw;
    scene.add(machine);
    const blue = '#3f8cff', deep = '#2a64c8';

    const plinth = inked(new T.Mesh(roundedBox(.94, .08, .74, .03), toon(deep)));
    plinth.position.y = .04;
    const body = inked(new T.Mesh(roundedBox(.86, .56, .66, .08), toon(blue)));
    body.position.y = .36;
    const plate = new T.Mesh(roundedBox(.72, .46, .03, .012), toon('#fff7e8'));
    plate.position.set(0, .35, .335);
    const sign = new T.Mesh(new T.PlaneGeometry(.44, .11), new T.MeshBasicMaterial({ map: label('看山扭蛋'), transparent: true }));
    sign.position.set(0, .51, .352);
    machine.add(plinth, body, plate, sign);

    // The exit: a dark mouth with a clear flap hinged along its top edge.
    const mouth = new T.Mesh(new T.ShapeGeometry(roundedRect(.21, .16, .045)), new T.MeshBasicMaterial({ color: '#1d2c44' }));
    mouth.position.set(-.16, .22, .352);
    flap = new T.Group();
    flap.position.set(-.16, .295, .356);
    const flapPane = new T.Mesh(new T.ShapeGeometry(roundedRect(.19, .14, .04)),
      new T.MeshPhongMaterial({ color: '#cfe8ff', transparent: true, opacity: .55, shininess: 80, side: T.DoubleSide }));
    flapPane.position.y = -.07;
    flap.add(flapPane);
    machine.add(mouth, flap);

    // The knob: a white dial in a blue bezel, with an orange grip across it.
    knob = new T.Group();
    knob.position.set(.17, .32, .352);
    const bezel = new T.Mesh(new T.TorusGeometry(.114, .016, 10, 40), toon(deep));
    const dial = inked(new T.Mesh(new T.CylinderGeometry(.104, .104, .05, 40), toon('#ffffff')), .01);
    dial.rotation.x = Math.PI / 2;
    dial.position.z = .026;
    const grip = inked(new T.Mesh(roundedBox(.2, .052, .05, .02), toon('#ff9f43')), .01);
    grip.position.z = .07;
    knob.add(bezel, dial, grip);
    knob.userData.grip = new T.Vector3(.075, 0, .09);
    machine.add(knob);

    // The dome sits in a collar; a cap and an orange bead on top.
    const collar = inked(new T.Mesh(new T.CylinderGeometry(.41, .43, .06, 48), toon(deep)));
    collar.position.y = .67;
    dome = new T.Group();
    dome.position.y = .70;
    dome.scale.y = 1.08;
    // Clear glass: nearly invisible face-on, inked where it curves away, so the
    // dome keeps the same drawn outline as the rest of the machine.
    const glass = new T.SphereGeometry(.4, 48, 28, 0, Math.PI * 2, 0, Math.PI * .56);
    const glassMaterial = side => new T.ShaderMaterial({
      transparent: true, depthWrite: false, side,
      uniforms: { tint: { value: new T.Color('#dff0ff') }, ink: { value: new T.Color('#22344d') }, inside: { value: side === T.BackSide ? 1 : 0 } },
      vertexShader: `varying vec3 vNormal; varying vec3 vView;
        void main() {
          vec4 position = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-position.xyz);
          gl_Position = projectionMatrix * position;
        }`,
      fragmentShader: `uniform vec3 tint; uniform vec3 ink; uniform float inside; varying vec3 vNormal; varying vec3 vView;
        void main() {
          float edge = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
          float line = smoothstep(.80, .93, edge) * (1.0 - inside);
          float sheen = smoothstep(.35, .8, edge) * .22;
          vec3 color = mix(tint, ink, line);
          float alpha = inside > .5 ? .10 + sheen * .4 : .08 + sheen + line * .9;
          gl_FragColor = vec4(color, alpha);
          #include <colorspace_fragment>
        }`,
    });
    const inner = new T.Mesh(glass, glassMaterial(T.BackSide));
    const outer = new T.Mesh(glass, glassMaterial(T.FrontSide));
    const shine = new T.Mesh(new T.SphereGeometry(.404, 20, 10, Math.PI * 1.08, Math.PI * .3, Math.PI * .14, Math.PI * .2),
      new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .7, depthWrite: false }));
    for (const [mesh, order] of [[inner, 2], [outer, 3], [shine, 4]]) mesh.renderOrder = order;
    dome.add(inner, outer, shine);
    const cap = inked(new T.Mesh(new T.CylinderGeometry(.11, .13, .06, 32), toon(deep)));
    cap.position.y = 1.15;
    const bead = inked(new T.Mesh(new T.SphereGeometry(.055, 20, 12), toon('#ff9f43')));
    bead.position.y = 1.2;
    machine.add(collar, dome, cap, bead);

    // A paper slip that rises out of an opened capsule.
    slipPaper = new T.Mesh(new T.PlaneGeometry(.09, .13), toon('#fffdf6', { side: T.DoubleSide }));
    slipPaper.visible = false;

    ready = true;
    layout();
    syncDome(false);
    delete root.dataset.loading;
    wake(300);
    readyHooks.splice(0).forEach(hook => hook());
  }

  // ---- Layout and drawing ------------------------------------------------------
  function petSize() {
    return reader.querySelector('.ks-pet-button .ks-pet-sprite')?.getBoundingClientRect().width || 76;
  }
  function layout() {
    if (!ready) return;
    unit = Math.min(matchMedia('(max-width: 700px), (max-height: 480px)').matches ? 60 : 114, Math.max(56, petSize()));
    root.style.setProperty('--ks-gacha-u', unit + 'px');
    const width = Math.round(stageWidth * unit), height = Math.round(stageHeight * unit);
    for (const renderer of [backRenderer, frontRenderer]) {
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(width, height, false);
    }
    // One world unit is one Kanshan wide at the machine. Look slightly down.
    camera.aspect = width / height;
    const distance = height / (2 * unit * Math.tan(camera.fov / 2 * Math.PI / 180));
    const target = new T.Vector3(stageWidth / 2 - originLeft, stageHeight / 2 - originBottom, 0);
    const tilt = 10 * Math.PI / 180;
    camera.position.set(target.x, target.y + distance * Math.sin(tilt), distance * Math.cos(tilt));
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    machine.updateMatrixWorld(true);
    // The tap target covers the machine's outline.
    const box = new T.Box3().setFromObject(machine);
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(toStage(new T.Vector3(x, y, z)));
    const left = Math.min(...corners.map(p => p.x)), right = Math.max(...corners.map(p => p.x));
    const top = Math.min(...corners.map(p => p.y)), bottom = Math.max(...corners.map(p => p.y));
    Object.assign(machineButton.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
    root.style.setProperty('--ks-gacha-top', top + 'px');
    root.style.setProperty('--ks-gacha-machine-right', right + 'px');
    layoutHooks.forEach(hook => hook());
    wake(100);
  }
  // A world point in stage pixels (from the stage's top-left), or on screen.
  // On screen follows the stage when the reading box zooms the corner in.
  function toStage(point) {
    const p = point.clone().project(camera);
    return { x: (p.x + 1) / 2 * root.clientWidth, y: (1 - p.y) / 2 * root.clientHeight };
  }
  function toScreen(point) {
    const p = toStage(point), box = root.getBoundingClientRect();
    return { x: box.left + p.x * box.width / (root.clientWidth || 1), y: box.top + p.y * box.height / (root.clientHeight || 1) };
  }
  const machinePoint = (x, y, z) => machine.localToWorld(new T.Vector3(x, y, z));
  function gripOnScreen() {
    knob.updateMatrixWorld(true);
    return toScreen(knob.localToWorld(knob.userData.grip.clone()));
  }
  function render() {
    if (!ready) return;
    backRenderer.render(scene, camera);
    frontRenderer.render(frontScene, camera);
  }
  function frame(now) {
    raf = 0;
    render();
    if (now < awakeUntil || busy || hovering || gsap?.globalTimeline.getChildren(false, true, true).length) {
      raf = requestAnimationFrame(frame);
    }
  }
  function wake(ms = 600) {
    awakeUntil = Math.max(awakeUntil, performance.now() + ms);
    if (!raf && ready) raf = requestAnimationFrame(frame);
  }

  // ---- The corner, shared with the reading box -----------------------------------
  // blind-box-scene.js stands its box beside the machine in this same scene, so
  // both share the camera, the light, the ink and one render loop. Only one of
  // them has Kanshan's attention at a time.
  const layoutHooks = [], readyHooks = [];
  let owner = null;
  window.KanshanCorner = {
    get T() { return T; }, get gsap() { return gsap; }, get ready() { return ready; },
    get scene() { return scene; }, get frontScene() { return frontScene; }, get camera() { return camera; },
    get unit() { return unit; }, get owner() { return owner; },
    root, footer, sound, toon, inked, roundedBox, roundedRect, toStage, toScreen, wake, petSize,
    whenReady(hook) { if (ready) hook(); else readyHooks.push(hook); },
    onLayout(hook) { layoutHooks.push(hook); if (ready) hook(); },
    claim(name) { if (owner && owner !== name) return false; owner = name; return true; },
    release(name) { if (owner === name) owner = null; },
    // Render with more pixels while the corner is drawn larger than its layout size.
    sharpen(zoom = 1) {
      if (!ready) return;
      const width = Math.round(stageWidth * unit), height = Math.round(stageHeight * unit);
      for (const renderer of [backRenderer, frontRenderer]) {
        renderer.setPixelRatio(Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, zoom)));
        renderer.setSize(width, height, false);
      }
      wake(100);
    },
  };

  // ---- The dome ----------------------------------------------------------------
  const colorOf = id => palette[[...String(id)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7) % palette.length];
  function addDomeCapsule(animated) {
    const index = domeCapsules.length;
    const piece = capsule(palette[(index * 5 + 2) % palette.length], .088);
    // Slots are in machine units; the dome group is raised and stretched upward.
    const [x, y, z] = slots[index];
    piece.position.set(x, (y - dome.position.y) / dome.scale.y, z);
    piece.scale.y = 1 / dome.scale.y;
    piece.rotation.set(Math.sin(index * 2.1) * 1.2, index * .9, Math.cos(index * 1.7) * .9);
    dome.add(piece);
    domeCapsules.push(piece);
    if (animated && !reduceMotion.matches) {
      gsap.from(piece.position, { y: .39, duration: .55, ease: 'bounce.out', delay: index * .04 });
      gsap.from(piece.rotation, { z: piece.rotation.z + 2, duration: .55, ease: 'power2.out' });
    }
    return piece;
  }
  function removeDomeCapsule(animated) {
    const piece = domeCapsules.pop();
    if (!piece) return null;
    if (!animated || reduceMotion.matches) { dome.remove(piece); return piece; }
    // It sinks into the collar, as if down the chute inside.
    gsap.to(piece.position, { x: 0, y: -.08, z: 0, duration: .32, ease: 'power2.in' });
    gsap.to(piece.scale, { x: .6, y: .6 / dome.scale.y, z: .6, duration: .32, ease: 'power2.in', onComplete: () => dome.remove(piece) });
    return piece;
  }
  // Match the dome to the capsules still waiting in this round.
  function syncDome(animated) {
    if (!ready) return;
    const want = Math.min(maxDome, counts().remaining);
    let added = false;
    while (domeCapsules.length < want) { addDomeCapsule(animated); added = true; }
    while (domeCapsules.length > want) removeDomeCapsule(false);
    if (animated && added) sound.clack();
    describe();
    wake(900);
  }
  function jiggle(strength = 1) {
    for (const piece of domeCapsules) {
      gsap.to(piece.position, {
        y: `+=${.012 * strength * (1 + Math.random())}`, x: `+=${(Math.random() - .5) * .012 * strength}`,
        duration: .07, yoyo: true, repeat: 1, ease: 'power1.out',
      });
      gsap.to(piece.rotation, { z: `+=${(Math.random() - .5) * .35 * strength}`, duration: .14, ease: 'power1.out' });
    }
  }

  // ---- Words -------------------------------------------------------------------
  function describe() {
    const { total, remaining, gifts } = counts();
    const text = !total ? '看山扭蛋机：还没有收藏的句子'
      : gifts ? `看山扭蛋机：扭一次，打开看山的登录礼物（还有 ${gifts} 个）`
      : remaining ? `看山扭蛋机：扭一次，抽一句收藏的句子（这一轮还剩 ${remaining} 句）`
      : '看山扭蛋机：这一轮抽完了，再扭一次开始新一轮';
    machineButton.setAttribute('aria-label', text);
    machineButton.title = text.replace('看山扭蛋机：', '');
  }
  let hintTimer;
  function say(text, ms = 3200) {
    clearTimeout(hintTimer);
    hint.textContent = text;
    hint.dataset.shown = '';
    hintTimer = setTimeout(() => { delete hint.dataset.shown; }, ms);
  }

  // ---- The sequence ------------------------------------------------------------
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const settled = tween => new Promise(resolve => tween.eventCallback('onComplete', resolve));

  async function turn() {
    if (!ready || busy) return;
    sound.ready();
    const status = counts();
    if (!status.total) {
      sound.boing();
      if (!reduceMotion.matches) {
        gsap.fromTo(machine.scale, { x: 1, y: 1 }, { x: 1.05, y: .93, duration: .12, yoyo: true, repeat: 3, ease: 'sine.inOut' });
        wake(700);
      }
      say('还没有收藏的句子。在书页上选中一句，点「收藏这句」，扭蛋机里就有扭蛋了。', 4200);
      return;
    }
    // Kanshan is busy opening the reading box.
    if (!window.KanshanCorner.claim('gacha')) return;
    busy = true;
    const token = ++run;
    root.dataset.state = 'turning';
    machineButton.setAttribute('aria-disabled', 'true');
    wake();
    try {
      if (!status.remaining) await refill(token);
      const runner = await callKanshan(token);
      if (token !== run) return;
      await crank(runner, token);
      if (token !== run) return;
      const gift = giftsLeft()[0];
      if (gift) setGifts(giftsLeft().slice(1).map(left => giftPicks.indexOf(left)));
      const drawn = gift ? { item: gift, ...counts() } : collection.draw();
      current = { item: drawn.item, status: drawn, color: colorOf(drawn.item.id), runner };
      runner?.stepBack(.6 * petSize());
      // He watches the capsule come out and roll.
      runner?.lookAt(() => toScreen(outCapsule ? outCapsule.position : machinePoint(-.16, .22, .36)));
      await dropCapsule(token);
      if (token !== run) return;
      root.dataset.state = 'ready';
      capsuleButton.hidden = false;
      placeCapsuleButton();
      say('扭蛋出来了，点开看看。', 2600);
      if (document.activeElement === machineButton) capsuleButton.focus({ preventScroll: true });
      // If the reader leaves it for a while, Kanshan goes back to his book.
      current.timer = setTimeout(() => current?.runner?.goHome(), 9000);
    } catch (error) {
      if (token === run) reset();
      throw error;
    }
  }

  // The round is used up: a fresh batch pours into the dome.
  async function refill(token) {
    say('这一轮抽完了，开始新一轮！', 2000);
    const count = Math.min(maxDome, counts().total);
    sound.rattle(.9, 14);
    for (let i = 0; i < count; i++) addDomeCapsule(true);
    describe();
    if (!reduceMotion.matches) await sleep(900);
    return token;
  }

  // Ask Kanshan to come over. Resolves with his errand moves once he is at
  // the knob, or null when he cannot come (the machine then turns by itself).
  function callKanshan(token) {
    if (reduceMotion.matches) return Promise.resolve(null);
    const pet = reader.querySelector('.ks-pet');
    const sprite = pet?.querySelector('.ks-pet-button .ks-pet-sprite');
    if (!pet || !sprite) return Promise.resolve(null);
    const size = sprite.getBoundingClientRect().width, scale = size / spriteUnits;
    knob.updateMatrixWorld(true);
    const knobAt = toScreen(knob.localToWorld(new T.Vector3(0, 0, .05)));
    const floor = toScreen(machinePoint(knob.position.x, 0, floorDepth)).y;
    return new Promise(resolve => {
      const detail = {
        target: { left: knobAt.x - pawFromLeft * scale, top: floor - feetFromTop * scale },
        onArrive: () => { clearTimeout(waiting); resolve(detail.runner); },
        onEnd: () => {
          // He was called away (dragged, a page turn...). Carry on without him.
          clearTimeout(waiting);
          if (current?.runner === detail.runner) current.runner = null;
          detail.runner = null;
          resolve(null);
        },
      };
      pet.dispatchEvent(new CustomEvent('ks:errand', { detail }));
      if (!detail.runner) { resolve(null); return; }
      root.dataset.state = 'calling';
      // However the run goes (a slow device runs in slow motion), the machine
      // waits a while at most, then turns by itself and sends him back.
      waiting = setTimeout(() => { detail.runner?.goHome(); resolve(null); }, 12000);
      if (token !== run) resolve(null);
    });
  }

  // One full turn in six ratchet clicks. With Kanshan, his paw rides the grip.
  async function crank(runner, token) {
    root.dataset.state = 'cranking';
    if (reduceMotion.matches) {
      sound.click();
      knob.rotation.z -= Math.PI * 2;
      sound.rattle(.3, 4);
      await sleep(250);
      return;
    }
    runner?.crank(gripOnScreen);
    if (runner) await sleep(220);
    timeline = gsap.timeline();
    for (let i = 0; i < 6; i++) {
      timeline.to(knob.rotation, { z: `-=${Math.PI / 3}`, duration: .17, ease: 'back.out(2.2)', onStart: () => { sound.click(); jiggle(.8); } }, i * .2);
      timeline.to(machine.position, { x: (i % 2 ? -1 : 1) * .006, duration: .06, yoyo: true, repeat: 1, ease: 'sine.inOut' }, i * .2);
    }
    timeline.call(() => sound.rattle(.35, 6), null, .7);
    await timeline.then();
    timeline = null;
    if (token !== run) return;
    runner?.release();
  }

  // The drawn capsule sinks inside, knocks its way down and pops out the flap,
  // drops, bounces and rolls to a stop in front of the machine.
  async function dropCapsule(token) {
    removeDomeCapsule(true);
    describe();
    // Out here the capsule is drawn a little larger than the ones in the dome,
    // so it reads as something to tap.
    const r = .12;
    outCapsule = capsule(current.color, r);
    frontScene.add(outCapsule);
    machine.updateMatrixWorld(true);
    const inside = machinePoint(-.16, .2, .26), outside = machinePoint(-.16, .19, .46);
    // It stops just past the knob, in front of where Kanshan stood to turn it.
    const rest = new T.Vector3(machinePoint(.17, 0, .4).x + .36, r, floorDepth + .1);
    if (reduceMotion.matches) {
      outCapsule.position.copy(rest);
      sound.thunk();
      await sleep(200);
      return;
    }
    outCapsule.position.copy(inside);
    outCapsule.scale.setScalar(.001);
    const rollDistance = rest.x - outside.x;
    timeline = gsap.timeline();
    timeline
      .call(() => sound.rattle(.25, 4), null, 0)
      .to(flap.rotation, { x: -1.05, duration: .16, ease: 'power2.out' }, .45)
      .set(outCapsule.scale, { x: 1, y: 1, z: 1 }, .45)
      .to(outCapsule.position, { x: outside.x, z: outside.z, duration: .2, ease: 'power1.in' }, .45)
      .to(outCapsule.position, { y: r, duration: .24, ease: 'power2.in' }, .6)
      .call(() => sound.thunk(), null, .84)
      .to(flap.rotation, { x: 0, duration: .5, ease: 'elastic.out(1.1, .35)' }, .7)
      // Two small bounces while it starts to roll.
      .to(outCapsule.position, { y: r + .07, duration: .14, ease: 'power2.out', yoyo: true, repeat: 1 }, .84)
      .call(() => sound.clack(), null, 1.12)
      .to(outCapsule.position, { y: r + .022, duration: .08, ease: 'power2.out', yoyo: true, repeat: 1 }, 1.12)
      .call(() => sound.roll(.75), null, .9)
      .to(outCapsule.position, { x: rest.x, z: rest.z, duration: 1.05, ease: 'power3.out' }, .84)
      .to(outCapsule.rotation, { z: -rollDistance / r, duration: 1.05, ease: 'power3.out' }, .84)
      // It rocks on its seam before it settles.
      .to(outCapsule.rotation, { x: .18, duration: .16, ease: 'sine.inOut', yoyo: true, repeat: 3 }, 1.8);
    await timeline.then();
    timeline = null;
    if (token !== run) return;
    // While it waits, it breathes a little so it reads as tappable.
    gsap.to(outCapsule.rotation, { x: .08, duration: .9, ease: 'sine.inOut', yoyo: true, repeat: -1 });
  }
  function placeCapsuleButton() {
    if (!outCapsule) return;
    const at = toStage(outCapsule.position);
    capsuleButton.style.left = at.x + 'px';
    capsuleButton.style.top = at.y + 'px';
  }

  // Open the capsule: it lifts toward the reader, shakes, pops its lid and
  // lets a paper slip rise out, which becomes the card with the sentence.
  async function open() {
    if (!current || root.dataset.state !== 'ready') return;
    const token = run;
    root.dataset.state = 'opening';
    capsuleButton.hidden = true;
    clearTimeout(current.timer);
    current.runner?.cheer(true);
    current.runner?.lookAt(null);
    sound.ready();
    gsap.killTweensOf(outCapsule.rotation);
    if (reduceMotion.matches) {
      outCapsule.visible = false;
      showSlip();
      return;
    }
    const lift = new T.Vector3(outCapsule.position.x + .35, 1.05, 1.25);
    const { top } = outCapsule.userData;
    timeline = gsap.timeline();
    timeline
      .to(outCapsule.position, { x: lift.x, y: lift.y, z: lift.z, duration: .5, ease: 'power3.out' }, 0)
      .to(outCapsule.scale, { x: 2.3, y: 2.3, z: 2.3, duration: .5, ease: 'power3.out' }, 0)
      .to(outCapsule.rotation, { x: .35, y: -.4, z: 0, duration: .5, ease: 'power2.out' }, 0)
      .call(() => sound.rattle(.18, 3), null, .5)
      .to(outCapsule.rotation, { z: .22, duration: .06, yoyo: true, repeat: 3, ease: 'sine.inOut' }, .5)
      .call(() => sound.rattle(.18, 3), null, .8)
      .to(outCapsule.rotation, { z: -.22, duration: .06, yoyo: true, repeat: 3, ease: 'sine.inOut' }, .8)
      .call(() => { sound.pop(); popLid(top); }, null, 1.12)
      .call(() => {
        sound.paper();
        slipPaper.visible = true;
        slipPaper.position.set(0, .02, 0);
        slipPaper.scale.set(1, .1, 1);
        outCapsule.add(slipPaper);
      }, null, 1.2)
      .to(slipPaper.position, { y: .13, duration: .32, ease: 'back.out(1.8)' }, 1.22)
      .to(slipPaper.scale, { y: 1, duration: .32, ease: 'back.out(1.8)' }, 1.22);
    await timeline.then();
    timeline = null;
    if (token !== run) return;
    showSlip();
  }
  function popLid(top) {
    // The lid flies up and away, spinning, and fades.
    const world = new T.Vector3();
    top.getWorldPosition(world);
    top.material = top.material.clone();
    top.material.transparent = true;
    gsap.to(top.position, { y: .26, x: .08, duration: .5, ease: 'power2.out' });
    gsap.to(top.rotation, { z: -1.4, x: .5, duration: .5, ease: 'power2.out' });
    gsap.to(top.material, { opacity: 0, duration: .3, delay: .25 });
    outCapsule.userData.hull.visible = false;
  }

  function showSlip() {
    const { item, status } = current;
    slip.style.setProperty('--ks-gacha-color', current.color);
    $('.ks-gacha-slip-meta').textContent = item.gift
      ? (status.gifts ? `看山的登录礼物 · 还有 ${status.gifts} 个` : '看山的登录礼物 · 最后一个')
      : status.remaining
      ? `第 ${status.round} 轮 · 这一轮还剩 ${status.remaining} 句`
      : `第 ${status.round} 轮 · 这一轮抽完了，下次开始新一轮`;
    $('.ks-gacha-slip-text').textContent = item.text;
    $('.ks-gacha-slip-source').textContent = '—— ' + (item.title ? `《${item.title}》` : '收藏的句子') + (item.author ? ' · ' + item.author : '');
    const find = $('.ks-gacha-find');
    const here = window.KanshanReaderSaved?.sampleId() === item.sample;
    // A gift from another article offers to open it instead.
    find.textContent = here || !item.gift ? '在书里找到这句' : '去读这篇';
    find.hidden = !here && !item.gift;
    slip.hidden = false;
    root.dataset.state = 'reading';
    // Grow the card out of where the paper is.
    const from = toScreen(outCapsule.position);
    const box = slip.getBoundingClientRect();
    slip.style.transformOrigin = `${from.x - box.left}px ${from.y - box.top}px`;
    sound.chime();
    if (reduceMotion.matches) gsap.fromTo(slip, { opacity: 0 }, { opacity: 1, duration: .2 });
    else {
      gsap.fromTo(slip, { scale: .12, opacity: 0, rotation: -10 }, { scale: 1, opacity: 1, rotation: -1.2, duration: .55, ease: 'back.out(1.5)' });
      // The opened capsule shrinks away as the card takes its place.
      gsap.to(outCapsule.scale, { x: .001, y: .001, z: .001, duration: .45, ease: 'back.in(1.4)' });
    }
    $('.ks-gacha-keep').focus({ preventScroll: true });
  }

  async function keep() {
    if (root.dataset.state !== 'reading') return;
    const token = run;
    root.dataset.state = 'closing';
    current?.runner?.goHome();
    if (!reduceMotion.matches) {
      const capsuleTween = outCapsule && gsap.to(outCapsule.scale, { x: .001, y: .001, z: .001, duration: .35, ease: 'back.in(1.6)' });
      await settled(gsap.to(slip, { scale: .2, opacity: 0, rotation: -8, duration: .35, ease: 'power2.in' }));
      if (capsuleTween) await capsuleTween.then();
    }
    if (token !== run) return;
    const returnFocus = slip.contains(document.activeElement);
    reset();
    if (returnFocus) machineButton.focus({ preventScroll: true });
  }

  // Stop whatever is happening and put the machine back to rest.
  function reset() {
    run++;
    clearTimeout(waiting);
    clearTimeout(current?.timer);
    timeline?.kill();
    timeline = null;
    current?.runner?.goHome();
    current = null;
    if (outCapsule) {
      gsap?.killTweensOf([outCapsule.position, outCapsule.rotation, outCapsule.scale]);
      frontScene.remove(outCapsule);
      outCapsule = null;
    }
    slipPaper && (slipPaper.visible = false);
    if (flap) { gsap.killTweensOf(flap.rotation); flap.rotation.x = 0; }
    if (machine) { machine.position.x = 0; machine.scale.set(1, 1, 1); }
    gsap?.killTweensOf(slip);
    slip.hidden = true;
    slip.style.opacity = '';
    capsuleButton.hidden = true;
    busy = false;
    window.KanshanCorner.release('gacha');
    delete root.dataset.state;
    machineButton.removeAttribute('aria-disabled');
    syncDome(false);
    wake(200);
  }

  // ---- Events ------------------------------------------------------------------
  const report = error => console.error('[gashapon]', error);
  machineButton.addEventListener('click', () => { turn().catch(report); });
  capsuleButton.addEventListener('click', () => { open().catch(report); });
  $('.ks-gacha-keep').addEventListener('click', () => { keep().catch(report); });
  $('.ks-gacha-find').addEventListener('click', () => {
    const item = current?.item;
    keep().catch(report);
    if (!item) return;
    if (!item.gift) window.KanshanReaderSaved?.locate(item);
    else if (window.KanshanReaderSaved?.sampleId() === item.sample) window.KanshanReaderSources?.locate(item.text);
    else location.href = 'index.html?sample=' + encodeURIComponent(item.sample) + '&reader=1';
  });
  // Escape puts the slip away instead of leaving the reader.
  reader.addEventListener('cancel', event => {
    if (root.dataset.state === 'reading') { event.preventDefault(); keep(); }
  });
  slip.addEventListener('keydown', event => event.stopPropagation());
  // The machine turns a little toward the pointer, to show it is solid.
  machineButton.addEventListener('pointermove', event => {
    if (!ready || reduceMotion.matches || event.pointerType === 'touch') return;
    const box = machineButton.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - .5, y = (event.clientY - box.top) / box.height - .5;
    hovering = true;
    gsap.to(machine.rotation, { y: yaw + x * .5, x: y * .12, duration: .5, ease: 'power2.out', overwrite: 'auto' });
    wake(700);
  });
  machineButton.addEventListener('pointerleave', () => {
    if (!ready) return;
    hovering = false;
    gsap.to(machine.rotation, { y: yaw, x: 0, duration: .6, ease: 'power2.out', overwrite: 'auto' });
    wake(800);
  });

  document.addEventListener('ks:collection', ({ detail }) => {
    if (!ready || busy || detail.type === 'draw') return;
    syncDome(detail.type === 'save');
  });
  document.addEventListener('ks:reader', ({ detail }) => {
    if (detail.type === 'open') {
      load().then(() => { layout(); syncDome(false); });
    } else if (detail.type === 'close') {
      if (ready) reset();
    }
  });
  document.addEventListener('ks:account', ({ detail }) => {
    if (detail?.user) { if (!giftsGiven()) setGifts(giftPicks.map((_, index) => index)); }
    else if (detail?.enabled) setGifts(null);
    if (ready && !busy) syncDome(true);
  });
  document.addEventListener('ks:appearance', () => requestAnimationFrame(layout));
  addEventListener('resize', () => {
    if (!ready || !reader.open) return;
    layout();
    placeCapsuleButton();
  });
  reduceMotion.addEventListener('change', () => { if (busy) reset(); });

  window.KanshanGashapon = {
    turn: () => turn(), open: () => open(), keep: () => keep(), reset,
    get state() { return root.dataset.state || (ready ? 'idle' : 'loading'); },
    get ready() { return ready; },
  };
})();
