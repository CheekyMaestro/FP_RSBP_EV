/* SPKLU Router — animasi hero landing page.
 * Satu loop requestAnimationFrame menggerakkan: garis lajur, marka jalan, pepohonan (parallax),
 * mobil (kecepatan berubah halus, oleng kecil + belok mengikuti arah), titik navigasi,
 * kemiringan kartu mengikuti kursor, dan intro saat halaman dibuka.
 */
const Hero = (() => {
  const { REDUCE, clamp, approach, easeOutCubic } = Motion;
  const $ = (id) => document.getElementById(id);

  // ---------------- pepohonan: 3 ubin identik supaya bisa digulir tanpa sambungan ----------------
  function buildTrees(el) {
    const wrap = document.createElement('div');
    wrap.className = 'tree-scroll';
    let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const blobs = [];
    for (let c = 0; c < 16; c++) {
      const cx = -8 + rnd() * 100, cy = -6 + rnd() * 106, spread = 5 + rnd() * 7;
      for (let i = 0; i < 9; i++) {
        const s = 34 + rnd() * 70;
        blobs.push({ dark: rnd() < .22, w: s, h: s * (0.85 + rnd() * .25),
          l: cx + (rnd() - .5) * spread * 2, t: cy + (rnd() - .5) * spread * 1.6 });
      }
    }
    const html = blobs.map(b => `<div class="tree${b.dark ? ' dark' : ''}" style="width:${b.w}px;height:${b.h.toFixed(1)}px;left:${b.l.toFixed(2)}%;top:${b.t.toFixed(2)}%"></div>`).join('');
    for (const k of [-1, 0, 1]) {
      const tile = document.createElement('div');
      tile.className = 'tree-tile';
      tile.style.top = `${k * 100}%`;
      tile.innerHTML = html;
      wrap.appendChild(tile);
    }
    el.appendChild(wrap);
    return wrap;
  }

  // ---------------- loop utama ----------------
  function start() {
    const scene = document.querySelector('.scene');
    const lane = document.querySelector('.lane');
    const marks = document.querySelector('.road-marks');
    const car = $('heroCar');
    const nav = document.querySelector('.navdot');
    const card = $('siteCard');
    const trees = buildTrees($('trees'));
    const copy = document.querySelector('.copy');

    document.documentElement.classList.add('hero-ready');
    if (REDUCE) return;

    const BASE = 150;                 // px/detik kecepatan jelajah
    let off = 0;                      // jarak tempuh total (px)
    let v = BASE * 3.2;               // intro: datang cepat lalu melambat
    let boost = 0, hoverBoost = 0;
    let t = 0;
    let lat = 0, yaw = 0, surge = 0, surgeV = 0;
    let navLat = 0;
    let intro = 0;                    // 0 -> 1 selama 1,6 detik
    // kartu: pegas untuk kemiringan & parallax
    const tilt = { rx: 0, ry: 0, tx: 0, ty: 0 }, tiltT = { rx: 0, ry: 0, tx: 0, ty: 0 };
    let cardShown = false;

    scene.addEventListener('pointermove', (e) => {
      const r = scene.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - .5, ny = (e.clientY - r.top) / r.height - .5;
      tiltT.ry = nx * 9; tiltT.rx = -ny * 7; tiltT.tx = nx * 14; tiltT.ty = ny * 10;
    });
    scene.addEventListener('pointerleave', () => { tiltT.rx = tiltT.ry = tiltT.tx = tiltT.ty = 0; });

    // tombol CTA / kartu: mobil tancap gas sedikit
    document.querySelectorAll('.cta, #siteCard').forEach(el => {
      el.addEventListener('pointerenter', () => { hoverBoost = 0.9; });
      el.addEventListener('pointerleave', () => { hoverBoost = 0; });
    });

    // gulir halaman = tambah kecepatan
    let lastScroll = scrollY, scrollV = 0;
    addEventListener('scroll', () => { scrollV += Math.abs(scrollY - lastScroll); lastScroll = scrollY; }, { passive: true });

    let laneH = lane.offsetHeight, treeH = trees.offsetHeight;
    addEventListener('resize', () => { laneH = lane.offsetHeight; treeH = trees.offsetHeight; });

    let last = performance.now();
    function frame(now) {
      const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
      t += dt;
      intro = Math.min(1, intro + dt / 1.6);

      // kecepatan: jelajah dengan variasi lembut + dorongan dari gulir/hover
      const cruise = BASE * (1 + 0.10 * Math.sin(t * 0.23) + 0.05 * Math.sin(t * 0.61 + 2));
      const boostTarget = Math.max(hoverBoost, clamp(scrollV / 900, 0, 1.4));
      scrollV = approach(scrollV, 0, 4, dt);
      boost = approach(boost, boostTarget, boostTarget > boost ? 2.5 : 1.4, dt);
      const vTarget = cruise * (1 + boost);
      const vPrev = v;
      v = approach(v, vTarget, 1.3, dt);
      const acc = (v - vPrev) / Math.max(dt, 1e-3);
      off += v * dt;

      // jalan & pepohonan bergulir ke bawah (mobil melaju ke atas)
      lane.style.setProperty('--flow', `${(off % laneH).toFixed(1)}px`);
      if (marks) marks.style.backgroundPositionY = `${(off % 140).toFixed(1)}px`;
      trees.style.transform = `translate3d(0, ${(off % treeH).toFixed(1)}px, 0)`;

      // mobil: oleng kiri-kanan kecil, setir mengikuti arah gerak samping
      const latPrev = lat;
      lat = 5 * Math.sin(t * 0.37) + 2.2 * Math.sin(t * 0.91 + 1);
      const latV = (lat - latPrev) / Math.max(dt, 1e-3);
      yaw = approach(yaw, clamp(Math.atan2(latV, v) * 180 / Math.PI * 2.2, -6, 6), 6, dt);
      // maju sedikit saat gas, mundur saat melambat (pegas)
      const surgeT = clamp(-acc * 0.05, -22, 22);
      surgeV += (-60 * (surge - surgeT) - 11 * surgeV) * dt;
      surge += surgeV * dt;
      const enter = (1 - easeOutCubic(intro)) * window.innerHeight * 0.65;
      car.style.transform = `translate(-50%, -50%) translate(${lat.toFixed(2)}px, ${(surge + enter).toFixed(2)}px) rotate(${yaw.toFixed(2)}deg)`;

      // titik navigasi mengikuti lajur mobil dengan sedikit tertinggal
      navLat = approach(navLat, lat * 0.6, 3, dt);
      nav.style.transform = `translate(-50%, -50%) translate(${navLat.toFixed(2)}px, ${((1 - easeOutCubic(intro)) * -40).toFixed(1)}px)`;

      // kartu: muncul setelah mobil tiba, lalu miring mengikuti kursor
      if (!cardShown && intro > 0.55) {
        cardShown = true;
        card.animate([{ opacity: 0, transform: 'perspective(900px) translateY(24px) scale(.94)' },
                      { opacity: 1, transform: 'perspective(900px) translateY(0) scale(1)' }],
                     { duration: 750, easing: 'cubic-bezier(.2,1.2,.3,1)' })
            .finished.then(() => card.classList.add('live'));
        card.style.opacity = 1;
      }
      for (const k in tilt) tilt[k] = approach(tilt[k], tiltT[k], 7, dt);
      if (card.classList.contains('live')) {
        card.style.transform = `perspective(900px) translate3d(${tilt.tx.toFixed(2)}px, ${tilt.ty.toFixed(2)}px, 0) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`;
        card.style.setProperty('--gx', `${(50 + tilt.ry * 5).toFixed(1)}%`);
        card.style.setProperty('--gy', `${(30 - tilt.rx * 5).toFixed(1)}%`);
      }

      // teks hero sedikit parallax saat digulir
      const sy = Math.min(scrollY, window.innerHeight);
      copy.style.transform = `translate3d(0, ${(sy * 0.18).toFixed(1)}px, 0)`;
      copy.style.opacity = (1 - sy / (window.innerHeight * 0.9)).toFixed(3);

      requestAnimationFrame(frame);
    }
    requestAnimationFrame((n) => { last = n; frame(n); });
  }

  // ---------------- kartu SPKLU berganti dengan transisi bertahap ----------------
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  async function swapCard(card, update) {
    const rows = [...card.querySelectorAll('.inner > *')];
    if (REDUCE) { update(); return; }
    const h0 = card.getBoundingClientRect().height;
    const outs = rows.map((r, i) => r.animate(
      [{ opacity: 1, transform: 'none', filter: 'blur(0)' }, { opacity: 0, transform: 'translateY(-6px)', filter: 'blur(4px)' }],
      { duration: 200, delay: i * 25, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }));
    await Promise.all(outs.map(a => a.finished));
    update();
    card.style.height = 'auto';
    const h1 = card.getBoundingClientRect().height;
    outs.forEach(a => a.cancel());
    if (Math.abs(h1 - h0) > 1) card.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    rows.forEach((r, i) => r.animate(
      [{ opacity: 0, transform: 'translateY(10px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
      { duration: 480, delay: 60 + i * 55, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
  }

  // siklus dengan bilah progres; berhenti saat kartu di-hover atau tab tidak aktif
  function cycle(card, show, interval = 5500) {
    const bar = card.querySelector('.prog i');
    let elapsed = 0, busy = false, hover = false, last = performance.now();
    card.addEventListener('pointerenter', () => { hover = true; });
    card.addEventListener('pointerleave', () => { hover = false; });
    async function next() { busy = true; try { await show(); } finally { elapsed = 0; busy = false; } }
    function tick(now) {
      const dt = Math.min(now - last, 100); last = now;
      if (!busy && !hover && !document.hidden) elapsed += dt;
      if (bar) bar.style.transform = `scaleX(${clamp(elapsed / interval, 0, 1).toFixed(4)})`;
      if (!busy && elapsed >= interval) next();
      requestAnimationFrame(tick);
    }
    // kartu pertama ditahan sebentar sampai intro selesai
    setTimeout(() => next().then(() => requestAnimationFrame((n) => { last = n; tick(n); })), REDUCE ? 0 : 1500);
  }

  return { start, swapCard, cycle };
})();
