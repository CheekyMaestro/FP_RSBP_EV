/* SPKLU Router — dashboard app */
const API = (new URLSearchParams(location.search).get('api')) || (location.origin + '/api');
const $ = (id) => document.getElementById(id);
const fmt = (n) => n == null ? '–' : Number(n).toLocaleString('id-ID');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const warnHtml = (ws) => (ws || []).map(w => `<div class="warn">⚠️<span>${esc(w)}</span></div>`).join('');
const errHtml = (e) => `<div class="err">${esc(e.message || e)}</div>`;
const loading = (t) => `<div class="box soft muted"><span class="spinner"></span>${esc(t)}</div>`;

async function api(path, params = {}, body = null) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '') continue;
    (Array.isArray(v) ? v : [v]).forEach(x => qs.append(k, x));
  }
  const url = `${API}${path}${qs.toString() ? '?' + qs : ''}`;
  $('lastUrl').textContent = (body ? 'POST ' : 'GET ') + url;
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  $('lastJson').textContent = JSON.stringify(data, null, 2).slice(0, 30000);
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail || res.statusText));
  return data;
}

// =====================================================================
// state
// =====================================================================
const S = {
  stations: [], byId: {}, markers: {}, cars: [], carById: {}, cities: [],
  car: null, basis: 'estimated', algo: 'auto', mode: 'map', section: 'route',
  lastRoute: null,
};
const label = (s) => `${s.name} — ${s.regency} [#${s.site_id}]`;
function parseId(inputId) {
  const m = $(inputId).value.match(/#(\d+)\]$/);
  if (!m) throw new Error('Pilih SPKLU dari daftar saran (ketik nama lalu pilih).');
  return +m[1];
}
window.setFrom = (id) => { $('fromIn').value = label(S.byId[id]); };
window.setTo = (id) => { $('toIn').value = label(S.byId[id]); };

// =====================================================================
// navigasi: section & mode peta/graf
// =====================================================================
const TITLES = { route: 'Kota favorit', cars: 'Kota favorit', critical: 'Kota favorit', components: 'Kota favorit', graph: 'Graf explorer', tests: 'Kota favorit', data: 'Kota favorit' };
function setSection(sec) {
  S.section = sec;
  document.querySelectorAll('#menu button').forEach(b => b.classList.toggle('active', b.dataset.sec === sec));
  document.querySelectorAll('.panel section').forEach(s => s.classList.toggle('active', s.id === 'sec-' + sec));
  $('topTitle').textContent = TITLES[sec];
  if (sec === 'graph' && S.mode !== 'graph') setMode('graph');
  if (location.hash !== '#' + sec) history.replaceState(null, '', location.pathname + location.search + '#' + sec);
}
document.querySelectorAll('#menu button').forEach(b => b.onclick = () => setSection(b.dataset.sec));

function setMode(m) {
  S.mode = m;
  document.querySelectorAll('.viewtoggle button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  const isMap = m === 'map';
  ['map', 'fitBtn', 'tray'].forEach(id => $(id).style.display = isMap ? '' : 'none');
  ['graph', 'graphInfo', 'graphLegend'].forEach(id => $(id).style.display = isMap ? 'none' : 'block');
  $('inspector').style.display = 'none';
  if (isMap) setTimeout(() => map.invalidateSize(), 60);
  // vis-network digambar saat kontainer tersembunyi -> ukuran 0 (blank). Gambar ulang saat ditampilkan.
  else setTimeout(() => { try { if (network) { network.setSize('100%', '100%'); network.redraw(); network.fit(); } } catch (_) {} }, 60);
}
document.querySelectorAll('.viewtoggle button').forEach(b => b.onclick = () => {
  setMode(b.dataset.mode);
  if (b.dataset.mode === 'graph') autoGraph();
});
// Tombol "Graf" di pojok kanan atas: tampilkan rute yang sedang aktif sebagai graf (seperti Neo4j Browser).
// Belum ada rute -> tampilkan skema graf + petunjuk.
const routeKey = (r) => r && r.found ? r.path.map(p => p.site_id).join('-') + '@' + r.range_km : null;
async function autoGraph() {
  const key = routeKey(S.lastRoute);
  if (key && S.graphKey !== key) return showRouteGraph(true);
  if (!key && !S.graphKey) {
    $('graphInfo').innerHTML = '<span class="spinner"></span>Memuat skema graf…';
    try {
      renderGraph(await api('/graph/schema'), { schema: true, key: 'schema',
        title: 'Belum ada rute — cari rute dulu, lalu tombol Graf menampilkan rutenya. Ini skema knowledge graph' });
    } catch (e) { $('graphInfo').innerHTML = errHtml(e); }
  }
}

// =====================================================================
// peta
// =====================================================================
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([-2.5, 117], 5);
L.control.zoom({ position: 'topright' }).addTo(map);
// Tile OSM standar berwarna (sedikit dilembutkan lewat CSS .tiles-color)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© OpenStreetMap contributors', className: 'tiles-color',
}).addTo(map);
const baseLayer = L.layerGroup().addTo(map);
const overlay = L.layerGroup().addTo(map);
const dotColor = (kw) => kw >= 100 ? '#8b7cf6' : kw >= 50 ? '#7fa7f5' : '#a8b3c7';
$('fitBtn').onclick = () => map.flyTo([-2.5, 117], 5);

