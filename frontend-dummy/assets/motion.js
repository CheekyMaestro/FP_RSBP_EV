/* SPKLU Router — motion engine untuk ilustrasi mobil tampak samping (CarArt.side).
 *
 * Semua gerak dihitung per frame dari kecepatan, bukan keyframe CSS tetap:
 *  - putaran roda = jarak tempuh / jari-jari roda (roda tidak "selip")
 *  - mobil mempercepat & melambat halus (tidak berhenti mendadak saat kursor lepas)
 *  - suspensi pegas: hidung naik saat gas, menukik saat rem, lalu memantul pelan
 *  - getaran jalan sebanding dengan kecepatan
 *
 * API:
 *  Motion.get(svg)                      -> controller mobil (otomatis untuk setiap svg.car-side baru)
 *  Motion.stage(el, html, {idle, animate}) -> panggung mobil di panel rute (mobil lama keluar, baru masuk)
 *  Motion.rollIn(svg, {delay, distance})   -> mobil masuk dari kiri lalu mengerem
 *  Motion.rev(svg)                         -> gas sebentar (misal saat mobil dipilih)
 *  Motion.reveal(els, {stagger, roll})     -> elemen muncul bertahap saat masuk layar
 *  Motion.countUp(el, to, {format, duration})
 */
const Motion = (() => {
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js-motion');
  if (REDUCE) document.documentElement.classList.add('reduce-motion');

  const CRUISE = 68;          // satuan svg per detik saat "jalan biasa" (~0,8 putaran roda/detik, arah maju terbaca jelas)
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const approach = (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt);
  const easeOutCubic = (p) => 1 - Math.pow(1 - p, 3);
  const easeInCubic = (p) => p * p * p;

  const cars = new Map();     // svg -> SideCar
  const watchers = new Map(); // elemen wadah yang dipantau -> Set(SideCar)
  const stages = new Map();   // el -> Stage

  const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => {
    ents.forEach(e => { const list = watchers.get(e.target); if (list) list.forEach(c => { c.visible = e.isIntersecting; c.dirty = true; }); });
  }, { rootMargin: '80px' }) : null;

  class SideCar {
    constructor(svg) {
      this.svg = svg;
      this.body = svg.querySelector('.car-body');
      this.shadow = svg.querySelector('.car-shadow');
      this.wheels = [...svg.querySelectorAll('.wheel')].map(g => {
        const c = g.querySelector('circle');
        g.style.transformBox = 'view-box';
        g.style.transformOrigin = `${c.getAttribute('cx')}px ${c.getAttribute('cy')}px`;
        return { g, cx: +c.getAttribute('cx'), cy: +c.getAttribute('cy'), r: +c.getAttribute('r') };
      });
      const w = this.wheels;
      this.pivot = w.length === 2 ? [(w[0].cx + w[1].cx) / 2, w[0].cy] : [100, 70];
      this.r = w.length ? w[0].r : 13;

      this.cruise = svg.classList.contains('drive');   // selalu jalan (panel rute, inspector graf)
      svg.classList.remove('drive');                    // keyframe CSS lama dimatikan
      this.target = this.cruise ? 1 : 0;
      this.g = this.target * CRUISE;    // kecepatan terhadap tanah (satuan svg/detik)
      this.prevG = this.g;
      this.angle = Math.random() * 72;
      this.pitch = 0; this.pitchV = 0;  // suspensi (derajat, derajat/detik)
      this.t = Math.random() * 10;
      this.x = 0;                       // geser horizontal (px)
      this.external = null;             // dikendalikan Stage / rollIn: fungsi(dt) -> {g, x}
      this.boostT = 0;
      this.visible = true;
      this.dirty = true;

      const host = svg.closest('.fleet-item, .carcard');
      if (host && !this.cruise) {
        host.addEventListener('pointerenter', () => { this.target = 1; });
        host.addEventListener('pointerleave', () => { this.target = 0; });
        host.addEventListener('focusin', () => { this.target = 1; });
        host.addEventListener('focusout', () => { this.target = 0; });
        if (host.matches(':hover')) this.target = 1;   // kartu dirender ulang di bawah kursor
      }
      // visibilitas dicek dari wadahnya: mobil yang sedang masuk dari luar panggung tetap digambar
      this.watch = svg.closest('.carstage, .fleet-item, .carcard') || svg;
      if (io) {
        if (!watchers.has(this.watch)) { watchers.set(this.watch, new Set()); io.observe(this.watch); }
        watchers.get(this.watch).add(this);
      }
    }
    dispose() {
      const set = watchers.get(this.watch);
      if (set) { set.delete(this); if (!set.size) { watchers.delete(this.watch); io?.unobserve(this.watch); } }
    }

    step(dt) {
      if (this.external) {
        const s = this.external(dt);
        this.g = s.g; this.x = s.x;
        if (s.done) this.external = null;
      } else {
        let tgt = this.target;
        if (this.boostT > 0) { this.boostT -= dt; tgt = Math.max(tgt, 1.9); }
        const want = tgt * CRUISE;
        // gas lebih pelan dari rem, seperti mobil sungguhan
        this.g = approach(this.g, want, want > this.g ? 2.1 : 2.8, dt);
        if (this.g < 0.05 && want === 0) this.g = 0;
      }

      const acc = (this.g - this.prevG) / Math.max(dt, 1e-3);
      this.prevG = this.g;

      // pegas suspensi: target pitch dari percepatan (gas = hidung naik = sudut negatif)
      const pt = clamp(-acc * 0.011, -3.2, 3.2);
      const k = 140, c = 13;
      this.pitchV += (-k * (this.pitch - pt) - c * this.pitchV) * dt;
      this.pitch += this.pitchV * dt;

      this.angle = (this.angle - (this.g / this.r) * (180 / Math.PI) * dt) % 360;   // berlawanan jarum jam (roda berputar ke kiri)
      this.t += dt;

      const moving = this.g > 0.01 || Math.abs(this.pitch) > 0.005 || Math.abs(this.pitchV) > 0.01 || this.x !== this.lastX;
      if (moving) this.dirty = true;
    }

    render() {
      if (!this.dirty || !this.visible) return;
      this.dirty = false;
      const sp = clamp(this.g / CRUISE, 0, 2.5);
      // getaran jalan: dua gelombang tak sefase supaya tidak terasa mekanis
      const bob = Math.min(sp, 1.2) * (0.16 * Math.sin(this.t * 11) + 0.1 * Math.sin(this.t * 17 + 1.3));
      const [px, py] = this.pivot;
      if (this.body) this.body.setAttribute('transform', `translate(0 ${bob.toFixed(2)}) rotate(${this.pitch.toFixed(3)} ${px} ${py})`);
      for (const w of this.wheels) w.g.style.transform = `rotate(${this.angle.toFixed(2)}deg)`;
      if (this.shadow) {
        const s = 1 - bob * 0.012;
        this.shadow.setAttribute('transform', `translate(${(this.pivot[0] * (1 - s)).toFixed(2)} 0) scale(${s.toFixed(4)} 1)`);
      }
      this.svg.style.translate = this.x ? `${this.x.toFixed(1)}px 0` : '';
      this.lastX = this.x;
    }
  }

  // ------------------------------------------------------------------
  // Panggung mobil (panel rute): jalan bergerak sesuai kecepatan mobil
  // ------------------------------------------------------------------
  class Stage {
    constructor(el) {
      this.el = el;
      this.road = el.querySelector('.road');
      if (!el.querySelector('.far')) el.insertAdjacentHTML('afterbegin', '<div class="far"></div>');
      this.far = el.querySelector('.far');
      this.roadV = 0;            // satuan svg/detik
      this.roadTarget = 0;
      this.off = 0;
      this.car = null;
      this.leaving = [];
    }
    pxPerUnit(svg) { return (svg?.getBoundingClientRect().width || 210) / 200; }

    set(html, { idle = false, animate = true } = {}) {
      this.roadTarget = idle ? 0 : CRUISE;
      this.el.classList.toggle('idle', idle);
      const old = this.car;
      this.el.insertAdjacentHTML('beforeend', html);
      const svgs = this.el.querySelectorAll('.car-side');
      const svg = svgs[svgs.length - 1];
      const car = Motion.get(svg);
      car.cruise = false;
      this.car = car;

      const W = this.el.clientWidth || 320;
      const k = this.pxPerUnit(svg);
      const span = W / 2 + (svg.getBoundingClientRect().width || 210) / 2 + 12;

      if (!animate || REDUCE) {
        if (old) old.svg.remove();
        this.roadV = this.roadTarget;
        car.g = car.prevG = this.roadV;
        car.external = () => ({ g: this.roadV, x: 0 });
        return;
      }

      // mobil lama: tancap gas keluar ke kanan
      if (old) {
        let t = 0; const T = 0.6;
        let lastX = old.x || 0;
        const x0 = lastX;
        old.external = (dt) => {
          t += dt;
          const p = clamp(t / T, 0, 1);
          const x = x0 + (span - x0) * easeInCubic(p);
          const vx = (x - lastX) / Math.max(dt, 1e-3) / k; lastX = x;
          if (p >= 1) { old.svg.remove(); return { g: this.roadV + vx, x, done: true }; }
          return { g: this.roadV + vx, x };
        };
        this.leaving.push(old);
      }

      // mobil baru: masuk dari kiri, mengerem sampai pas di tengah
      let t = -(old ? 0.3 : 0); const T = 0.95;
      let lastX = -span;
      car.x = -span;
      car.g = car.prevG = this.roadV + (3 * span / T) / k;
      car.external = (dt) => {
        t += dt;
        const p = clamp(t / T, 0, 1);
        const x = -span * (1 - easeOutCubic(p));
        const vx = (x - lastX) / Math.max(dt, 1e-3) / k; lastX = x;
        return { g: this.roadV + Math.max(vx, 0), x };
      };
    }

    step(dt) {
      // jalan ikut melambat/mempercepat dengan halus
      this.roadV = approach(this.roadV, this.roadTarget, this.roadTarget > this.roadV ? 1.6 : 2.4, dt);
      if (this.roadV < 0.05 && this.roadTarget === 0) this.roadV = 0;
      const k = this.pxPerUnit(this.car?.svg);
      this.off += this.roadV * k * dt;
      if (this.road) this.road.style.backgroundPositionX = `${(this.off % 40).toFixed(1)}px`;   // marka jalan bergerak kiri -> kanan
      if (this.far) this.far.style.backgroundPositionX = `${((this.off * 0.35) % 120).toFixed(1)}px`;
      this.leaving = this.leaving.filter(c => c.svg.isConnected);
    }
  }

  // ------------------------------------------------------------------
  // loop utama
  // ------------------------------------------------------------------
  let last = performance.now();
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    for (const [el, st] of stages) { if (!el.isConnected) { stages.delete(el); continue; } st.step(dt); }
    for (const [svg, car] of cars) {
      if (!svg.isConnected) { car.dispose(); cars.delete(svg); continue; }
      car.step(dt); car.render();
    }
    requestAnimationFrame(frame);
  }

  function get(svg) {
    let c = cars.get(svg);
    if (!c) { c = new SideCar(svg); cars.set(svg, c); if (REDUCE) { c.g = 0; c.render(); } }
    return c;
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches?.('svg.car-side')) get(root);
    root.querySelectorAll?.('svg.car-side').forEach(get);
  }

  function boot() {
    scan(document.body);
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(scan)))
      .observe(document.body, { childList: true, subtree: true });
    if (!REDUCE) requestAnimationFrame((t) => { last = t; frame(t); });
  }
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);

  // ------------------------------------------------------------------
  // helper publik
  // ------------------------------------------------------------------
  function stage(el, html, opts) {
    let st = stages.get(el);
    if (!st) { st = new Stage(el); stages.set(el, st); }
    st.set(html, opts);
    return st;
  }

  function rollIn(svg, { delay = 0, distance = 70, duration = 1.15 } = {}) {
    if (REDUCE) return;
    const car = get(svg);
    const k = (svg.getBoundingClientRect().width || 160) / 200;
    const D = distance * k;
    let t = -delay, lastX = -D;
    car.x = -D; car.g = car.prevG = 0; car.dirty = true; car.render();
    car.external = (dt) => {
      t += dt;
      if (t < 0) return { g: 0, x: -D };
      const p = clamp(t / duration, 0, 1);
      const x = -D * (1 - easeOutCubic(p));
      const vx = (x - lastX) / Math.max(dt, 1e-3) / k; lastX = x;
      return { g: Math.max(vx, 0), x, done: p >= 1 };
    };
  }

  function rev(svg, seconds = 0.45) { if (!REDUCE && svg) get(svg).boostT = seconds; }

  function reveal(els, { stagger = 80, roll = false, y = 18, max = 14 } = {}) {
    els = [...els];
    if (REDUCE || !('IntersectionObserver' in window)) return;
    els.forEach(el => el.classList.add('rv-wait'));
    const obs = new IntersectionObserver((ents) => {
      const shown = ents.filter(e => e.isIntersecting).map(e => e.target);
      shown.sort((a, b) => els.indexOf(a) - els.indexOf(b));
      shown.forEach((el, i) => {
        obs.unobserve(el);
        const d = Math.min(i, max) * stagger;
        el.animate([{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }],
          { duration: 650, delay: d, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
        el.classList.remove('rv-wait');
        if (roll) { const s = el.querySelector('svg.car-side'); if (s) rollIn(s, { delay: d / 1000 + 0.05 }); }
      });
    }, { threshold: 0.2 });
    els.forEach(el => obs.observe(el));
  }

  function countUp(el, to, { from, format = (n) => Math.round(n).toLocaleString('id-ID'), duration = 900, delay = 0 } = {}) {
    if (!el) return;
    const start = from ?? (parseFloat(String(el.dataset.val ?? '0')) || 0);
    el.dataset.val = to;
    if (REDUCE || start === to) { el.textContent = format(to); return; }
    const t0 = performance.now() + delay;
    const tick = (now) => {
      const p = clamp((now - t0) / duration, 0, 1);
      el.textContent = format(start + (to - start) * easeOutCubic(p));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  return { get, stage, rollIn, rev, reveal, countUp, REDUCE, CRUISE, clamp, approach, easeOutCubic };
})();
