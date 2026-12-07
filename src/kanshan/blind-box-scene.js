(() => {
  'use strict';

  // 阅读盲盒 in Kanshan's corner: a small gift box on a round stand beside the
  // capsule machine, drawn in the machine's own scene (gashapon.js shares it).
  // Opening it sends Kanshan over. The page dims and the corner's camera pushes
  // in; he tugs the bow loose, cracks the lid, and the lid springs open on a
  // card that rises, turns to face the reader and becomes the title card, which
  // grows into the article.
  //
  // KanshanBoxStand.play() runs the whole moment; blind-box.js decides what is
  // in the box and where it opens.
  const reader = document.querySelector('.ks-reader');
  const footer = reader?.querySelector('.ks-footer');
  if (!reader || !footer) return;
  const corner = window.KanshanCorner;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // The machine takes its phone size on narrow pages and phones on their side; the box follows it.
  const narrow = matchMedia('(max-width: 700px), (max-height: 480px)');

  // Box geometry in corner units (one unit is one Kanshan wide at the machine).
  const W = .42, H = .28, D = .42, LID = .075, LIP = .016, BASE = .045, BASE_R = .3;
  const RIB = .055, RIB_T = .008, TOP = H + LID;
  const [crossX, crossZ] = [-.08, .08];      // where the bands cross and the bow sits
  const yaw = -.45, depth = -.25;            // three-quarter view, set back beside the machine
  const lidPeek = .25, lidOpen = 2.05;       // radians
  // Kanshan in his 192-unit frame, facing left: the shoulder of the arm by his
  // nose from the sprite's left edge and his feet from its top. He stands
  // `standOff` units from the ribbon's end, so the end, his tug and (after half
  // a step back) the lid's edge all stay within his arm's reach.
  const shoulderFromLeft = 56.5, feetFromTop = 188.5, spriteUnits = 192, standOff = 16;
  const color = { blue: '#3f8cff', deep: '#2a64c8', cream: '#fff7ea', ribbon: '#ff9f43', gold: '#ffd36e' };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // ---- Page pieces: the tap target, the spotlight and the title card -------------
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ks-bb-stand';
  button.hidden = true;
  // Before the corner in the footer, so the dimming passes under Kanshan and his toys.
  const spot = document.createElement('div');
  spot.className = 'ks-bb-spot';
  spot.setAttribute('aria-hidden', 'true');
  footer.prepend(spot);

  // ---- The model -----------------------------------------------------------------
  let T, gsap, built = false, scale = 1;
  let stand, box, lid, plate, ribbonGroup, ribbonMaterial, loops = [], knot, glow, rays, card3d;
  let solids = [];                           // what the tap target covers: stand, box, lid and bow
  const tail = { near: null, hang: null, material: null, end: null, rest: null };
  const sparkles = [];

  function canvasTexture(width, height, paint) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }
  // A round "?" seal, the mark of a blind box.
  const sealTexture = () => canvasTexture(128, 128, (g, w) => {
    g.fillStyle = color.gold; g.beginPath(); g.arc(w / 2, w / 2, 62, 0, Math.PI * 2); g.fill();
    g.fillStyle = color.deep; g.beginPath(); g.arc(w / 2, w / 2, 55, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff7ea';
    g.font = '900 84px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', w / 2, w / 2 + 5);
  });
  const glowTexture = () => canvasTexture(128, 128, (g, w) => {
    const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    r.addColorStop(0, '#fffbe8ff'); r.addColorStop(.35, '#ffe9a6aa'); r.addColorStop(1, '#ffd36e00');
    g.fillStyle = r; g.fillRect(0, 0, w, w);
  });
  const rayTexture = () => canvasTexture(16, 128, (g, w, h) => {
    const r = g.createLinearGradient(0, h, 0, 0);
    r.addColorStop(0, '#fff6d0ff'); r.addColorStop(.5, '#ffe7a080'); r.addColorStop(1, '#ffd36e00');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
  const starTexture = () => canvasTexture(64, 64, g => {
    g.translate(32, 32);
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 30);
    r.addColorStop(0, '#ffffff'); r.addColorStop(.3, '#fff2bf'); r.addColorStop(1, '#ffd36e00');
    g.fillStyle = r;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, d = i % 2 ? 6 : 30;
      g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    g.closePath(); g.fill();
  });
  // The card inside: paper with Zhihu's blue band and a few drawn lines.
  const cardTexture = () => canvasTexture(256, 180, (g, w, h) => {
    g.fillStyle = '#fffdf6'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1772f6'; g.fillRect(0, 0, w, 26);
    g.strokeStyle = '#b9ad95'; g.lineWidth = 7; g.lineCap = 'round';
    for (const [y, end] of [[66, 210], [100, 180], [134, 196]]) { g.beginPath(); g.moveTo(30, y); g.lineTo(end, y); g.stroke(); }
    g.strokeStyle = '#d8ccb2'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
  });

  // A thin strip from a to b in box coordinates; `across` is its width direction.
  const unitBox = () => new T.BoxGeometry(1, 1, 1);
  function strip(mesh, a, b, width, thick, across) {
    const along = b.clone().sub(a), length = Math.max(1e-4, along.length());
    const y = along.divideScalar(length);
    const x = across.clone().sub(y.clone().multiplyScalar(across.dot(y))).normalize();
    const z = new T.Vector3().crossVectors(x, y);
    mesh.matrix.makeBasis(x.multiplyScalar(width), y.multiplyScalar(length), z.multiplyScalar(thick));
    mesh.matrix.setPosition(a.clone().add(b).multiplyScalar(.5));
    mesh.matrixWorldNeedsUpdate = true;
  }

  function build() {
    ({ T, gsap } = corner);
    const { toon, inked, roundedBox } = corner;
    stand = new T.Group();
    corner.scene.add(stand);

    // A round stand with a gold rim, like a figure on display.
    const base = inked(new T.Mesh(new T.CylinderGeometry(BASE_R, BASE_R + .014, BASE, 44), toon(color.deep)));
    base.position.y = BASE / 2;
    const rim = new T.Mesh(new T.TorusGeometry(BASE_R - .006, .007, 6, 56), toon(color.gold));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = BASE + .002;
    stand.add(base, rim);
    solids = [base];

    box = new T.Group();
    box.position.y = BASE;
    box.rotation.y = yaw;
    stand.add(box);
    const body = inked(new T.Mesh(roundedBox(W, H, D, .03), toon(color.cream)));
    body.position.y = H / 2;
    box.add(body);
    solids.push(body);
    const seal = new T.MeshBasicMaterial({ map: sealTexture(), transparent: true });
    const front = new T.Mesh(new T.PlaneGeometry(.13, .13), seal);
    front.position.set(.075, H * .46, D / 2 + .002);
    const side = new T.Mesh(new T.PlaneGeometry(.13, .13), seal);
    side.rotation.y = Math.PI / 2;
    side.position.set(W / 2 + .002, H * .46, -.07);
    box.add(front, side);
    // Light inside, seen only once the lid lifts.
    plate = new T.Mesh(new T.PlaneGeometry(W - .04, D - .04), new T.MeshBasicMaterial({ color: '#fff0bd' }));
    plate.rotation.x = -Math.PI / 2;
    plate.position.y = H - .012;
    box.add(plate);

    // The lid turns about its far left edge, so the near edge lifts toward Kanshan's paw.
    lid = new T.Group();
    lid.position.set(-W / 2 - LIP, H, 0);
    const lidMesh = inked(new T.Mesh(roundedBox(W + 2 * LIP, LID, D + 2 * LIP, .022), toon(color.blue)));
    lidMesh.position.set(W / 2 + LIP, LID / 2, 0);
    lid.add(lidMesh);
    solids.push(lidMesh);
    box.add(lid);

    // The ribbon: two bands around lid and box, crossing off-centre under a bow.
    ribbonMaterial = toon(color.ribbon, { transparent: true });
    ribbonGroup = new T.Group();
    box.add(ribbonGroup);
    const band = (w, h, d, x, y, z) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), ribbonMaterial);
      mesh.position.set(x, y, z);
      ribbonGroup.add(mesh);
    };
    const over = TOP + RIB_T / 2, wide = W + 2 * LIP + .006, deep = D + 2 * LIP + .006;
    band(wide, RIB_T, RIB, 0, over, crossZ);
    band(RIB, RIB_T, deep, crossX, over, 0);
    for (const side of [-1, 1]) {
      // Down the lid's skirt, then down the box, on each of the four faces.
      band(RIB_T, LID, RIB, side * (W / 2 + LIP + RIB_T / 2), H + LID / 2, crossZ);
      band(RIB_T, H, RIB, side * (W / 2 + RIB_T / 2), H / 2, crossZ);
      band(RIB, LID, RIB_T, crossX, H + LID / 2, side * (D / 2 + LIP + RIB_T / 2));
      band(RIB, H, RIB_T, crossX, H / 2, side * (D / 2 + RIB_T / 2));
    }
    const bow = new T.Group();
    bow.position.set(crossX, TOP + RIB_T, crossZ);
    ribbonGroup.add(bow);
    solids.push(bow);
    for (const side of [-1, 1]) {
      const loop = new T.Mesh(new T.TorusGeometry(.048, .013, 8, 30), ribbonMaterial);
      loop.scale.set(1, .62, .9);
      loop.position.set(side * .045, .03, 0);
      loop.rotation.z = side * .5;
      bow.add(loop);
      loops.push(loop);
    }
    knot = new T.Mesh(new T.SphereGeometry(.024, 16, 10), ribbonMaterial);
    knot.scale.set(1.15, .85, 1);
    knot.position.y = .014;
    bow.add(knot);
    const spare = new T.Mesh(new T.BoxGeometry(.034, .005, .12), ribbonMaterial);
    spare.position.set(-.035, .004, .065);
    spare.rotation.set(.12, .55, 0);
    bow.add(spare);
    // The loose end on Kanshan's side: along the top to the edge, then hanging.
    tail.material = toon(color.ribbon, { transparent: true });
    for (const part of ['near', 'hang']) {
      tail[part] = new T.Mesh(unitBox(), tail.material);
      tail[part].matrixAutoUpdate = false;
      box.add(tail[part]);
    }
    tail.rest = new T.Vector3(W / 2 + LIP + .022, .2, crossZ + .03);
    tail.end = tail.rest.clone();
    drawTail();

    // Light pouring out once the lid opens: a glow, rays and sparkles.
    glow = new T.Sprite(new T.SpriteMaterial({ map: glowTexture(), blending: T.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 0 }));
    glow.position.set(0, H + .05, 0);
    glow.scale.setScalar(.5);
    box.add(glow);
    rays = new T.Group();
    rays.position.set(0, H, 0);
    rays.rotation.y = -yaw;                   // face the camera
    rays.scale.setScalar(.001);
    const rayMaterial = new T.MeshBasicMaterial({ map: rayTexture(), blending: T.AdditiveBlending,
      transparent: true, depthWrite: false, side: T.DoubleSide, opacity: 0 });
    for (let i = 0; i < 7; i++) {
      const shape = new T.Shape();
      shape.moveTo(-.008, 0); shape.lineTo(.008, 0); shape.lineTo(.05, .62); shape.lineTo(-.05, .62); shape.closePath();
      const geometry = new T.ShapeGeometry(shape);
      // Map the gradient bottom to top.
      const uv = geometry.attributes.uv, position = geometry.attributes.position;
      for (let v = 0; v < uv.count; v++) uv.setXY(v, .5, position.getY(v) / .62);
      const ray = new T.Mesh(geometry, rayMaterial);
      ray.rotation.z = (i - 3) * .27 + Math.sin(i * 2.3) * .05;
      ray.scale.y = .75 + .35 * Math.abs(Math.sin(i * 1.7));
      rays.add(ray);
    }
    box.add(rays);
    const star = new T.SpriteMaterial({ map: starTexture(), blending: T.AdditiveBlending, depthWrite: false, transparent: true });
    for (let i = 0; i < 14; i++) {
      const sprite = new T.Sprite(star.clone());
      sprite.visible = false;
      box.add(sprite);
      sparkles.push(sprite);
    }

    card3d = new T.Mesh(new T.PlaneGeometry(.2, .14), new T.MeshBasicMaterial({ map: cardTexture(), side: T.DoubleSide }));
    card3d.visible = false;
    box.add(card3d);

    built = true;
    corner.root.append(button);
    corner.onLayout(layout);
    describe(false);
  }

  // The tail from the knot to the edge of the lid, then down to its end.
  function drawTail() {
    const y = TOP + RIB_T + .004, z = crossZ + .024;
    const edge = new T.Vector3(W / 2 + LIP + .006, y - .002, z);
    strip(tail.near, new T.Vector3(crossX + .02, y, z), edge, .036, .006, new T.Vector3(0, 0, 1));
    strip(tail.hang, edge, tail.end, .036, .006, new T.Vector3(0, 0, 1));
  }

  // ---- Layout --------------------------------------------------------------------
  // The box stands to the right of the machine, set back, scaled with Kanshan
  // when he is drawn larger than the corner, so his paw always fits the bow.
  function layout() {
    if (!built) return;
    // Wherever the machine stands (a large docked Kanshan can push it off a phone's footer).
    let shown = !corner.root.hidden && corner.root.getClientRects().length > 0, room = 0, rect = null;
    if (shown) {
      scale = Math.min(2, Math.max(.8, corner.petSize() / corner.unit));
      stand.scale.setScalar(scale);
      // The machine's right side, where the stand sits back from the front.
      const machineRight = .33 + .23 * (depth + .46) / .62;
      stand.position.set(machineRight + .02 + (BASE_R + .014) * scale, 0, depth);
      stand.updateMatrixWorld(true);
      // Only the solid parts: the hidden glow, rays, stars and card would stretch it.
      const bounds = new T.Box3();
      for (const part of solids) bounds.union(new T.Box3().setFromObject(part));
      const points = [];
      for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z])
        points.push(corner.toStage(new T.Vector3(x, y, z)));
      const left = Math.min(...points.map(p => p.x)), right = Math.max(...points.map(p => p.x));
      const top = Math.min(...points.map(p => p.y)), bottom = Math.max(...points.map(p => p.y));
      rect = { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' };
      room = Math.round(corner.root.offsetLeft + right + (narrow.matches ? 4 : 10));
    }
    if (shown) {
      button.hidden = false;
      Object.assign(button.style, rect);
      footer.style.setProperty('--ks-corner-room', room + 'px');
      // On a phone the box shares the bottom row with the reading controls, which
      // slim down until they fit beside it. Only if even the slimmest do not
      // (a very narrow phone) does it open from the menu instead.
      if (!narrow.matches) delete footer.dataset.tight;
      else if (!tighten()) shown = false;
    }
    stand.visible = shown;
    button.hidden = !shown;
    footer.dataset.box = shown ? 'shown' : 'none';
    // No box: room for the machine alone, as gashapon.css leaves it.
    if (!shown) {
      footer.style.setProperty('--ks-corner-room', 'calc(clamp(56px, var(--ks-book-pet-size, 76px), 114px) * 1.25)');
      if (narrow.matches) tighten(); else delete footer.dataset.tight;
      return;
    }
    corner.wake(200);
  }
  // Slims the controls (gashapon.css, data-tight) one step at a time, from
  // full size, until the row fits; says whether it does.
  const TIGHTEST = 3;
  function tighten() {
    for (let level = 0; level <= TIGHTEST; level++) {
      if (level) footer.dataset.tight = level; else delete footer.dataset.tight;
      if (rowFits()) return true;
    }
    return false;
  }
  // The buttons beside the corner keep their width (the page slider is what
  // gives way), so they fit inside the footer's padding or they do not.
  function rowFits() {
    const style = getComputedStyle(footer), outer = footer.getBoundingClientRect();
    const from = outer.left + (parseFloat(style.paddingLeft) || 0) - .5, to = outer.right - (parseFloat(style.paddingRight) || 0) + .5;
    return [...footer.querySelectorAll(':scope > :is(.ks-modes, .ks-font)')].every(element => {
      if (!element.getClientRects().length) return true;
      const box = element.getBoundingClientRect();
      return box.left >= from && box.right <= to;
    });
  }
  // Sentence controls come and go with the reading mode, and change that row.
  let relayout = 0;
  const rowWatch = new ResizeObserver(() => { cancelAnimationFrame(relayout); relayout = requestAnimationFrame(layout); });
  for (const element of footer.querySelectorAll(':scope > :is(.ks-modes, .ks-font)')) rowWatch.observe(element);
  narrow.addEventListener('change', () => { if (built) layout(); });

  // ---- Small moves ---------------------------------------------------------------
  const world = local => { box.updateMatrixWorld(true); return box.localToWorld(local.clone()); };
  const toBox = point => { box.updateMatrixWorld(true); return box.worldToLocal(point.clone()); };
  const screen = local => corner.toScreen(world(local));
  const bowPoint = () => screen(new T.Vector3(crossX, TOP + .04, crossZ));
  const mouthPoint = () => screen(new T.Vector3(0, H, 0));
  const lidEdge = () => { lid.updateMatrixWorld(true); return corner.toScreen(lid.localToWorld(new T.Vector3(W + 2 * LIP, LID * .55, crossZ))); };

  // Something inside: a hop with a squash, or a shake that says "not now".
  function hop() {
    if (reduceMotion.matches) return;
    gsap.timeline()
      .to(box.scale, { x: 1.06, y: .9, z: 1.06, duration: .09, ease: 'power2.out' })
      .to(box.scale, { x: .96, y: 1.08, z: .96, duration: .12, ease: 'power2.out' })
      .to(box.position, { y: BASE + .05, duration: .14, ease: 'power2.out' }, '<')
      .to(box.position, { y: BASE, duration: .16, ease: 'power2.in' })
      .to(box.scale, { x: 1, y: 1, z: 1, duration: .32, ease: 'elastic.out(1, .4)' });
    corner.sound.clack();
    corner.wake(900);
  }
  function wiggle() {
    gsap.timeline()
      .to(box.rotation, { z: .09, duration: .07, ease: 'sine.out' })
      .to(box.rotation, { z: -.07, duration: .1, ease: 'sine.inOut' })
      .to(box.rotation, { z: .04, duration: .08, ease: 'sine.inOut' })
      .to(box.rotation, { z: 0, duration: .12, ease: 'sine.out' });
    corner.sound.rattle(.22, 3);
    corner.wake(600);
  }
  function shake() {
    if (!built) return;
    corner.sound.boing();
    if (reduceMotion.matches) return;
    gsap.fromTo(box.rotation, { z: 0 }, { z: .08, duration: .07, yoyo: true, repeat: 5, ease: 'sine.inOut',
      onComplete: () => { box.rotation.z = 0; } });
    corner.wake(700);
  }
  // A few stars thrown up out of the box.
  function burst(count = 10, spread = 1) {
    for (let i = 0; i < count; i++) {
      const sprite = sparkles.find(s => !s.visible);
      if (!sprite) return;
      const angle = -Math.PI / 2 + (Math.random() - .5) * 2.2 * spread, reach = .18 + Math.random() * .22;
      sprite.visible = true;
      sprite.position.set((Math.random() - .5) * .16, H + .02, (Math.random() - .5) * .12);
      sprite.material.opacity = 1;
      sprite.scale.setScalar(.001);
      const size = .035 + Math.random() * .04, time = .7 + Math.random() * .5;
      gsap.to(sprite.position, { x: `+=${Math.cos(angle) * reach * .7}`, y: `+=${-Math.sin(angle) * reach + .08}`, duration: time, ease: 'power2.out' });
      gsap.to(sprite.scale, { x: size, y: size, z: size, duration: time * .3, ease: 'back.out(3)' });
      gsap.to(sprite.material, { opacity: 0, duration: time * .5, delay: time * .5, ease: 'power1.in',
        onComplete: () => { sprite.visible = false; } });
      gsap.to(sprite.material, { rotation: (Math.random() - .5) * 3, duration: time });
    }
    corner.wake(1300);
  }
  // A ready box twinkles now and then, so it reads as something to open.
  let twinkleTimer = 0, packed = false;
  function twinkle() {
    clearTimeout(twinkleTimer);
    if (!packed || !built || show || reduceMotion.matches || !reader.open) return;
    if (stand.visible && !document.hidden) {
      const sprite = sparkles.find(s => !s.visible);
      if (sprite) {
        sprite.visible = true;
        sprite.position.set(crossX + (Math.random() - .5) * .1, TOP + .07, crossZ);
        sprite.material.opacity = 1;
        sprite.scale.setScalar(.001);
        gsap.timeline({ onComplete: () => { sprite.visible = false; } })
          .to(sprite.scale, { x: .055, y: .055, z: .055, duration: .3, ease: 'back.out(2.5)' })
          .to(sprite.material, { rotation: 1.2, duration: .9 }, 0)
          .to(sprite.scale, { x: .001, y: .001, z: .001, duration: .45, ease: 'power2.in' }, .45);
        corner.wake(1000);
      }
    }
    twinkleTimer = setTimeout(twinkle, 5200 + Math.random() * 3000);
  }
  function describe(ready) {
    packed = ready;
    const text = ready ? '阅读盲盒：看山照你收藏的句子挑好了一篇知乎文章，点开看看'
      : '阅读盲盒：在书页上收藏一句话，看山就照着它挑一篇知乎文章';
    button.setAttribute('aria-label', text);
    button.title = text.replace('阅读盲盒：', '');
    if (ready) { clearTimeout(twinkleTimer); twinkleTimer = setTimeout(twinkle, 1600); }
  }

  // ---- The camera: dim the page, push in on the corner ---------------------------
  let focused = null;
  function petButton() { return reader.querySelector('.ks-pet .ks-pet-button'); }
  function spotlight(at) {
    spot.style.setProperty('--ks-spot-x', at.x + 'px');
    spot.style.setProperty('--ks-spot-y', at.y + 'px');
    spot.dataset.on = '';
  }
  // Scale the corner and Kanshan together about `anchor` and pan them right by
  // `pan` px, the same for both, so they stay in step with each other.
  function pushIn(anchor, zoom, pan = 0) {
    if (zoom <= 1.01) return;
    const nodes = [corner.root, petButton()].filter(Boolean);
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      node.style.transformOrigin = `${anchor.x - rect.left}px ${anchor.y - rect.top}px`;
      node.style.transition = 'scale .9s cubic-bezier(.3, .7, .2, 1), translate .9s cubic-bezier(.3, .7, .2, 1)';
      node.style.scale = String(zoom);
      node.style.translate = `${pan}px 0px`;
    }
    focused = { nodes, zoom, pan };
    corner.sharpen(zoom);
    corner.wake(900);
  }
  function pullBack(instant = false) {
    delete spot.dataset.on;
    if (instant) spot.style.transition = 'none';
    if (!focused) { if (instant) requestAnimationFrame(() => spot.style.removeProperty('transition')); return; }
    const { nodes } = focused;
    focused = null;
    for (const node of nodes) {
      node.style.transition = instant ? 'none' : 'scale .5s cubic-bezier(.4, 0, .2, 1), translate .5s cubic-bezier(.4, 0, .2, 1)';
      node.style.scale = '';
      node.style.translate = '';
    }
    const clear = () => {
      if (focused) return;
      for (const node of nodes) for (const name of ['transition', 'transform-origin', 'scale', 'translate']) node.style.removeProperty(name);
      spot.style.removeProperty('transition');
      corner.sharpen(1);
    };
    if (instant) clear(); else setTimeout(clear, 530);
    corner.wake(600);
  }
  // How far to push in: until Kanshan stands about 168 px tall, never shrinking him.
  const zoomFor = () => Math.min(2.2, Math.max(1, 168 / baseSize()));
  // ...and how far to pan right, so the machine stays in the shot beside the box.
  const panFor = (anchor, zoom) => Math.max(0, Math.min(innerWidth * .2, (zoom - 1) * (anchor.x - corner.root.getBoundingClientRect().left) * .55));

  // ---- Kanshan -------------------------------------------------------------------
  // Ask him over to the box. Resolves with his errand moves once he stands
  // beside it, or null if he cannot come (the box then opens by itself).
  function summon(cancelled) {
    const pet = reader.querySelector('.ks-pet');
    const sprite = pet?.querySelector('.ks-pet-button .ks-pet-sprite');
    if (!pet || !sprite || reduceMotion.matches) return Promise.resolve(null);
    const size = sprite.getBoundingClientRect().width, unit = size / spriteUnits;
    const end = screen(tail.rest);
    const floor = corner.toScreen(world(new T.Vector3(tail.rest.x, 0, tail.rest.z))).y;
    return new Promise(resolve => {
      let timer;
      const detail = {
        target: { left: end.x + (standOff - shoulderFromLeft) * unit, top: floor - feetFromTop * unit },
        onArrive: () => { clearTimeout(timer); resolve(detail.runner); },
        onEnd: () => { clearTimeout(timer); runner = null; detail.runner = null; resolve(null); },
      };
      pet.dispatchEvent(new CustomEvent('ks:errand', { detail }));
      if (!detail.runner) { resolve(null); return; }
      runner = detail.runner;
      // A slow device runs in slow motion: wait a while at most, then go on without him.
      timer = setTimeout(() => { detail.runner?.goHome(); resolve(null); }, 9000);
      if (cancelled()) resolve(null);
    });
  }
  let runner = null;
  // Kanshan's laid-out size (unaffected by the push-in), and how far one unit
  // of his frame looks on screen, for steps that keep the tug and lid in reach.
  const baseSize = () => reader.querySelector('.ks-pet-button .ks-pet-sprite')?.offsetWidth || corner.petSize();
  const kanshanUnit = () => (baseSize() / spriteUnits) * (focused?.zoom || 1);

  // ---- The title card ------------------------------------------------------------
  function makeCard(title, meta) {
    const card = document.createElement('div');
    card.className = 'ks-bb-card';
    card.setAttribute('role', 'status');
    card.innerHTML = '<span class="ks-bb-kicker"></span><strong class="ks-bb-title"></strong><span class="ks-bb-progress"><i></i></span>';
    card.querySelector('.ks-bb-kicker').textContent = meta ? '阅读盲盒 · ' + meta : '阅读盲盒';
    card.querySelector('.ks-bb-title').textContent = title;
    reader.append(card);
    const width = Math.min(360, innerWidth - 24);
    card.style.width = width + 'px';
    return { card, width, height: card.offsetHeight };
  }
  // Above Kanshan's head when there is room, otherwise beside it; always inside the window.
  function presentAt(width, height, head) {
    const x = Math.min(innerWidth - width - 12, Math.max(12, head.left + head.width / 2 - width / 2));
    const y = head.top - 16 - height >= 12 ? head.top - 16 - height : Math.max(12, Math.min(innerHeight - height - 12, head.top));
    return { x, y };
  }
  // The card grows into the window as the article; resolves once it covers it.
  function expand(card, at, width, height, time = 520) {
    const title = card.querySelector('.ks-bb-title');
    const grow = card.animate([
      { left: at.x + 'px', top: at.y + 'px', width: width + 'px', height: height + 'px', borderRadius: '12px' },
      { left: '0px', top: '0px', width: innerWidth + 'px', height: innerHeight + 'px', borderRadius: '0px' },
    ], { duration: time, easing: 'cubic-bezier(.55, 0, .25, 1)', fill: 'forwards' });
    title.animate([{ fontSize: '18px' }, { fontSize: Math.min(28, innerWidth / 18) + 'px' }],
      { duration: time, easing: 'ease-in-out', fill: 'forwards' });
    card.dataset.expanding = '';
    return grow.finished.then(() => { card.dataset.covered = ''; }, () => {});
  }
  // Without the corner: the card alone, still for reduced motion.
  async function cardOnly({ title, meta }, open, still) {
    const { card, width, height } = makeCard(title, meta);
    const at = { x: (innerWidth - width) / 2, y: Math.max(12, (innerHeight - height) / 2) };
    Object.assign(card.style, { left: at.x + 'px', top: at.y + 'px' });
    if (still) {
      card.dataset.covered = '';
      await sleep(650);
    } else {
      card.animate([{ opacity: 0, transform: 'translateY(14px) scale(.94)' }, { opacity: 1, transform: 'none' }],
        { duration: 320, easing: 'cubic-bezier(.2, .8, .3, 1)' });
      card.style.setProperty('--ks-bb-hold', '1100ms');
      card.dataset.holding = '';
      await sleep(1100);
      await expand(card, at, width, height);
    }
    open();
  }

  // ---- The moment ----------------------------------------------------------------
  let show = null;
  // Settle the pending pick into { item } or { error }, without throwing.
  const outcome = pending => pending.then(item => ({ item }), error => ({ error }));

  // pending: a promise of the post (or null for an empty box). describe(item)
  // gives { title, meta }. open(item) leaves for the post once the card covers
  // the window. fail(error | null, during) explains a failed or empty box.
  // waiting(on) tells the page Kanshan is still choosing.
  async function play({ pending, describe: label, open, fail, waiting = () => {} }) {
    if (show) return;
    const result = outcome(pending);
    if (!built || !stand.visible || reduceMotion.matches) {
      const settled = await result;
      if (!settled.item) { fail(settled.error || null); return; }
      await cardOnly(label(settled.item), () => open(settled.item), reduceMotion.matches);
      return;
    }
    const token = {};
    show = token;
    const gone = () => show !== token;
    clearTimeout(twinkleTimer);
    reader.dataset.boxShow = 'calling';
    hop();
    // The page dims around the corner while Kanshan comes over.
    spotlight(mouthPoint());
    const claimed = corner.claim('box');
    const kanshan = claimed ? await summon(gone) : null;
    if (gone()) return;
    reader.dataset.boxShow = 'opening';
    const unit = () => kanshanUnit();
    if (kanshan) {
      // Push in on the floor between the box and Kanshan, so both grow up and out of the corner.
      const end = screen(tail.rest), floor = corner.toScreen(world(new T.Vector3(tail.rest.x, 0, tail.rest.z))).y;
      const anchor = { x: end.x + 10 * baseSize() / spriteUnits, y: floor };
      const zoom = zoomFor(), pan = panFor(anchor, zoom);
      pushIn(anchor, zoom, pan);
      spotlight({ x: anchor.x + pan, y: anchor.y - baseSize() * zoom * .45 });
      kanshan.lookAt(bowPoint);
    } else pushIn(mouthPoint(), Math.min(1.35, zoomFor()));
    await sleep(380);
    if (gone()) return;
    wiggle();
    await sleep(320);
    if (gone()) return;

    // The bow: he takes the loose end in his paw and walks backward with it,
    // leaning into the pull. The ribbon draws taut from the lid to his paw, the
    // loops shrink into the knot, and the knot gives.
    const pull = { t: 0 };
    const restWorld = world(tail.rest);
    const shaping = () => {
      const k = Math.min(1, pull.t);
      for (const loop of loops) loop.scale.set(1 - .85 * k, .62 * (1 - .85 * k), .9);
      knot.scale.set(1.15 * (1 - .45 * k), .85 * (1 - .45 * k), 1 - .45 * k);
      drawTail();
      corner.wake(200);
    };
    // How far one world unit along x looks on screen right now, push-in included.
    const pxPerUnit = () => corner.toScreen(restWorld.clone().add(new T.Vector3(1, 0, 0))).x - corner.toScreen(restWorld).x;
    const ku = scale / spriteUnits;          // one unit of Kanshan's frame, in world units
    const pullUnits = 22;
    if (kanshan) {
      kanshan.reach(() => screen(tail.end), () => ({ lean: -2 - 9 * Math.min(1, pull.t), down: .8 + 1.2 * Math.min(1, pull.t), squash: 1 - .025 * Math.min(1, pull.t) }));
      await sleep(340);
      if (gone()) return;
      // A first little tug: the bow jerks, nothing gives yet.
      corner.sound.swish(.25);
      await new Promise(resolve => gsap.timeline({ onComplete: resolve })
        .to(pull, { t: .12, duration: .12, ease: 'power2.out', onUpdate: () => {
          tail.end.copy(toBox(restWorld.clone().add(new T.Vector3(4 * ku * pull.t / .12, 2 * ku * pull.t / .12, 0)))); shaping(); } })
        .to(pull, { t: 0, duration: .2, ease: 'power2.inOut', onUpdate: () => {
          tail.end.copy(toBox(restWorld.clone().add(new T.Vector3(4 * ku * pull.t / .12, 2 * ku * pull.t / .12, 0)))); shaping(); } }));
      await sleep(180);
      if (gone()) return;
      // Then the long pull: the end follows his paw as he walks back.
      const button0 = petButton().getBoundingClientRect().left, perUnit = pxPerUnit(), walk = pullUnits * unit();
      corner.sound.swish(.9);
      kanshan.stepBack(walk, { hold: true, time: 950 });
      await new Promise(resolve => {
        const started = performance.now();
        const follow = () => {
          if (gone()) { gsap.ticker.remove(follow); resolve(); return; }
          const moved = Math.max(0, petButton().getBoundingClientRect().left - button0);
          pull.t = Math.min(1, moved / walk);
          tail.end.copy(toBox(restWorld.clone().add(new T.Vector3(moved / perUnit, 9 * ku * pull.t, 0))));
          shaping();
          if (pull.t >= .995 || performance.now() - started > 1400) { gsap.ticker.remove(follow); resolve(); }
        };
        gsap.ticker.add(follow);
      });
    } else {
      corner.sound.swish(.55);
      await new Promise(resolve => gsap.to(pull, { t: 1, duration: .5, ease: 'power2.inOut', onComplete: resolve, onUpdate: () => {
        tail.end.copy(toBox(restWorld.clone().add(new T.Vector3(13 * ku * pull.t, 8 * ku * pull.t, 0)))); shaping(); } }));
    }
    if (gone()) return;
    // Undone: the ribbon slips off the box; the loose end stays in his paw a moment.
    corner.sound.pop();
    gsap.to(ribbonMaterial, { opacity: 0, duration: .32, ease: 'power1.in' });
    gsap.to(ribbonGroup.position, { y: -.03, duration: .32, ease: 'power2.in' });
    gsap.to(ribbonGroup.scale, { x: 1.04, z: 1.04, duration: .32 });
    for (const loop of loops) gsap.to(loop.scale, { x: .01, y: .01, duration: .2 });
    gsap.to(knot.scale, { x: .01, y: .01, z: .01, duration: .2 });
    // The freed end springs up a little in his paw.
    const freed = world(tail.end);
    gsap.to(freed, { y: freed.y + 5 * ku, duration: .16, ease: 'power2.out', onUpdate: () => { tail.end.copy(toBox(freed)); drawTail(); corner.wake(200); } });
    await sleep(380);
    if (gone()) return;
    if (kanshan) kanshan.release();
    // He lets go: the end drops to the floor and fades.
    const fall = toBox(world(tail.end).setY(.01));
    gsap.to(tail.end, { x: fall.x + .03, y: fall.y, z: fall.z + .04, duration: .45, ease: 'power2.in', onUpdate: drawTail });
    gsap.to(tail.material, { opacity: 0, duration: .3, delay: .25 });
    corner.wake(900);
    if (kanshan) {
      // Back up to the box for the lid.
      await sleep(160);
      if (gone()) return;
      kanshan.lookAt(lidEdge);
      kanshan.stepBack(-12 * unit(), { time: 420 });
      await sleep(460);
      if (gone()) return;
    } else await sleep(200);

    // The lid: he lifts its edge a crack, light leaks out...
    const peek = { lift: 0 };
    if (kanshan) {
      kanshan.reach(lidEdge, () => ({ lean: 2 - 3 * peek.lift, down: .4 - .6 * peek.lift }));
      await sleep(280);
      if (gone()) return;
      kanshan.lookAt(mouthPoint);
    }
    corner.sound.creak();
    gsap.to(lid.rotation, { z: lidPeek, duration: .42, ease: 'sine.inOut' });
    gsap.to(peek, { lift: 1, duration: .42, ease: 'sine.inOut' });
    gsap.to(glow.material, { opacity: .55, duration: .42 });
    gsap.to(glow.scale, { x: .55, y: .55, duration: .42 });
    corner.wake(900);
    await sleep(600);
    if (gone()) return;
    // ...it shakes a little in his paw, and springs open.
    gsap.to(lid.rotation, { z: lidPeek + .04, duration: .05, yoyo: true, repeat: 3, ease: 'sine.inOut' });
    await sleep(200);
    if (gone()) return;
    if (kanshan) { kanshan.release(); kanshan.stepBack(14 * unit()); }
    corner.sound.pop();
    corner.sound.sparkle();
    gsap.to(lid.rotation, { z: lidOpen, duration: .55, ease: 'back.out(1.8)' });
    gsap.to(glow.material, { opacity: 1, duration: .25 });
    gsap.to(glow.scale, { x: 1, y: 1, duration: .5, ease: 'power2.out' });
    gsap.to(rays.scale, { x: 1, y: 1, z: 1, duration: .6, ease: 'back.out(1.6)' });
    gsap.to(rays.children[0].material, { opacity: .85, duration: .3 });
    gsap.to(rays.rotation, { z: .25, duration: 6, ease: 'none' });
    burst(12);
    await sleep(450);
    if (gone()) return;

    // Still choosing? The light keeps pulsing and Kanshan peeks in.
    let pulse = null, slow = null;
    const settledNow = await Promise.race([result, sleep(0).then(() => null)]);
    if (!settledNow) {
      kanshan?.lookAt(mouthPoint);
      pulse = gsap.to(glow.scale, { x: 1.2, y: 1.2, duration: .6, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      const sprinkle = setInterval(() => burst(2, .5), 700);
      slow = setTimeout(() => waiting(true), 500);
      await result;
      clearInterval(sprinkle);
      clearTimeout(slow);
      pulse.kill();
      waiting(false);
      if (gone()) return;
    }
    const { item, error } = await result;
    if (!item) {
      await empty(kanshan, error);
      if (!gone()) { fail(error || null, true); finish(); }
      return;
    }

    // The card rises out of the light, turning to face the reader.
    const { title, meta } = label(item);
    card3d.visible = true;
    card3d.position.set(0, H - .1, 0);
    card3d.rotation.set(0, 0, 0);
    card3d.scale.setScalar(1);
    kanshan?.lookAt(() => corner.toScreen(card3d.getWorldPosition(new T.Vector3())));
    corner.sound.slide();
    const rise = gsap.timeline();
    rise.to(card3d.position, { y: TOP + .34, duration: .8, ease: 'power2.out' }, 0)
      .to(card3d.rotation, { y: Math.PI * 2 - yaw, duration: .8, ease: 'power2.out' }, 0)
      .to(card3d.scale, { x: 1.35, y: 1.35, z: 1.35, duration: .8, ease: 'power2.out' }, 0)
      .to(rays.children[0].material, { opacity: .5, duration: .8 }, 0);
    corner.wake(1200);
    await rise.then();
    if (gone()) return;

    // The page's own card takes over exactly where the drawn one is.
    card3d.updateMatrixWorld(true);
    const corners = [[-.1, -.07], [.1, -.07], [.1, .07], [-.1, .07]].map(([x, y]) => corner.toScreen(card3d.localToWorld(new T.Vector3(x, y, 0))));
    const from = { left: Math.min(...corners.map(p => p.x)), top: Math.min(...corners.map(p => p.y)) };
    from.width = Math.max(...corners.map(p => p.x)) - from.left;
    from.height = Math.max(...corners.map(p => p.y)) - from.top;
    const { card, width, height } = makeCard(title, meta);
    current = card;
    const head = (kanshan && petButton()?.getBoundingClientRect()) || new DOMRect(from.left, from.top, from.width, 1);
    const at = presentAt(width, height, head);
    Object.assign(card.style, { left: at.x + 'px', top: at.y + 'px', transformOrigin: '0 0' });
    card3d.visible = false;
    card.animate([
      { transform: `translate(${from.left - at.x}px, ${from.top - at.y}px) scale(${Math.max(.02, from.width / width)}, ${Math.max(.02, from.height / height)})`, opacity: .7 },
      { transform: 'none', opacity: 1 },
    ], { duration: 480, easing: 'cubic-bezier(.2, .9, .3, 1.15)', fill: 'backwards' });
    corner.sound.chime();
    if (kanshan) {
      kanshan.lookAt(() => { const r = card.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      setTimeout(() => { if (!gone()) kanshan.cheer(); }, 160);
    }
    burst(6, .6);
    // Long enough to read the title; a click on it opens the post at once.
    const hold = 1500;
    card.style.setProperty('--ks-bb-hold', 480 + hold + 'ms');
    card.dataset.holding = '';
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 480 + hold);
      card.addEventListener('click', () => { clearTimeout(timer); resolve(); }, { once: true });
      skip = () => { clearTimeout(timer); resolve(); };
    });
    skip = null;
    if (gone()) return;
    reader.dataset.boxShow = 'leaving';
    await expand(card, at, width, height);
    if (gone()) return;
    open(item);
  }
  let current = null, skip = null;

  // An empty box (or one that failed): a puff of dust, a look inside, then
  // everything goes back the way it was.
  async function empty(kanshan) {
    gsap.to(glow.material, { opacity: 0, duration: .3 });
    gsap.to(rays.children[0].material, { opacity: 0, duration: .3 });
    kanshan?.lookAt(mouthPoint);
    corner.sound.boing();
    await sleep(900);
  }

  // Put the box back together and Kanshan back at his book. `instant` skips the
  // tidy-up animation (coming back to this page, or the reader closing).
  function finish(instant = false) {
    const ending = show;
    show = null;
    skip = null;
    delete reader.dataset.boxShow;
    current?.remove();
    current = null;
    reader.querySelectorAll('.ks-bb-card').forEach(card => card.remove());
    pullBack(instant);
    corner?.release('box');
    runner?.goHome();
    runner = null;
    if (!built) return;
    gsap.killTweensOf([box.scale, box.position, box.rotation, lid.rotation, ribbonMaterial, ribbonGroup.position, ribbonGroup.scale,
      tail.end, tail.material, glow.material, glow.scale, rays.scale, rays.rotation, rays.children[0].material,
      card3d.position, card3d.rotation, card3d.scale, ...loops.map(loop => loop.scale), knot.scale]);
    const reset = () => {
      box.scale.set(1, 1, 1); box.position.y = BASE; box.rotation.set(0, yaw, 0);
      ribbonGroup.position.y = 0; ribbonGroup.scale.set(1, 1, 1);
      for (const loop of loops) loop.scale.set(1, .62, .9);
      knot.scale.set(1.15, .85, 1);
      tail.end.copy(tail.rest);
      drawTail();
      glow.material.opacity = 0; glow.scale.setScalar(.5);
      rays.scale.setScalar(.001); rays.rotation.z = 0; rays.children[0].material.opacity = 0;
      card3d.visible = false;
      for (const sprite of sparkles) sprite.visible = false;
    };
    if (instant || !ending || reduceMotion.matches) {
      reset();
      lid.rotation.z = 0;
      ribbonMaterial.opacity = 1;
      tail.material.opacity = 1;
    } else {
      // The lid closes and the ribbon ties itself back on.
      reset();
      ribbonMaterial.opacity = 0; tail.material.opacity = 0;
      gsap.to(lid.rotation, { z: 0, duration: .5, ease: 'bounce.out' });
      gsap.to([ribbonMaterial, tail.material], { opacity: 1, duration: .4, delay: .45 });
    }
    corner.wake(1200);
    describe(packed);
  }

  // Escape stops the moment and leaves the box closed; nothing is opened.
  reader.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !show) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  }, true);
  reader.addEventListener('cancel', event => { if (show) event.preventDefault(); });
  document.addEventListener('ks:reader', ({ detail }) => {
    if (detail.type === 'close' && show) finish(true);
    if (detail.type === 'open') twinkle();
  });
  window.addEventListener('pagehide', () => { if (show) finish(true); });
  addEventListener('resize', () => { if (focused) pullBack(true); });
  reduceMotion.addEventListener('change', () => { if (show) finish(true); });

  if (corner) corner.whenReady(build);
  window.KanshanBoxStand = {
    play, shake, finish,
    set ready(value) { if (built) describe(value); else packed = value; },
    get busy() { return !!show; },
    get shown() { return built && stand.visible; },
    get button() { return button; },
    get state() { return reader.dataset.boxShow || (built ? 'idle' : 'loading'); },
  };
})();