function popupHtml(s) {
  return `<div class="pop"><h4>${esc(s.name)}</h4><div class="m">${esc(s.regency)}, ${esc(s.province)} · ${s.kw} kW · #${s.site_id}</div>
    <div class="acts"><button onclick="setFrom(${s.site_id});setSection('route')">Jadi asal</button>
    <button onclick="setTo(${s.site_id});setSection('route')">Jadi tujuan</button>
    <button onclick="removal(${s.site_id})">Tutup SPKLU</button>
    <button onclick="egoGraph(${s.site_id})">Lihat graf</button></div></div>`;
}
function resetBase() {
  drawToken++;
  overlay.clearLayers();
  stopCar();
  S.stations.forEach(s => S.markers[s.site_id].setStyle({ color: '#fff', weight: 1, fillColor: dotColor(s.kw), radius: 4, fillOpacity: .9 }));
}
const pin = (cls, size = 22) => L.divIcon({ className: '', html: `<div class="${cls}"></div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

// ----- geometri jalan nyata (backend /routes/geometry: OSRM + penyeberangan ferry) -----
// Model graf memakai garis lurus x 1.3, tapi peta TIDAK menggambar garis lurus:
// ruas darat mengikuti jalan, antar pulau hanya lewat ferry.
const geoCache = {};
let drawToken = 0;
async function routeGeometry(route) {
  const key = route.path.map(p => p.site_id).join(',');
  if (!geoCache[key]) geoCache[key] = api('/routes/geometry', { ids: key }).catch(e => { delete geoCache[key]; throw e; });
  return geoCache[key];
}
function legMid(coords) {
  // titik tengah polyline berdasarkan panjang
  let tot = 0; const d = [];
  for (let i = 1; i < coords.length; i++) { const x = L.latLng(coords[i - 1]).distanceTo(coords[i]); d.push(x); tot += x; }
  let h = tot / 2;
  for (let i = 0; i < d.length; i++) {
    if (h <= d[i]) { const f = d[i] ? h / d[i] : 0, a = coords[i], b = coords[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; }
    h -= d[i];
  }
  return coords[0];
}

function drawRoute(route, { color = '#5b4cf0', dashed = false, badges = true, fit = true } = {}) {
  if (!route.found) return;
  const token = drawToken;
  const pts = route.path.map(p => [p.lat, p.lon]);
  route.path.forEach((p) => {
    const cls = p.role === 'origin' ? 'pin-origin' : p.role === 'destination' ? 'pin-dest' : 'pin-stop';
    if (dashed && p.role !== 'stop') return;
    L.marker([p.lat, p.lon], { icon: pin(cls, p.role === 'stop' ? 16 : 22), zIndexOffset: 500 })
      .bindPopup(() => popupHtml(S.byId[p.site_id])).addTo(overlay);
  });
  if (fit) map.fitBounds(pts, { padding: [70, 70], paddingBottomRight: [70, 170] });
  const loadingTip = L.marker(pts[0], { icon: L.divIcon({ className: '', html: '<span class="geoload"><span class="spinner"></span>memuat jalur jalan…</span>', iconSize: [0, 0] }), interactive: false }).addTo(overlay);

  return routeGeometry(route).then(g => {
    overlay.removeLayer(loadingTip);
    if (token !== drawToken) return null;           // sudah ada pencarian baru
    route.geometry = g;
    g.legs.forEach((leg, i) => {
      leg.segments.forEach(sg => {
        if (sg.kind === 'ferry') {
          L.polyline(sg.coords, { color: '#0e9fd8', weight: 3.5, dashArray: '2 8', lineCap: 'round', opacity: .95 }).addTo(overlay);
          L.marker(legMid(sg.coords), {
            icon: L.divIcon({ className: '', html: `<span class="ferrybadge" title="Penyeberangan ferry ${esc(sg.name)}">⛴ ${esc(sg.name)}</span>`, iconSize: [0, 0] }),
            zIndexOffset: 450,
          }).bindPopup(`<b>⛴ Ferry ${esc(sg.name)}</b><br>± ${sg.km} km laut, mobil naik kapal (baterai tidak terpakai).`).addTo(overlay);
          return;
        }
        if (!dashed) L.polyline(sg.coords, { color, weight: 12, opacity: .14, lineCap: 'round' }).addTo(overlay);
        L.polyline(sg.coords, { color, weight: dashed ? 3 : 4.5, opacity: dashed ? .85 : 1, dashArray: dashed || sg.source === 'estimate' ? '7 8' : null, lineCap: 'round', lineJoin: 'round' }).addTo(overlay);
      });
      if (badges) {
        const roads = leg.segments.filter(x => x.kind === 'road').sort((a, b) => b.coords.length - a.coords.length || b.km - a.km);
        const p = route.path[i + 1];
        L.marker(legMid(roads[0].coords), {
          icon: L.divIcon({ className: '', html: `<span class="legbadge${dashed ? ' alt' : ''}">${p.leg_km} km</span>`, iconSize: [0, 0] }),
          interactive: false, zIndexOffset: 400,
        }).addTo(overlay);
      }
    });
    if (fit) map.fitBounds(g.legs.flatMap(l => l.segments.flatMap(x => x.coords)), { padding: [70, 70], paddingBottomRight: [70, 170] });
    return g;
  }).catch(e => { overlay.removeLayer(loadingTip); throw e; });
}

// ----- animasi mobil berjalan di sepanjang jalan (di ruas ferry jadi kapal) -----
let carAnim = null;
function stopCar() { if (carAnim) { cancelAnimationFrame(carAnim.raf); overlay.removeLayer(carAnim.marker); carAnim = null; } }
function animateCar(route) {
  stopCar();
  if (!route.found || route.path.length < 2 || !route.geometry) return;
  const pts = [], ferry = [];
  route.geometry.legs.forEach(l => l.segments.forEach(sg => sg.coords.forEach(c => {
    const ll = L.latLng(c[0], c[1]);
    if (!pts.length || !pts[pts.length - 1].equals(ll)) { pts.push(ll); ferry.push(sg.kind === 'ferry'); }
  })));
  if (pts.length < 2) return;
  // jarak kumulatif sepanjang jalur
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i - 1].distanceTo(pts[i]));
  const total = cum[cum.length - 1];
  const at = (d) => {                          // posisi pada jarak d (binary search)
    d = Math.max(0, Math.min(total, d));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const seg = cum[hi] - cum[lo], f = seg ? (d - cum[lo]) / seg : 0, a = pts[lo], b = pts[hi];
    return { ll: L.latLng(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f), i: lo };
  };
  const paint = S.car ? CarArt.paintFor(S.car.brand) : 'white';
  const marker = L.marker(pts[0], {
    icon: L.divIcon({ className: '', html: `<div class="map-car">${CarArt.top(paint)}</div><span class="map-ship">⛴</span>`, iconSize: [22, 42], iconAnchor: [11, 21] }),
    interactive: false, zIndexOffset: 1000,
  }).addTo(overlay);
  const duration = Math.min(18000, Math.max(8000, route.path.length * 1800));
  const ease = (x) => x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;   // pelan di awal & akhir
  let start = null, ang = null;
  carAnim = { marker, raf: 0 };
  const step = (t) => {
    if (!carAnim) return;
    if (start === null) start = t;
    const cyc = (t - start) % (duration + 1500);
    const d = ease(Math.min(cyc / duration, 1)) * total;
    const { ll, i } = at(d);
    marker.setLatLng(ll);
    // arah dari titik "di belakang" ke "di depan" (±~30 px layar) -> belokan kecil jalan tidak bikin goyang
    const pxPerM = map.latLngToLayerPoint(ll).distanceTo(map.latLngToLayerPoint(at(d + 1000).ll)) / 1000 || 1e-6;
    const look = Math.min(total / 8, 30 / pxPerM);
    const pa = map.latLngToLayerPoint(at(d - look).ll), pb = map.latLngToLayerPoint(at(d + look).ll);
    if (pa.distanceTo(pb) > 2) {
      const target = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI + 90;
      if (ang === null) ang = target;
      ang += (((target - ang) % 360 + 540) % 360 - 180) * 0.12;   // putar halus, lewat sudut terpendek
    }
    const root = marker.getElement();
    if (root) {
      root.classList.toggle('on-ferry', ferry[i] && ferry[i + 1]);
      const el = root.querySelector('.map-car');
      if (el && ang !== null) el.style.transform = `rotate(${ang}deg)`;
    }
    carAnim.raf = requestAnimationFrame(step);
  };
  carAnim.raf = requestAnimationFrame(step);
}

// peringatan bila jarak jalan nyata (OSRM) melebihi lompatan aman model
function roadCheckHtml(route) {
  const g = route.geometry;
  if (!g) return '';
  const over = g.legs.map((l, i) => ({ l, p: route.path[i + 1], a: route.path[i] })).filter(x => x.l.road_km > route.max_hop_km);
  const ferries = [...new Set(g.legs.flatMap(l => l.via))];
  let h = '';
  if (ferries.length) h += `<div class="box soft ferrynote">⛴ Rute ini menyeberang pulau lewat <b>${ferries.map(esc).join(', ')}</b>. Mobil naik kapal ferry; jarak laut tidak dihitung sebagai pemakaian baterai.</div>`;
  if (over.length) h += `<div class="warn">⚠️<span>Menurut jalan sebenarnya (OSRM), ${over.map(x => `leg ke <b>${esc(x.p.name.replace(/^SPKLU\s+/i, ''))}</b> ± ${x.l.road_km} km`).join('; ')} — melebihi lompatan aman ${route.max_hop_km} km. Model graf memakai estimasi garis lurus × 1.3, jadi pertimbangkan range lebih besar.</span></div>`;
  if (g.source !== 'osrm') h += `<div class="warn">ℹ️<span>Layanan peta jalan (OSRM) tidak terjangkau, sebagian jalur digambar sebagai perkiraan (putus-putus) — tetap lewat pelabuhan ferry, tidak menyeberang laut.</span></div>`;
  return h;
}

// ----- kartu leg di bawah peta -----
function renderTray(route) {
  if (!route || !route.found) { $('tray').innerHTML = ''; return; }
  const hop = route.max_hop_km;
  $('tray').innerHTML = route.path.map((p, i) => {
    const num = p.role === 'origin' ? 'A' : p.role === 'destination' ? 'B' : i;
    const pct = p.leg_km ? Math.round(p.leg_km / hop * 100) : 0;
    const st = p.role === 'origin' ? 'Berangkat' : p.role === 'destination' ? 'Tiba' : 'Ngecas';
    return `<div class="leg" data-i="${i}">
      <div class="top"><span class="num ${p.role === 'stop' ? '' : 'o'}">${num}</span><span class="nm">${esc(p.name.replace(/^SPKLU\s+/i, ''))}</span></div>
      <div class="row"><span>Leg<b>${p.leg_km ? p.leg_km + ' km' : '–'}</b></span><span>Kumulatif<b>${fmt(p.cumulative_km)} km</b></span>
        <span style="text-align:right">${st}<b>${p.kw} kW</b></span></div>
      ${p.ferry ? `<div class="ferrychip">⛴ ${p.ferry.via.map(esc).join(' + ')}</div>` : ''}
      ${route.geometry && i > 0 ? `<div class="realkm">jalan nyata ± ${route.geometry.legs[i - 1].road_km} km</div>` : ''}
      ${p.leg_km ? `<div class="bar" title="${pct}% dari lompatan maksimum"><i style="width:${pct}%;background:${pct > 90 ? '#ff7a1a' : '#5b4cf0'}"></i></div>` : ''}
    </div>`;
  }).join('');
  document.querySelectorAll('#tray .leg').forEach(el => el.onclick = () => {
    const p = route.path[+el.dataset.i];
    document.querySelectorAll('#tray .leg').forEach(x => x.classList.toggle('active', x === el));
    map.flyTo([p.lat, p.lon], 10, { duration: .8 });
  });
}

// =====================================================================
// mobil
// =====================================================================
async function loadCars() {
  const d = await api('/cars', { range_basis: S.basis });
  S.cars = d.cars; S.carById = Object.fromEntries(d.cars.map(c => [c.car_id, c]));
  $('kCars').textContent = d.count; $('mCars').textContent = d.count; $('carCount').textContent = `${d.count} varian`;
  const brands = [...new Set(d.cars.map(c => c.brand))].sort();
  for (const id of ['brandSel', 'gBrand', 'gcBrand']) {
    const cur = $(id).value;
    $(id).innerHTML = `<option value="">${id === 'brandSel' ? 'Merek' : 'Semua merek'}</option>` + brands.map(b => `<option>${esc(b)}</option>`).join('');
    $(id).value = cur;
  }
  const opts = brands.map(b => `<optgroup label="${esc(b)}">${d.cars.filter(c => c.brand === b).map(c =>
    `<option value="${c.car_id}">${esc(c.model + ' ' + c.variant)} · ${c.range_used_km} km</option>`).join('')}</optgroup>`).join('');
  const cc = $('critCar').value; $('critCar').innerHTML = '<option value="">—</option>' + opts; $('critCar').value = cc;
  fillCarSel();
  if (S.car) S.car = S.carById[S.car.car_id];
  renderCar(false);
  renderGarage({ reveal: true });
}
function fillCarSel() {
  const b = $('brandSel').value, cur = $('carSel').value;
  const list = S.cars.filter(c => !b || c.brand === b);
  $('carSel').innerHTML = '<option value="">Pilih mobil…</option>' + list.map(c =>
    `<option value="${c.car_id}">${esc((b ? '' : c.brand + ' ') + c.model + ' ' + c.variant)}</option>`).join('');
  $('carSel').value = list.some(c => c.car_id === cur) ? cur : '';
}
function renderCar(animate = true) {
  const c = S.car, stage = $('carStage');
  const manual = !c;
  $('manualChk').checked = manual;
  $('rangeIn').disabled = !manual;
  // mobil lama melaju keluar, mobil baru masuk lalu mengerem; jalan ikut melambat saat range manual
  Motion.stage(stage, CarArt.side(c ? c.body_type : 'Hatchback', c ? CarArt.paintFor(c.brand) : 'silver', { drive: true }),
    { idle: manual, animate });
  if (c) {
    $('rangeIn').value = c.range_used_km;
    $('carTitle').textContent = `${c.brand} ${c.model}`;
    $('carSub').textContent = `${c.variant} · ${c.range_claimed_km} km ${c.range_standard} → ${c.range_used_km} km`;
    $('carWarn').innerHTML = warnHtml(c.warnings) + (c.source_url ? `<div class="muted" style="margin-top:6px">Baterai ${c.battery_kwh ? c.battery_kwh + ' kWh' : '–'} · DC ${c.dc_fast_charging}${c.dc_connector ? ' (' + c.dc_connector + ')' : ''} · <a href="${esc(c.source_url)}" target="_blank">sumber</a></div>` : '');
  } else {
    $('carTitle').textContent = 'Range manual';
    $('carSub').textContent = `${$('rangeIn').value} km`;
    $('carWarn').innerHTML = '';
  }
  updateHopFact();
}
function updateHopFact() {
  const r = S.car ? S.car.range_used_km : +$('rangeIn').value;
  $('fHop').textContent = `hop ≤ ${Math.round(r * 0.8)} km`;
}
window.useCar = (id) => {
  S.car = S.carById[id] || null;
  $('brandSel').value = S.car ? S.car.brand : '';
  fillCarSel();
  $('carSel').value = S.car ? S.car.car_id : '';
  renderCar(true);
  renderGarage();
  Motion.rev(document.querySelector(`.carcard[data-id="${id}"] svg.car-side`), 0.7);   // kartu yang dipilih "ngegas"
  setSection('route');
};
$('brandSel').onchange = fillCarSel;
$('carSel').onchange = () => useCar($('carSel').value);
$('manualChk').onchange = () => { if ($('manualChk').checked) { S.car = null; $('carSel').value = ''; renderCar(true); renderGarage(); } else $('manualChk').checked = !S.car; };
$('rangeIn').oninput = () => { if (!S.car) { $('carSub').textContent = `${$('rangeIn').value} km`; updateHopFact(); } };
document.querySelectorAll('#basisSeg button').forEach(b => b.onclick = async () => {
  document.querySelectorAll('#basisSeg button').forEach(x => x.classList.toggle('active', x === b));
  S.basis = b.dataset.v; await loadCars();
});

// garasi
let bodyFilter = '';
function renderGarage(opts = {}) {
  const br = $('gBrand').value, q = $('gSearch').value.toLowerCase();
  // tombol tipe bodi hanya untuk tipe yang dimiliki merek terpilih
  const bodies = [...new Set(S.cars.filter(c => !br || c.brand === br).map(c => c.body_type))].sort();
  if (bodyFilter && !bodies.includes(bodyFilter)) bodyFilter = '';      // filter lama tidak berlaku untuk merek ini
  const chips = bodies.length > 1 ? ['', ...bodies] : bodies;            // satu tipe saja -> tanpa "Semua"
  const activeB = bodies.length === 1 ? bodies[0] : bodyFilter;
  $('gBody').innerHTML = chips.map(b => `<button data-b="${esc(b)}" class="${b === activeB ? 'active' : ''}">${b || 'Semua'}</button>`).join('');
  document.querySelectorAll('#gBody button').forEach(x => x.onclick = () => { bodyFilter = x.dataset.b; renderGarage({ reveal: true }); });
  const list = S.cars.filter(c => (!br || c.brand === br) && (!bodyFilter || c.body_type === bodyFilter) && (!q || c.label.toLowerCase().includes(q)));
  $('garage').innerHTML = list.map(c => `<div class="carcard${S.car && S.car.car_id === c.car_id ? ' sel' : ''}" data-id="${c.car_id}" onclick="useCar('${c.car_id}')">
      <span class="dc ${c.dc_fast_charging === 'no' ? 'no' : c.dc_fast_charging === 'unknown' ? 'unk' : ''}">${c.dc_fast_charging === 'yes' ? 'DC ' + (c.dc_connector || '') : c.dc_fast_charging === 'no' ? 'AC saja' : 'DC ?'}</span>
      ${CarArt.side(c.body_type, CarArt.paintFor(c.brand))}
      <div class="n">${esc(c.brand)} ${esc(c.model)}</div><div class="v">${esc(c.variant)} · ${esc(c.body_type)}</div>
      <div class="rg"><span class="muted">${c.range_claimed_km} km ${c.range_standard}</span><b>${c.range_used_km} km</b></div></div>`).join('')
    || '<div class="muted">Tidak ada mobil yang cocok.</div>';
  if (opts.reveal) Motion.reveal($('garage').querySelectorAll('.carcard'), { stagger: 45, y: 10, max: 10, roll: true });
}
$('gBrand').onchange = () => renderGarage({ reveal: true });
$('gSearch').oninput = renderGarage;

// =====================================================================
// rute
// =====================================================================
function routeParams() {
  const p = { from: parseId('fromIn'), to: parseId('toIn'), range_basis: S.basis };
  if (S.car) p.car_id = S.car.car_id; else p.range_km = +$('rangeIn').value;
  return p;
}
function setFacts(r) {
  $('fKm').textContent = r && r.found ? `${fmt(r.total_km)} km` : '– km';
  $('fStops').textContent = r && r.found ? `${r.stops}× berhenti` : 'tidak ada rute';
  if (r) $('fHop').textContent = `hop ≤ ${r.max_hop_km} km`;
}
const OV = { auto: 'ovAuto', dijkstra: 'ovDijkstra', cypher: 'ovCypher' };
function setOv(algo, r) { $(OV[algo]).textContent = r.found ? `${r.stops}×` : '✕'; $(OV[algo]).title = r.found ? `${fmt(r.total_km)} km` : 'tidak ada rute'; }
document.querySelectorAll('#algoTrio .opt').forEach(o => o.onclick = () => {
  document.querySelectorAll('#algoTrio .opt').forEach(x => x.classList.toggle('active', x === o));
  S.algo = o.dataset.algo;
  if (S.lastRoute) go();
});

function routeSummary(r, title) {
  if (!r.found) return `<div class="err">${esc(r.message)}</div>`;
  const longest = Math.max(...r.path.map(p => p.leg_km || 0));
  return `<div class="box"><div class="muted">${title}${r.car ? ' · ' + esc(r.car.name) : ''}</div>
    <div class="big">${r.stops}× berhenti · ${fmt(r.total_km)} km</div>
    <div class="muted">range ${r.range_km} km · lompatan maks ${r.max_hop_km} km · leg terpanjang ${longest} km · engine ${r.engine}</div></div>`;
}

async function go() {
  const btn = $('goBtn');
  try {
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Menghitung rute…';
    if (S.mode !== 'map') setMode('map');
    const p = routeParams();
    const r = S.algo === 'dijkstra' ? await api('/routes/shortest-distance', p)
      : await api('/routes/fewest-stops', { ...p, method: S.algo === 'cypher' ? 'cypher' : 'auto' });
    S.lastRoute = r;
    resetBase();
    const tok = ++drawToken;
    const geo = drawRoute(r);
    renderTray(r);
    setFacts(r); setOv(S.algo, r);
    $('routeEngine').textContent = r.engine;
    const summary = () => warnHtml(r.warnings) + routeSummary(r, { auto: 'Hemat berhenti', dijkstra: 'Jarak terpendek', cypher: 'Cypher shortestPath' }[S.algo]);
    $('routeOut').innerHTML = summary();
    if (geo) geo.then(g => { if (!g || tok !== drawToken) return; animateCar(r); renderTray(r); $('routeOut').innerHTML = roadCheckHtml(r) + summary(); })
      .catch(e => { $('routeOut').innerHTML = errHtml('Gagal memuat jalur jalan: ' + e.message) + summary(); });
  } catch (e) { $('routeOut').innerHTML = errHtml(e); }
  finally { btn.disabled = false; btn.textContent = 'Cari rute'; }
}
$('goBtn').onclick = go;

$('cmpBtn').onclick = async () => {
  try {
    setMode('map');
    $('routeOut').innerHTML = loading('Membandingkan dua algoritma…');
    const r = await api('/routes/compare', routeParams());
    resetBase();
    const tok = ++drawToken;
    drawRoute(r.shortest_distance, { color: '#e5484d', dashed: true, fit: false })?.catch(() => {});
    const geo = drawRoute(r.fewest_stops);
    renderTray(r.fewest_stops);
    if (geo) geo.then(g => { if (g && tok === drawToken) { animateCar(r.fewest_stops); renderTray(r.fewest_stops); } });
    setFacts(r.fewest_stops); setOv('auto', r.fewest_stops); setOv('dijkstra', r.shortest_distance);
    S.lastRoute = r.fewest_stops;
    const d = r.difference;
    $('routeOut').innerHTML = warnHtml(r.warnings) + (d ? `<div class="box soft">Rute hemat berhenti <b>+${d.extra_km_for_fewest_stops} km</b>
      tetapi <b>${d.stops_saved}× lebih sedikit</b> berhenti dibanding rute terpendek.
      <div class="muted" style="margin-top:4px"><span class="dot" style="background:#5b4cf0"></span>hemat berhenti
      <span class="dot" style="background:#e5484d;margin-left:8px"></span>jarak terpendek (putus-putus)</div></div>` : '') +
      routeSummary(r.fewest_stops, 'Hemat berhenti') + routeSummary(r.shortest_distance, 'Jarak terpendek (Dijkstra)');
  } catch (e) { $('routeOut').innerHTML = errHtml(e); }
};

async function showRouteGraph(quiet = false, fromForm = false) {
  try {
    setMode('graph');
    $('graphInfo').innerHTML = '<span class="spinner"></span>Memuat graf rute dari Neo4j…';
    const r = fromForm ? null : S.lastRoute;
    const params = r && r.found
      ? { from: r.path[0].site_id, to: r.path[r.path.length - 1].site_id, range_km: r.range_km, range_basis: S.basis }
      : routeParams();
    const g = await api('/graph/route', { ...params, context: 3, algorithm: r?.algorithm === 'dijkstra' ? 'dijkstra' : 'fewest_stops' });
    renderGraph(g, { key: r ? routeKey(r) : 'form',
      title: g.meta.found ? `Rute · ${g.meta.stops}× berhenti · ${fmt(g.meta.total_km)} km · range ${g.meta.range_km} km` : esc(g.meta.message),
      legend: `<span class="dot" style="background:${NEO.path}"></span>SPKLU singgah <span class="dot" style="background:#1f4e79"></span>asal/tujuan
        <span class="dot" style="background:${NEO.Station}"></span>alternatif terdekat`,
    });
    if (!quiet) $('routeOut').innerHTML = warnHtml(g.meta.car?.warnings) + `<div class="box soft muted">Graf rute: garis tebal = jalur, node biru = 3 SPKLU alternatif terdekat per titik. Klik dua kali node untuk membuka tetangganya.</div>`;
  } catch (e) { $('graphInfo').innerHTML = errHtml(e); if (!quiet) $('routeOut').innerHTML = errHtml(e); }
}
$('rgraphBtn').onclick = () => showRouteGraph(false, true);

$('sweepBtn').onclick = async () => {
  try {
    const p = routeParams();
    $('routeOut').innerHTML = loading('Menghitung untuk berbagai range…');
    const r = await api('/routes/range-sweep', { from: p.from, to: p.to });
    const max = Math.max(...r.results.map(x => x.stops || 0), 1);
    $('routeOut').innerHTML = `<div class="box"><div class="muted">Range vs jumlah berhenti (RQ2)</div>
      <div class="big">${r.min_feasible_range_km ? 'min. ' + r.min_feasible_range_km + ' km' : 'tidak bisa'}</div>
      <table><tr><th>Range</th><th>Berhenti</th><th class="num">Total</th></tr>
      ${r.results.map(x => `<tr class="click" onclick="useRange(${x.range_km})"><td>${x.range_km} km</td>
        <td>${x.found ? `${x.stops}×<div class="bar"><i style="width:${x.stops / max * 100}%"></i></div>` : '<span style="color:#e5484d">tidak bisa</span>'}</td>
        <td class="num">${x.found ? fmt(x.total_km) + ' km' : '–'}</td></tr>`).join('')}</table>
      <div class="muted">klik baris untuk menggambar rutenya</div></div>`;
  } catch (e) { $('routeOut').innerHTML = errHtml(e); }
};
window.useRange = (km) => { S.car = null; $('carSel').value = ''; $('rangeIn').value = km; renderCar(false); renderGarage(); return go(); };

$('feasBtn').onclick = async () => {
  try {
    const p = routeParams();
    $('routeOut').innerHTML = loading('Mengecek semua mobil…');
    const r = await api('/routes/feasible-cars', { from: p.from, to: p.to, range_basis: S.basis });
    $('routeOut').innerHTML = `<div class="box"><div class="muted">Mobil yang bisa menempuh rute ini</div>
      <div class="big">${r.cars_feasible} / ${r.cars_checked} mobil</div>
      <div class="muted">range minimum ${r.min_range_needed_km ?? '–'} km · mobil tanpa DC tidak dihitung</div></div>
      <div class="list">${r.cars.map(c => { const car = S.carById[c.car_id] || {}; return `<div class="li" onclick="useCar('${c.car_id}');go()">
        <span style="width:58px;flex:none">${CarArt.side(car.body_type, CarArt.paintFor(c.brand))}</span>
        <div><div class="t">${esc(c.name)}</div><div class="s">${c.range_used_km} km${c.warnings.length ? ' · ⚠ ' + esc(c.warnings[0].slice(0, 40)) + '…' : ''}</div></div>
        <span class="r" style="color:${c.feasible ? 'inherit' : '#e5484d'}">${c.feasible ? c.stops + '×' : 'tidak bisa'}<small>${c.feasible ? fmt(c.total_km) + ' km' : ''}</small></span></div>`; }).join('')}</div>`;
  } catch (e) { $('routeOut').innerHTML = errHtml(e); }
};

$('swapBtn').onclick = () => { const a = $('fromIn').value; $('fromIn').value = $('toIn').value; $('toIn').value = a; };
$('locateBtn').onclick = () => {
  if (!navigator.geolocation) return ($('routeOut').innerHTML = errHtml('Browser tidak mendukung geolokasi'));
  $('routeOut').innerHTML = loading('Mencari SPKLU terdekat dari lokasimu…');
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try {
      const r = await api('/stations/nearest', { lat: pos.coords.latitude, lon: pos.coords.longitude, limit: 1 });
      const s = r.stations[0]; setFrom(s.site_id);
      map.flyTo([s.lat, s.lon], 12);
      $('routeOut').innerHTML = `<div class="box soft">SPKLU terdekat: <b>${esc(s.name)}</b> (${s.straight_line_km} km garis lurus)</div>`;
    } catch (e) { $('routeOut').innerHTML = errHtml(e); }
  }, (e) => { $('routeOut').innerHTML = errHtml('Izin lokasi ditolak browser. Ketik nama SPKLU / kota di kolom Titik asal saja ya.'); });
};

function renderSaved() {
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6"/></svg>';
  $('savedList').innerHTML = S.cities.map(c => `<div class="li"><span class="ic">${icon}</span>
    <div><div class="t">${esc(c.label)}</div><div class="s">${esc(c.name.replace(/^SPKLU\s+/i, ''))}</div></div>
    <span class="r"><button class="mini" onclick="setFrom(${c.site_id})">Asal</button> <button class="mini" onclick="setTo(${c.site_id})">Tujuan</button></span></div>`).join('');
  $('cityChips').innerHTML = S.cities.map(c => `<button class="chip" data-id="${c.site_id}" title="klik = tujuan, shift+klik = asal">${esc(c.label)}</button>`).join('');
  document.querySelectorAll('#cityChips .chip').forEach(b => b.onclick = (e) => {
    const id = +b.dataset.id;
    (e.shiftKey ? setFrom : setTo)(id);
    setSection('route');
    if (S.mode === 'map') map.flyTo([S.byId[id].lat, S.byId[id].lon], 11, { duration: .8 });
  });
}

// =====================================================================
// titik rawan & komponen
// =====================================================================
let scope = 'main', lastCrit = null;
const SCOPE_HINT = {
  main: 'Hanya SPKLU di jaringan terbesar (Jawa–Bali–Sumatra). Berlaku untuk <b>Cari titik rawan</b> dan <b>Tabel per range</b>.',
  all: 'Juga SPKLU di jaringan lain yang terpisah (mis. Sulawesi, Sumatra utara pada range kecil). Berlaku untuk <b>Cari titik rawan</b> dan <b>Tabel per range</b>.',
};
const scopeName = () => scope === 'main' ? 'jaringan utama' : 'semua komponen';
document.querySelectorAll('#scopeSeg button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#scopeSeg button').forEach(x => x.classList.toggle('active', x === b)); scope = b.dataset.v;
  $('scopeHint').innerHTML = SCOPE_HINT[scope];
  if (lastCrit === 'crit') $('critBtn').click();          // hasil langsung ikut cakupan baru
  else if (lastCrit === 'sweep') $('critSweepBtn').click();
});
// mobil <-> range saling terhubung: pilih mobil -> range terisi otomatis; ketik range -> mobil dikosongkan
$('critCar').addEventListener('change', () => {
  const c = S.carById?.[$('critCar').value];
  if (!c) return;
  $('critRange').value = c.range_used_km;
  $('critRange').classList.remove('flash'); void $('critRange').offsetWidth; $('critRange').classList.add('flash');
  if (lastCrit === 'crit') $('critBtn').click();               // hasil langsung ikut mobil baru
});
$('critRange').addEventListener('input', () => { if ($('critCar').value) $('critCar').value = ''; });
function critParams(range) {
  if (range) return { range_km: range };
  return $('critCar').value ? { car_id: $('critCar').value } : { range_km: +$('critRange').value };
}
window.removal = async (siteId, range) => {
  if (S.mode === 'graph') return removalGraph(siteId, range);
  try {
    setSection('critical');
    resetBase(); renderTray(null);
    const r = await api('/analysis/removal-impact', { site_id: siteId, ...critParams(range) });
    const cut = new Set(r.disconnected_stations.map(s => s.site_id));
    S.stations.forEach(s => S.markers[s.site_id].setStyle(cut.has(s.site_id)
      ? { fillColor: '#ff7a1a', radius: 6, fillOpacity: 1 } : { fillColor: '#cfd5df', radius: 3, fillOpacity: .7 }));
    const rm = r.removed;
    L.marker([rm.lat, rm.lon], { icon: L.divIcon({ className: '', html: '<span class="xmark">✕</span>', iconSize: [20, 20], iconAnchor: [9, 16] }), zIndexOffset: 900 }).addTo(overlay);
    map.fitBounds([[rm.lat, rm.lon], ...r.disconnected_stations.map(s => [s.lat, s.lon])], { padding: [60, 60], maxZoom: 8 });
    $('critOut').innerHTML = removalCard(r);
  } catch (e) { $('critOut').innerHTML = errHtml(e); }
};
function removalCard(r) {
  return `<div class="box"><div class="muted">Uji hapus · range ${r.range_km} km</div><div class="t" style="font-weight:700">${esc(r.removed.name)}</div>
    <div class="big" style="color:${r.disconnected_count ? '#e5484d' : '#16a34a'}">${r.disconnected_count} SPKLU terputus</div>
    <div class="muted">Komponen terbesar ${r.largest_component_before} → ${r.largest_component_after}</div>
    <table>${Object.entries(r.affected_provinces).map(([p, n]) => `<tr><td>${esc(p)}</td><td class="num">${n}</td></tr>`).join('')}</table></div>`;
}
$('critBtn').onclick = async () => {
  try {
    setMode('map'); resetBase(); renderTray(null);
    $('critOut').innerHTML = loading('Menguji hapus setiap kandidat…');
    lastCrit = 'crit';
    const r = await api('/analysis/critical-points', { ...critParams(), scope });
    r.critical_points.forEach(c => S.markers[c.site_id].setStyle({ fillColor: '#e5484d', radius: 10, fillOpacity: .95 }));
    $('critOut').innerHTML = warnHtml(r.car?.warnings) + `<div class="box"><div class="muted">${esc(r.method)} · ${r.candidates_tested} kandidat · komponen terbesar ${r.largest_component}</div>
      <div class="big">${r.critical_points.length} titik rawan</div><div class="muted">range ${r.range_km} km${r.car ? ' · ' + esc(r.car.name) : ''} · cakupan <b>${scopeName()}</b></div></div>
      <div class="list">${r.critical_points.map(c => `<div class="li" onclick="removal(${c.site_id}, ${r.range_km})">
        <span class="ic" style="background:#fdecec;color:#e5484d">⚠</span>
        <div><div class="t">${esc(c.name)}</div><div class="s">${esc(c.province)}</div></div>
        <span class="r">${c.disconnected_count}<small>terputus</small></span></div>`).join('') || '<div class="muted">Tidak ada titik rawan.</div>'}</div>`;
  } catch (e) { $('critOut').innerHTML = errHtml(e); }
};
$('betwBtn').onclick = async () => {
  try {
    setMode('map'); resetBase(); renderTray(null);
    lastCrit = null;
    const r = await api('/analysis/betweenness', { ...critParams(), limit: 10 });
    const max = r.top[0]?.score_normalized || 1;
    r.top.forEach(t => S.markers[t.site_id].setStyle({ fillColor: '#5b4cf0', radius: 4 + 10 * t.score_normalized / max, fillOpacity: .9 }));
    const t0 = r.top[0];
    const pairs = t0 ? (t0.component_pairs ?? (t0.score_normalized ? Math.round(t0.score / t0.score_normalized) : null)) : null;
    const info = t0 ? `<div class="infobox" id="betwInfo" hidden>
        <b>Apa arti angkanya?</b> Bagian dari semua pasangan SPKLU di jaringan yang rute terpendeknya <b>melewati</b> SPKLU ini (0 = tidak pernah dilewati, 1 = semua rute lewat sini).
        <div class="ex">Contoh: ${esc(t0.name.replace(/^SPKLU\s+(PLN\s+)?/i, ''))} dilewati ±${fmt(Math.round(t0.score))} dari ${pairs ? fmt(pairs) : '–'} pasangan
        → ${fmt(Math.round(t0.score))} ÷ ${pairs ? fmt(pairs) : '–'} ≈ <b>${t0.score_normalized.toFixed(3)}</b> (≈ ${(t0.score_normalized * 100).toFixed(1)}%).</div>
        <div class="muted">Dihitung Neo4j GDS <code>gds.betweenness</code>. Skor tinggi = sering dilewati, <b>belum tentu rawan</b>: klik baris untuk uji hapus.</div>
      </div>` : '';
    $('critOut').innerHTML = `<div class="box"><div class="muted">Top betweenness · range ${r.range_km} km · ${r.engine} · seluruh graf (tidak dipengaruhi cakupan)
        <button class="info-btn" title="Apa arti angka ini?" onclick="const b=$('betwInfo');b.hidden=!b.hidden;this.classList.toggle('on',!b.hidden)">i</button></div>${info}
      <table>${r.top.map(t => `<tr class="click" onclick="removal(${t.site_id}, ${r.range_km})"><td>${t.rank}</td>
        <td>${esc(t.name)}<div class="bar"><i style="width:${t.score_normalized / max * 100}%"></i></div></td>
        <td class="num">${t.score_normalized.toFixed(3)}</td></tr>`).join('')}</table></div>`;
  } catch (e) { $('critOut').innerHTML = errHtml(e); }
};
$('critSweepBtn').onclick = async () => {
  try {
    $('critOut').innerHTML = loading('Menghitung semua range… (±20 detik pertama kali)');
    lastCrit = 'sweep';
    const r = await api('/analysis/critical-points/sweep', { scope });
    $('critOut').innerHTML = `<div class="box"><div class="muted">Titik rawan per range · cakupan <b>${scopeName()}</b></div>
      <table><tr><th>Range</th><th class="num">Komp.</th><th>Titik rawan</th></tr>
      ${r.results.map(x => `<tr><td>${x.range_km}</td><td class="num">${x.largest_component}</td>
        <td>${x.critical_points.map(c => `<a href="#" onclick="removal(${c.site_id}, ${x.range_km});return false">${esc(c.name.replace(/^SPKLU\s+(PLN\s+)?/i, ''))}</a> (${c.disconnected_count})`).join(', ') || 'Tidak ada'}</td></tr>`).join('')}
      </table></div>`;
  } catch (e) { $('critOut').innerHTML = errHtml(e); }
};

let compMap = {};
window.focusComp = (id, el) => {
  const pts = [];
  S.stations.forEach(s => {
    const c = compMap[s.site_id], on = c === id, m = S.markers[s.site_id];
    m.setStyle(on ? { fillColor: PALETTE[c] || '#cfd5df', radius: 7, fillOpacity: 1 }
                  : { fillColor: c < PALETTE.length ? PALETTE[c] : '#cfd5df', radius: 3, fillOpacity: .3 });
    if (on) { m.bringToFront(); pts.push(m.getLatLng()); }
  });
  document.querySelectorAll('#compOut .li').forEach(x => x.classList.toggle('active', x === el));
  if (pts.length) map.flyToBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 9, duration: .8 });
};
const PALETTE = ['#5b4cf0', '#ff7a1a', '#16a34a', '#e5484d', '#0ea5e9', '#a855f7', '#f59e0b', '#14b8a6', '#ec4899', '#64748b'];
$('compBtn').onclick = async () => {
  try {
    setMode('map'); resetBase(); renderTray(null);
    const range = +$('compRange').value;
    const r = await api('/analysis/components', { range_km: range, top: 10, include_station_map: true });
    compMap = r.station_component; $('compHint').style.display = '';
    S.stations.forEach(s => {
      const c = r.station_component[s.site_id];
      S.markers[s.site_id].setStyle({ fillColor: c < PALETTE.length ? PALETTE[c] : '#cfd5df', radius: c === 0 ? 4 : 6, fillOpacity: .95 });
    });
    $('compOut').innerHTML = `<div class="box"><div class="muted">Range ${range} km · ${r.engine}</div>
      <div class="big">${r.component_count} komponen</div><div class="muted">terbesar ${r.largest_component} SPKLU · terisolasi ${r.isolated_stations}</div></div>
      <div class="list">${r.components.map(c => `<div class="li" title="Zoom ke komponen ini" onclick="focusComp(${c.component}, this)"><span class="ic" style="background:${PALETTE[c.component] || '#cfd5df'}"></span>
        <div><div class="t">${c.size} SPKLU</div><div class="s">${esc(c.provinces.slice(0, 3).join(', '))}</div></div></div>`).join('')}</div>`;
  } catch (e) { $('compOut').innerHTML = errHtml(e); }
};

// =====================================================================
// graf (ala Neo4j Browser)
// =====================================================================
const NEO = { Station: '#4C8EDA', Car: '#F79767', Brand: '#57C7E3', other: '#A5ABB6', path: '#FFC454', critical: '#F16667', removed: '#F16667', disconnected: '#F79767', center: '#8DCC93' };
let network = null;
function shade(hex) { const v = parseInt(hex.slice(1), 16); return `rgb(${(v >> 16) * .72 | 0},${((v >> 8) & 255) * .72 | 0},${(v & 255) * .72 | 0})`; }
function shortCap(n) { const c = String(n.caption || n.id).replace(/^SPKLU\s+(PLN\s+)?/i, ''); return c.length > 26 ? c.slice(0, 24) + '…' : c; }
function nodeStyle(n, o) {
  const f = n.flags || {}, lbl = n.labels[0] || 'other';
  let color = NEO[lbl] || NEO.other, size = 18, border = null;
  if (lbl === 'Station') {
    size = 12 + Math.min((n.properties.kw || 25) / 25, 8) * 2;
    if (f.role === 'origin' || f.role === 'destination') { color = '#1f4e79'; size = 26; }
    else if (f.in_path) { color = NEO.path; size = 22; }
    if (f.role === 'center') { color = NEO.center; size = 28; }
    if (f.status === 'removed') { color = NEO.removed; size = 30; border = '#8b0000'; }
    if (f.status === 'disconnected') color = NEO.disconnected;
    if (f.status === 'neighbor') color = NEO.Station;
    if (f.critical) { color = NEO.critical; size = 20 + Math.min(f.critical / 5, 14); border = '#8b0000'; }
    else if (f.betweenness_rank) border = '#c92a2a';
  }
  if (lbl === 'Brand') size = 30;
  if (lbl === 'Car' && f.dc_fast_charging === 'no') border = '#c92a2a';
  if (o.schema) size = 40;
  const node = {
    id: n.id, label: o.schema ? `${n.caption}\n(${fmt(n.properties.count)})` : shortCap(n),
    color: { background: color, border: border || shade(color), highlight: { background: color, border: '#000' } },
    borderWidth: border ? 3 : 1.5, size, shape: 'dot', font: { size: 11, color: '#1d2230', strokeWidth: 3, strokeColor: '#fff', face: 'Plus Jakarta Sans' },
  };
  if (o.geo && n.properties.lat != null) Object.assign(node, { x: (n.properties.lon - 100) * 140, y: -n.properties.lat * 140, fixed: true, physics: false });
  return node;
}
function edgeStyle(e, n, o) {
  const f = e.flags || {};
  const showLabel = o.schema || (n <= 120 && e.type === 'REACHABLE');
  let color = '#A5ABB6', width = 1;
  if (f.in_path) { color = '#5b4cf0'; width = 4; }
  if (f.via_removed) { color = '#F16667'; width = 2; }
  return {
    id: e.id, from: e.from, to: e.to, width,
    label: o.schema ? `${e.type}\n(${fmt(e.properties.count)})` : (showLabel && e.properties.km != null ? `${e.properties.km} km` : undefined),
    color: { color, highlight: '#1d2230', opacity: f.in_path === false ? .5 : .85 },
    arrows: (e.type === 'MADE_BY' || o.schema || o.cypher) ? { to: { enabled: true, scaleFactor: .5 } } : undefined,
    font: { size: o.schema ? 13 : 9, color: '#52606d', strokeWidth: 3, strokeColor: '#fff', align: 'middle' },
    smooth: o.schema ? { type: 'curvedCW', roundness: .4 } : false,
  };
}
function renderGraph(g, o = {}) {
  setMode('graph');
  S.graphKey = o.key || 'other';
  S.graphData = g;
  const nodes = new vis.DataSet(g.nodes.map(n => nodeStyle(n, o)));
  const edges = new vis.DataSet(g.edges.map(e => edgeStyle(e, g.edges.length, o)));
  if (network) network.destroy();
  network = new vis.Network($('graph'), { nodes, edges }, {
    physics: o.geo ? false : { solver: 'forceAtlas2Based', stabilization: { iterations: g.nodes.length > 150 ? 250 : 150 },
      forceAtlas2Based: { gravitationalConstant: o.schema ? -60 : -90, springLength: o.schema ? 220 : 130, springConstant: .06, avoidOverlap: .6 } },
    interaction: { hover: true, multiselect: true },
  });
  network.on('click', (p) => {
    if (p.nodes.length) inspectNode(g.nodes.find(n => n.id === p.nodes[0]));
    else if (p.edges.length) inspectEdge(g.edges.find(e => e.id === p.edges[0]));
    else $('inspector').style.display = 'none';
  });
  network.on('doubleClick', (p) => {
    const n = g.nodes.find(x => x.id === p.nodes[0]);
    if (n && n.labels[0] === 'Station') egoGraph(n.properties.site_id, g.meta.range_km);
  });
  network.once('stabilizationIterationsDone', () => network.fit({ animation: { duration: 400 } }));
  if (o.geo) setTimeout(() => network.fit(), 50);
  const labels = {}, rels = {};
  const cnt = (x) => o.schema ? (x.properties.count || 0) : 1;   // skema: jumlah asli di database
  g.nodes.forEach(n => labels[n.labels[0]] = (labels[n.labels[0]] || 0) + cnt(n));
  g.edges.forEach(e => rels[e.type] = (rels[e.type] || 0) + cnt(e));
  $('graphInfo').innerHTML = `${o.title ? `<b>${o.title}</b><br>` : ''}
    ${Object.entries(labels).map(([l, c]) => `<button class="pill click" title="Lihat semua node :${l}" onclick="pillList('node','${l}')" style="background:${NEO[l] || NEO.other}">${l} (${fmt(c)})</button>`).join('')}
    ${Object.entries(rels).map(([t, c]) => `<button class="pill click" title="Lihat semua relasi :${t}" onclick="pillList('rel','${t}')" style="background:#7d8594">${t} (${fmt(c)})</button>`).join('')}
    ${g.meta.truncated ? '<br><span style="color:#e5484d">relasi dipotong (max_edges)</span>' : ''}`;
  $('graphLegend').innerHTML = o.legend || `<span class="dot" style="background:${NEO.Station}"></span>Station
    <span class="dot" style="background:${NEO.Car}"></span>Car <span class="dot" style="background:${NEO.Brand}"></span>Brand`;
}
// klik badge label/relasi -> tabel (ala tab "Table" di Neo4j Browser)
window.pillList = (kind, name) => {
  const g = S.graphData; if (!g || !network) return;
  if (g.meta.view === 'schema') {
    const item = kind === 'node' ? g.nodes.find(n => n.id === name) : g.edges.find(e => e.id === name);
    if (!item) return;
    if (kind === 'node') network.selectNodes([item.id]); else network.setSelection({ nodes: [item.from, item.to], edges: [item.id] });
    $('inspector').innerHTML = `<div class="head" style="background:${kind === 'node' ? (NEO[name] || NEO.other) : '#7d8594'}"><span>:${name} · ${fmt(item.properties.count)} ${kind === 'node' ? 'node' : 'relasi'}</span>
      <button onclick="$('inspector').style.display='none'">×</button></div>
      <div class="muted" style="padding:6px 12px 0">Properti yang disimpan:</div>
      <table class="plist">${item.properties.keys.map(k => `<tr><td><code>${esc(k)}</code></td></tr>`).join('') || '<tr><td class="muted">tanpa properti</td></tr>'}</table>`;
    $('inspector').style.display = 'block';
    return;
  }
  const byId = Object.fromEntries(g.nodes.map(n => [n.id, n]));
  const cap = (n) => esc(n ? shortCap(n) : '?');
  let rows, head;
  if (kind === 'node') {
    const list = g.nodes.filter(n => n.labels[0] === name)
      .sort((a, b) => String(a.caption).localeCompare(String(b.caption)));
    head = `:${name} · ${list.length} node`;
    rows = list.map(n => `<tr class="click" onclick="focusGraph('n','${n.id}')"><td>${cap(n)}</td>
      <td class="num">${n.properties.kw != null ? n.properties.kw + ' kW' : esc(n.properties.province || n.properties.brand || '')}</td></tr>`).join('');
  } else {
    const list = g.edges.filter(e => e.type === name)
      .sort((a, b) => (b.properties.km ?? 0) - (a.properties.km ?? 0));
    head = `:${name} · ${list.length} relasi`;
    rows = list.map(e => `<tr class="click" onclick="focusGraph('e','${e.id}')"><td>${cap(byId[e.from])} — ${cap(byId[e.to])}</td>
      <td class="num">${e.properties.km != null ? e.properties.km + ' km' : ''}</td></tr>`).join('');
  }
  const color = kind === 'node' ? (NEO[name] || NEO.other) : '#7d8594';
  $('inspector').innerHTML = `<div class="head" style="background:${color}"><span>${head}</span>
    <button onclick="$('inspector').style.display='none'">×</button></div>
    <div class="muted" style="padding:6px 12px 0">${kind === 'rel' ? 'Urut dari km terjauh. ' : ''}Klik baris untuk menyorot di graf.</div><table class="plist">${rows}</table>`;
  $('inspector').style.display = 'block';
};
window.focusGraph = (t, id) => {
  if (!network) return;
  const g = S.graphData, key = isNaN(id) ? id : (g.nodes.some(n => n.id === id) || g.edges.some(e => e.id === id) ? id : +id);
  if (t === 'n') {
    network.selectNodes([key]);
    network.focus(key, { scale: 1.4, animation: { duration: 500 } });
  } else {
    const e = g.edges.find(x => String(x.id) === String(id)); if (!e) return;
    network.setSelection({ nodes: [e.from, e.to], edges: [e.id] }, { highlightEdges: false });
    network.fit({ nodes: [e.from, e.to], animation: { duration: 500 }, maxZoomLevel: 1.6 });
  }
};
function inspectNode(n) {
  if (!n) return;
  const color = NEO[n.labels[0]] || NEO.other, p = n.properties;
  $('inspector').innerHTML = `<div class="head" style="background:${color}"><span>:${n.labels.join(':')} · ${esc(n.caption)}</span>
    <button onclick="$('inspector').style.display='none'">×</button></div>
    ${n.labels[0] === 'Car' ? `<div style="padding:8px 30px 0">${CarArt.side(p.body_type, CarArt.paintFor(p.brand), { drive: true })}</div>` : ''}
    <table>${Object.entries(p).filter(([, v]) => v !== null && v !== '').map(([k, v]) =>
      `<tr><td>${esc(k)}</td><td>${typeof v === 'string' && v.startsWith('http') ? `<a href="${esc(v)}" target="_blank">link</a>` : esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('')}
    ${Object.entries(n.flags || {}).filter(([, v]) => v != null).map(([k, v]) => `<tr><td><i>${esc(k)}</i></td><td><i>${esc(v)}</i></td></tr>`).join('')}</table>
    ${n.labels[0] === 'Station' ? `<div class="actions pop"><div class="acts">
      <button onclick="egoGraph(${p.site_id})">Tetangga</button><button onclick="removalGraph(${p.site_id})">Uji hapus</button>
      <button onclick="setFrom(${p.site_id});setSection('route')">Jadi asal</button><button onclick="setTo(${p.site_id});setSection('route')">Jadi tujuan</button></div></div>` : ''}
    ${n.labels[0] === 'Car' ? `<div class="actions pop"><div class="acts"><button onclick="useCar('${esc(p.car_id)}')">Pakai mobil ini</button></div></div>` : ''}`;
  $('inspector').style.display = 'block';
}
function inspectEdge(e) {
  if (!e) return;
  $('inspector').innerHTML = `<div class="head" style="background:#A5ABB6"><span>[:${e.type}]</span><button onclick="$('inspector').style.display='none'">×</button></div>
    <table><tr><td>from</td><td>${esc(e.from)}</td></tr><tr><td>to</td><td>${esc(e.to)}</td></tr>
    ${Object.entries(e.properties || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}
    ${Object.entries(e.flags || {}).map(([k, v]) => `<tr><td><i>${esc(k)}</i></td><td><i>${esc(v)}</i></td></tr>`).join('')}</table>`;
  $('inspector').style.display = 'block';
}
function selectSub(id) {
  document.querySelectorAll('#gModes button').forEach(b => b.classList.toggle('active', b.dataset.sub === id));
  document.querySelectorAll('.gsub').forEach(s => s.hidden = s.id !== id);
}
document.querySelectorAll('#gModes button').forEach(b => b.onclick = () => {
  selectSub(b.dataset.sub);
  $('graphOut').innerHTML = ''; $('inspector').style.display = 'none';   // jangan tampilkan sisa hasil tab lain
  if (b.dataset.sub === 'g-schema') $('schemaBtn').click();               // skema cukup satu klik
});

window.egoGraph = async (siteId, range) => {
  try {
    setSection('graph'); selectSub('g-ego');
    $('egoIn').value = label(S.byId[siteId]);
    if (range) $('egoRange').value = range;
    const g = await api(`/graph/neighborhood/${siteId}`, { range_km: +$('egoRange').value, limit: +$('egoLimit').value, mesh: $('egoMesh').checked });
    renderGraph(g, {
      title: `${esc(S.byId[siteId].name)} · ${g.meta.degree} SPKLU terjangkau (range ${g.meta.range_km} km)`,
      legend: `<span class="dot" style="background:${NEO.center}"></span>pusat <span class="dot" style="background:${NEO.Station}"></span>tetangga · klik dua kali untuk menjelajah`,
    });
    $('graphOut').innerHTML = '';
  } catch (e) { $('graphOut').innerHTML = errHtml(e); }
};
window.removalGraph = async (siteId, range) => {
  try {
    setSection('graph'); selectSub('g-removal');
    $('remIn').value = label(S.byId[siteId]);
    if (range) $('remRange').value = range;
    const g = await api(`/graph/removal/${siteId}`, { range_km: +$('remRange').value });
    renderGraph(g, {
      title: `Tutup ${esc(S.byId[siteId].name)} → ${g.meta.disconnected_count} SPKLU terputus (range ${g.meta.range_km} km)`,
      legend: `<span class="dot" style="background:${NEO.removed}"></span>ditutup <span class="dot" style="background:${NEO.disconnected}"></span>terputus
        <span class="dot" style="background:${NEO.Station}"></span>tetangga · garis merah = lewat SPKLU yang ditutup`,
    });
    $('graphOut').innerHTML = `<div class="box soft">Komponen terbesar <b>${g.meta.largest_component_before} → ${g.meta.largest_component_after}</b>. Node oranye hanya terhubung ke jaringan utama lewat node merah.</div>`;
  } catch (e) { $('graphOut').innerHTML = errHtml(e); }
};
$('egoBtn').onclick = () => { try { egoGraph(parseId('egoIn')); } catch (e) { $('graphOut').innerHTML = errHtml(e); } };
$('remBtn').onclick = () => { try { removalGraph(parseId('remIn')); } catch (e) { $('graphOut').innerHTML = errHtml(e); } };
let regionEdges = 'backbone';
const REGION_HINT = {
  backbone: 'Hanya relasi terpendek yang menjaga keterhubungan + 2 tetangga terdekat per SPKLU. Komponen dan titik rawan tetap sama dengan graf penuh.',
  all: 'Semua relasi :REACHABLE (bisa ribuan dan padat untuk range besar; maksimal 3000 ditampilkan).',
};
document.querySelectorAll('#regionEdgesSeg button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#regionEdgesSeg button').forEach(x => x.classList.toggle('active', x === b));
  regionEdges = b.dataset.v; $('regionEdgesHint').textContent = REGION_HINT[regionEdges];
});
$('regionBtn').onclick = async () => {
  try {
    const provs = [...$('regionProv').selectedOptions].map(o => o.value);
    if (!provs.length) throw new Error('Pilih minimal satu provinsi');
    $('graphOut').innerHTML = loading('Memuat subgraf & menghitung titik rawan…');
    const g = await api('/graph/region', { provinces: provs, range_km: +$('regionRange').value, edges: regionEdges });
    renderGraph(g, {
      geo: $('regionLayout').value === 'geo',
      title: `${esc(provs.join(', '))} · range ${g.meta.range_km} km · ` + (g.meta.edges_mode === 'backbone'
        ? `ringkas: ${g.meta.edge_count} dari ${fmt(g.meta.total_edges)} relasi` : `${fmt(g.meta.total_edges)} relasi`),
      legend: `<span class="dot" style="background:${NEO.critical}"></span>titik rawan (besar = banyak terputus) · border merah = betweenness top-15`,
    });
    const crit = g.nodes.filter(n => n.flags.critical).sort((a, b) => b.flags.critical - a.flags.critical);
    $('graphOut').innerHTML = `<div class="sec-h">Titik rawan di subgraf ini</div><div class="list">${crit.map(n =>
      `<div class="li" onclick="removalGraph(${n.properties.site_id}, ${g.meta.range_km})"><span class="ic" style="background:#fdecec;color:#e5484d">⚠</span>
       <div><div class="t">${esc(n.caption)}</div><div class="s">${esc(n.properties.province)}</div></div><span class="r">${n.flags.critical}<small>terputus</small></span></div>`).join('')
      || '<div class="muted">tidak ada</div>'}</div>`;
  } catch (e) { $('graphOut').innerHTML = errHtml(e); }
};
$('sumatraBtn').onclick = () => {
  const want = ['Sumatera Selatan', 'Jambi', 'Bengkulu', 'Sumatera Barat', 'Riau', 'Lampung'];
  [...$('regionProv').options].forEach(o => o.selected = want.includes(o.value));
  $('regionRange').value = 250; $('regionLayout').value = 'geo';
  $('regionBtn').click();
};
$('gcBtn').onclick = async () => {
  try {
    const g = await api('/graph/cars', { brand: $('gcBrand').value });
    renderGraph(g, { title: 'Mobil listrik Indonesia · (:Car)-[:MADE_BY]->(:Brand)',
      legend: `<span class="dot" style="background:${NEO.Car}"></span>Car <span class="dot" style="background:${NEO.Brand}"></span>Brand · border merah = tanpa DC` });
    $('graphOut').innerHTML = '<div class="box soft muted">Klik node mobil → "Pakai mobil ini".</div>';
  } catch (e) { $('graphOut').innerHTML = errHtml(e); }
};
const SCHEMA_INFO = `<div class="box soft"><b>Apa ini?</b> Model representasi pengetahuan sistem: jenis node dan relasi yang disimpan di Neo4j (seperti <code>CALL db.schema.visualization()</code>). Angka = jumlah data asli.</div>
  <div class="list">
    <div class="li"><span class="ic" style="background:${NEO.Station}"></span><div><div class="t">:Station</div><div class="s">Satu lokasi SPKLU DC publik (≥ 25 kW).</div></div></div>
    <div class="li"><span class="ic" style="background:#7d8594"></span><div><div class="t">:REACHABLE</div><div class="s">Fakta "SPKLU B bisa dicapai dari A sekali cas". Dibuat oleh aturan R1/R3 (jarak ×1,3 ≤ 384 km), dihapus oleh R4 jika lintas laut tanpa ferry. Saat query hanya dipakai yang <code>km ≤ 0,8 × range</code> (R2).</div></div></div>
    <div class="li"><span class="ic" style="background:${NEO.Car}"></span><div><div class="t">:Car</div><div class="s">Satu varian mobil listrik; range realistis dari aturan R5, peringatan soket dari R6.</div></div></div>
    <div class="li"><span class="ic" style="background:${NEO.Brand}"></span><div><div class="t">:Brand</div><div class="s">Produsen mobil, dihubungkan lewat <code>:MADE_BY</code>.</div></div></div>
  </div><p class="muted">Klik node, relasi, atau badge di kiri atas untuk melihat properti yang disimpan.</p>`;
$('schemaBtn').onclick = async () => {
  try { renderGraph(await api('/graph/schema'), { schema: true, title: 'Skema knowledge graph (model representasi pengetahuan)' }); $('graphOut').innerHTML = SCHEMA_INFO; }
  catch (e) { $('graphOut').innerHTML = errHtml(e); }
};
$('cyBtn').onclick = async () => {
  try {
    $('cyOut').innerHTML = loading('Menjalankan query…');
    const g = await api('/graph/cypher', {}, { query: $('cyText').value, limit: 500 });
    if (g.nodes.length) renderGraph(g, { cypher: true, title: `${g.meta.row_count} baris · ${g.meta.node_count} node · ${g.meta.edge_count} relasi` });
    const cell = (v) => v && typeof v === 'object' ? (v._type === 'node' ? `(:${v.labels.join(':')} ${esc(v.name || v.car_id || '')})` : v._type === 'relationship' ? `[:${v.type}]` : esc(JSON.stringify(v))) : esc(v);
    $('cyOut').innerHTML = `<div class="box"><div class="muted">${g.meta.row_count} baris${g.meta.truncated ? ' (dipotong)' : ''}</div>
      <div style="overflow:auto;max-height:280px"><table><tr>${g.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr>
      ${g.rows.slice(0, 100).map(r => `<tr>${g.columns.map(c => `<td>${cell(r[c])}</td>`).join('')}</tr>`).join('')}</table></div></div>`;
  } catch (e) { $('cyOut').innerHTML = errHtml(e); }
};
$('cyText').addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'Enter') $('cyBtn').click(); });

