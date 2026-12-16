/* Menu "Test Case": bukti singkat untuk RQ1, RQ2, dan RQ3, dijalankan langsung ke API.
   `want` = angka di laporan. Hasil SELALU dihitung ulang oleh backend, lalu dibandingkan di sini. */
const CITY = { jakarta: 233, surabaya: 607, medan: 840, linggau: 80 };
const SWEEP = [150, 200, 250, 300, 400, 480];

// isi form rute dengan range manual
function fillRoute(a, b, km) {
  setFrom(CITY[a]); setTo(CITY[b]);
  S.car = null; $('carSel').value = ''; $('rangeIn').value = km;
  renderCar(false); renderGarage();
}
const sweep = (a, b, want, name, note) => ({
  name, note, sec: 'route', want: want.map(x => x ?? '✕').join(' / '),
  async run() {
    const r = await api('/routes/range-sweep', { from: CITY[a], to: CITY[b], ranges: SWEEP });
    const got = r.results.map(x => x.found ? x.stops : null);
    return { got: got.map(x => x ?? '✕').join(' / '), ok: JSON.stringify(got) === JSON.stringify(want) };
  },
  show() {
    S.algo = 'auto';
    document.querySelectorAll('#algoTrio .opt').forEach(o => o.classList.toggle('active', o.dataset.algo === 'auto'));
    fillRoute(a, b, 250);
    return go();
  },
  // drawToken++ membatalkan gambar rute yang masih dimuat, supaya tidak menimpa tabel sweep
  detail() { drawToken++; fillRoute(a, b, 250); $('sweepBtn').click(); },
});

const TESTS = [
  { id: 'RQ1', title: 'Rute paling sedikit berhenti', q: 'SPKLU mana yang dipilih supaya berhentinya paling sedikit?', cases: [
    { name: 'Jakarta → Surabaya · 300 km', sec: 'route', note: 'Dibandingkan dengan rute jarak terpendek',
      want: 'Hemat berhenti 3× (876,5 km), jarak terpendek 5× (866,1 km)',
      async run() {
        const r = await api('/routes/compare', { from: CITY.jakarta, to: CITY.surabaya, range_km: 300 });
        const f = r.fewest_stops, d = r.shortest_distance;
        const got = `Hemat berhenti ${f.stops}× (${fmt(f.total_km)} km), jarak terpendek ${d.stops}× (${fmt(d.total_km)} km)`;
        return { got, ok: got === this.want };
      },
      show() { fillRoute('jakarta', 'surabaya', 300); return $('cmpBtn').onclick(); } },
  ] },
  { id: 'RQ2', title: 'Pengaruh range mobil', q: `Jumlah berhenti pada range ${SWEEP.join(' / ')} km (✕ = tidak bisa)`, cases: [
    sweep('jakarta', 'surabaya', [7, 6, 4, 3, 2, 2], 'Jakarta → Surabaya', 'Range makin besar, berhenti makin sedikit'),
    sweep('jakarta', 'medan', [null, null, 12, 9, 6, 5], 'Jakarta → Medan', 'Perjalanan baru mungkin mulai 250 km'),
  ] },
  { id: 'RQ3', title: 'SPKLU titik rawan', q: 'SPKLU mana yang memutus wilayah jika ditutup?', cases: [
    { name: 'Tutup Lubuk Linggau · 250 km', sec: 'critical', note: 'Sumatra bagian utara terputus', want: '78 SPKLU terputus',
      async run() {
        const r = await api('/analysis/removal-impact', { site_id: CITY.linggau, range_km: 250 });
        const got = `${r.disconnected_count} SPKLU terputus`;
        return { got, ok: got === this.want };
      },
      show() { removal(CITY.linggau, 250); setSection('tests'); } },   // removal() pindah menu, balikkan ke Test Case
    { name: 'Titik rawan bergantung pada range', sec: 'critical', note: 'Titik rawannya berubah kalau range mobil berubah',
      want: '250 km: 4 titik, 300 km: 1 titik, 400 km: 0 titik',
      async run() {
        const out = [];
        for (const km of [250, 300, 400]) {
          const r = await api('/analysis/critical-points', { range_km: km, scope: 'main' });
          out.push(`${km} km: ${r.critical_points.length} titik`);
        }
        const got = out.join(', ');
        return { got, ok: got === this.want };
      },
      show() {
        lastCrit = null;                                  // supaya ganti cakupan tidak memicu hitung ulang
        document.querySelector('#scopeSeg [data-v="main"]').click();
        $('critCar').value = ''; $('critRange').value = 250;
        return $('critBtn').onclick();
      },
      detail() { $('critSweepBtn').click(); } },
  ] },
];