// =====================================================================
// init
// =====================================================================
async function init() {
  // Neo4j Browser hanya ada saat dijalankan di laptop sendiri
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) $('neo4jLink').style.display = 'none';
  const params = new URLSearchParams(location.search);
  setSection((location.hash || '#route').slice(1) in TITLES ? (location.hash || '#route').slice(1) : 'route');
  renderCar(false);
  try {
    const h = await api('/health');
    $('conn').innerHTML = h.status === 'ok'
      ? `<b class="ok">● Neo4j terhubung</b>${h.analytics_engine.toUpperCase()}${h.gds_version ? ' ' + h.gds_version : ''} · ${fmt(h.relationships)} relasi`
      : `<b class="bad">● Neo4j error</b>${esc(h.detail || '')}`;
    $('kSites').textContent = fmt(h.nodes);

    const d = await api('/stations');
    S.stations = d.stations;
    d.stations.forEach(s => {
      S.byId[s.site_id] = s;
      S.markers[s.site_id] = L.circleMarker([s.lat, s.lon], { radius: 4, weight: 1, color: '#fff', fillColor: dotColor(s.kw), fillOpacity: .9 })
        .bindPopup(() => popupHtml(s)).addTo(baseLayer);
    });
    ['fromIn', 'toIn', 'egoIn', 'remIn'].forEach(id => StationCombo.attach($(id), () => S.stations, {
      onPick: (s) => { if (S.mode === 'map' && (id === 'fromIn' || id === 'toIn')) map.flyTo([s.lat, s.lon], Math.max(map.getZoom(), 9), { duration: .6 }); },
    }));

    S.cities = (await api('/cities')).cities;
    renderSaved();
    setFrom(+(params.get('from') || 607));
    setTo(+(params.get('to') || 233));
    $('egoIn').value = label(S.byId[80]); $('remIn').value = label(S.byId[80]);

    await loadCars();
    if (params.get('car') && S.carById[params.get('car')]) useCar(params.get('car'));
    if (location.hash.slice(1) in TITLES) setSection(location.hash.slice(1));

    const p = await api('/provinces');
    $('kProv').textContent = p.provinces.length;
    $('regionProv').innerHTML = p.provinces.map(x => `<option>${esc(x)}</option>`).join('');
    const sm = await api('/graph/cypher/samples');
    $('cySamples').innerHTML = sm.samples.map((x, i) => `<option value="${i}">${esc(x.title)}</option>`).join('');
    $('cySamples').onchange = () => { $('cyText').value = sm.samples[+$('cySamples').value].cypher; };
    if (!sm.enabled) $('cyOut').innerHTML = '<div class="warn">Console dimatikan. Set CYPHER_CONSOLE=true di backend/.env</div>';
    if (params.get('to') || params.get('car')) go();
  } catch (e) {
    $('conn').innerHTML = `<b class="bad">● Backend tidak terhubung</b>${esc(e.message)}`;
  }
}
NiceSelect.enhanceAll();
init();