const ALL_TESTS = TESTS.flatMap(g => g.cases);
let testBusy = false;

function renderTests() {
  let i = 0;
  $('testList').innerHTML = TESTS.map(g => `<div class="sec-h"><span class="tid">${g.id}</span>${esc(g.title)}</div><p class="muted tc-q">${esc(g.q)}</p>` +
    g.cases.map(c => { const n = i++; return `<div class="tc" id="tc${n}">
      <button class="tc-run" data-n="${n}" title="Jalankan dan tampilkan di peta" aria-label="Jalankan ${esc(c.name)}">▶</button>
      <div class="tc-b"><div class="t">${esc(c.name)}</div>${c.note ? `<div class="s">${esc(c.note)}</div>` : ''}
        <div class="s">Harapan: <b>${esc(c.want)}</b></div><div class="tc-out"></div></div>
      <span class="tc-st"></span></div>`; }).join('')).join('');
  $('testTag').textContent = ALL_TESTS.length;
  document.querySelectorAll('.tc-run').forEach(b => b.onclick = () => runOne(+b.dataset.n));
}

function setBusy(on) {
  testBusy = on;
  document.querySelectorAll('.tc-run, #testAll').forEach(b => { b.disabled = on; });
}

async function runCase(n) {
  const c = ALL_TESTS[n], row = $('tc' + n), out = row.querySelector('.tc-out'), st = row.querySelector('.tc-st');
  row.className = 'tc'; st.innerHTML = '<span class="spinner"></span>'; out.innerHTML = '';
  const t0 = performance.now();
  let ok = false, html;
  try {
    const r = await c.run();
    ok = r.ok;
    html = `Hasil: <b>${esc(r.got)}</b> <small>${fmt(Math.round(performance.now() - t0))} ms</small>`;
  } catch (e) { html = `Error: <b>${esc(e.message || e)}</b>`; }
  row.classList.add(ok ? 'pass' : 'fail');
  st.textContent = ok ? 'Lulus' : 'Gagal';
  out.innerHTML = html;
  return ok;
}

async function runOne(n) {
  if (testBusy) return;
  setBusy(true);
  try {
    await runCase(n);
    const c = ALL_TESTS[n];
    setMode('map');
    document.querySelectorAll('.tc.sel').forEach(x => x.classList.remove('sel'));
    $('tc' + n).classList.add('sel');
    await c.show();
    const a = document.createElement('button');
    a.className = 'tc-more'; a.textContent = 'Lihat detail ›';
    a.onclick = () => { (c.detail || c.show).call(c); setSection(c.sec); };
    $('tc' + n).querySelector('.tc-out').append(a);
  } finally { setBusy(false); }
}

$('testAll').onclick = async () => {
  if (testBusy) return;
  setBusy(true);
  let pass = 0;
  try {
    for (let n = 0; n < ALL_TESTS.length; n++) {
      $('testSum').innerHTML = loading(`Menjalankan ${n + 1} dari ${ALL_TESTS.length}…`);
      if (await runCase(n)) pass++;
    }
    const all = pass === ALL_TESTS.length;
    $('testSum').innerHTML = `<div class="box"><div class="big" style="color:${all ? 'var(--green)' : 'var(--red)'}">${pass} / ${ALL_TESTS.length} lulus</div>
      <div class="muted">${all ? 'Semua hasil sama dengan laporan.' : 'Cek baris bertanda Gagal di bawah.'} Klik ▶ untuk melihat salah satunya di peta.</div></div>`;
  } finally { setBusy(false); }
};
renderTests();
