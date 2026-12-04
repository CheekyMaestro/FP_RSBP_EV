/* SPKLU Router — kotak pencarian SPKLU (pengganti <datalist>).
 * StationCombo.attach(input, getStations, {onPick})
 *  - panel putih turun ke bawah, bisa di-scroll
 *  - setiap huruf yang diketik langsung memfilter ulang daftar
 *  - cocokkan nama SPKLU, kota/kabupaten, provinsi, atau #id; beberapa kata = semua harus cocok
 *  - keyboard: ↑ ↓ pilih, Enter ambil, Esc tutup
 * Nilai input tetap berformat "Nama — Kota [#id]" agar parseId() lama tetap jalan.
 */
const StationCombo = (() => {
  const MAX = 150;
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const labelOf = (s) => `${s.name} — ${s.regency} [#${s.site_id}]`;

  function highlight(text, tokens) {
    const t = String(text ?? '');
    if (!tokens.length) return escH(t);
    const n = norm(t), marks = new Array(t.length).fill(false);
    tokens.forEach(tok => {
      let i = n.indexOf(tok);
      while (tok && i !== -1) { for (let k = i; k < i + tok.length; k++) marks[k] = true; i = n.indexOf(tok, i + tok.length); }
    });
    let out = '', open = false;
    for (let i = 0; i < t.length; i++) {
      if (marks[i] && !open) { out += '<mark>'; open = true; }
      if (!marks[i] && open) { out += '</mark>'; open = false; }
      out += escH(t[i]);
    }
    return out + (open ? '</mark>' : '');
  }

  function search(stations, q) {
    const tokens = norm(q).replace(/[\[\]#—-]/g, ' ').split(/\s+/).filter(Boolean);
    if (!tokens.length) return { tokens, list: stations.slice().sort((a, b) => a.name.localeCompare(b.name)) };
    const scored = [];
    for (const s of stations) {
      const name = norm(s.name), reg = norm(s.regency), prov = norm(s.province), id = String(s.site_id);
      let score = 0, ok = true;
      for (const t of tokens) {
        if (id === t) { score += 50; continue; }
        const inName = name.indexOf(t), inReg = reg.indexOf(t), inProv = prov.indexOf(t);
        if (inName === -1 && inReg === -1 && inProv === -1) { ok = false; break; }
        if (inName !== -1) score += (inName === 0 ? 12 : /\s/.test(name[inName - 1] || ' ') ? 9 : 5);
        if (inReg !== -1) score += (/\s/.test(reg[inReg - 1] || ' ') ? 8 : 4);
        if (inProv !== -1) score += 2;
      }
      if (ok) scored.push([score, s]);
    }
    scored.sort((a, b) => b[0] - a[0] || b[1].kw - a[1].kw || a[1].name.localeCompare(b[1].name));
    return { tokens, list: scored.map(x => x[1]) };
  }

  function attach(input, getStations, opts = {}) {
    input.removeAttribute('list');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    let host = input.parentElement;
    if (!host.classList.contains('inwrap')) {
      host = document.createElement('div');
      host.className = 'combo-host';
      input.replaceWith(host); host.appendChild(input);
    }
    host.classList.add('combo-host');
    const panel = document.createElement('div');
    panel.className = 'combo-panel'; panel.setAttribute('role', 'listbox'); panel.hidden = true;
    host.appendChild(panel);

    let items = [], active = 0, committed = input.value;

    function render() {
      const raw = /\[#\d+\]$/.test(input.value) ? '' : input.value;
      const { tokens, list } = search(getStations(), raw);
      items = list.slice(0, MAX);
      active = Math.min(active, Math.max(items.length - 1, 0));
      const head = tokens.length
        ? `<div class="combo-head">${list.length} SPKLU cocok${list.length > MAX ? ` · tampil ${MAX} teratas` : ''}</div>`
        : `<div class="combo-head">Semua SPKLU (${list.length}) · ketik nama, kota, atau provinsi</div>`;
      panel.innerHTML = head + (items.length ? items.map((s, i) => `
        <div class="combo-opt${i === active ? ' on' : ''}" data-i="${i}" role="option">
          <span class="combo-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg></span>
          <span class="combo-txt"><b>${highlight(s.name, tokens)}</b><small>${highlight(s.regency, tokens)} · ${highlight(s.province, tokens)}</small></span>
          <span class="combo-kw${s.kw >= 100 ? ' hi' : s.kw >= 50 ? ' mid' : ''}">${Math.round(s.kw)} kW</span>
        </div>`).join('') : `<div class="combo-empty">Tidak ada SPKLU yang cocok dengan “${escH(input.value)}”</div>`);
    }
    function open() { render(); panel.hidden = false; input.setAttribute('aria-expanded', 'true'); scrollActive(); }
    function close() { panel.hidden = true; input.setAttribute('aria-expanded', 'false'); }
    function pick(i) {
      const s = items[i]; if (!s) return;
      input.value = committed = labelOf(s);
      close();
      input.dispatchEvent(new Event('change', { bubbles: true }));
      opts.onPick && opts.onPick(s);
    }
    function scrollActive() {
      const el = panel.querySelector('.combo-opt.on');
      if (el) el.scrollIntoView({ block: 'nearest' });
    }
    function move(d) {
      if (!items.length) return;
      active = (active + d + items.length) % items.length;
      panel.querySelectorAll('.combo-opt').forEach((el, i) => el.classList.toggle('on', i === active));
      scrollActive();
    }

    input.addEventListener('focus', () => { active = 0; open(); input.select(); });
    input.addEventListener('click', () => { if (panel.hidden) open(); });
    input.addEventListener('input', () => { active = 0; committed = null; open(); panel.scrollTop = 0; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); panel.hidden ? open() : move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { if (!panel.hidden) { e.preventDefault(); pick(active); } }
      else if (e.key === 'Escape' || e.key === 'Tab') close();
    });
    panel.addEventListener('mousedown', (e) => {
      e.preventDefault();               // jangan blur input sebelum klik terdaftar
      const opt = e.target.closest('.combo-opt');
      if (opt) pick(+opt.dataset.i);
    });
    input.addEventListener('blur', () => {
      close();
      // ketikan setengah jadi: kalau persis 1 yang cocok / ada yang cocok, ambil teratas
      if (input.value.trim().length >= 2 && !/\[#\d+\]$/.test(input.value)) {
        const { list } = search(getStations(), input.value);
        if (list.length) { input.value = committed = labelOf(list[0]); input.dispatchEvent(new Event('change', { bubbles: true })); }
      }
    });
    return { open, close, setCommitted: () => { committed = input.value; } };
  }

  return { attach, search };
})();

/* NiceSelect.enhance(select) — tampilan dropdown putih custom di atas <select> asli.
 * <select> asli tetap ada (tersembunyi) sebagai sumber nilai, jadi kode lama
 * (sel.value = ..., sel.innerHTML = ..., onchange) tetap berfungsi.
 * Daftar > 8 opsi otomatis punya kotak cari (filter per huruf). */
const NiceSelect = (() => {
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s ?? '').toLowerCase();
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const chevron = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
  let openOne = null;
  document.addEventListener('mousedown', (e) => { if (openOne && !openOne.host.contains(e.target)) openOne.close(); });

  function enhance(sel) {
    if (sel.multiple || sel.dataset.nice) return;
    sel.dataset.nice = '1';
    const host = document.createElement('div');
    host.className = 'nsel';
    sel.parentNode.insertBefore(host, sel);
    host.appendChild(sel);
    sel.classList.add('nsel-native'); sel.tabIndex = -1;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'nsel-btn field';
    btn.setAttribute('aria-haspopup', 'listbox');
    host.appendChild(btn);
    const panel = document.createElement('div');
    panel.className = 'nsel-panel'; panel.hidden = true; panel.setAttribute('role', 'listbox');
    host.appendChild(panel);

    let q = '', active = -1, flat = [];
    const refresh = () => {
      const o = sel.options[sel.selectedIndex];
      btn.innerHTML = `<span class="${o && o.value === '' ? 'ph' : ''}">${escH(o ? o.textContent : '')}</span>${chevron}`;
    };
    Object.defineProperty(sel, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); refresh(); } });
    new MutationObserver(refresh).observe(sel, { childList: true, subtree: true });
    sel.addEventListener('change', refresh);

    function render() {
      const many = sel.options.length > 8, qq = norm(q);
      flat = [];
      let html = many ? `<div class="nsel-search"><input placeholder="Cari…" value="${escH(q)}"></div>` : '';
      let body = '';
      for (const node of sel.children) {
        const group = node.tagName === 'OPTGROUP' ? node : null;
        const opts = group ? [...group.children] : [node];
        const hits = opts.filter(o => !qq || norm(o.textContent + ' ' + (group ? group.label : '')).includes(qq));
        if (!hits.length) continue;
        if (group) body += `<div class="nsel-group">${escH(group.label)}</div>`;
        for (const o of hits) {
          const i = flat.push(o) - 1;
          body += `<div class="nsel-opt${o.selected ? ' sel' : ''}${i === active ? ' on' : ''}${o.value === '' ? ' ph' : ''}" data-i="${i}" role="option">${escH(o.textContent)}${o.selected ? '<i>✓</i>' : ''}</div>`;
        }
      }
      panel.innerHTML = html + `<div class="nsel-list">${body || '<div class="nsel-empty">Tidak ada yang cocok</div>'}</div>`;
      const inp = panel.querySelector('.nsel-search input');
      if (inp) {
        inp.oninput = () => { q = inp.value; active = 0; const pos = inp.selectionStart; render(); const n = panel.querySelector('.nsel-search input'); n.focus(); n.setSelectionRange(pos, pos); };
        inp.onkeydown = key;
      }
    }
    function scrollOn() { const el = panel.querySelector('.nsel-opt.on, .nsel-opt.sel'); if (el) el.scrollIntoView({ block: 'nearest' }); }
    function open() {
      if (openOne && openOne !== api) openOne.close();
      q = ''; active = Math.max(0, [...sel.options].findIndex(o => o.selected));
      render(); panel.hidden = false; host.classList.add('open'); openOne = api;
      // jangan sampai keluar dari kolom/scroll container -> rata kanan bila perlu
      panel.style.left = '0'; panel.style.right = 'auto';
      const cont = host.closest('.panel, .side') || document.documentElement;
      const cr = cont.getBoundingClientRect(), right = cr.left + cont.clientLeft + cont.clientWidth;
      if (panel.getBoundingClientRect().right > right - 8) { panel.style.left = 'auto'; panel.style.right = '0'; }
      if (panel.getBoundingClientRect().left < cr.left + 8) { panel.style.left = '0'; panel.style.right = '0'; panel.style.width = 'auto'; panel.style.maxWidth = 'none'; }
      const inp = panel.querySelector('.nsel-search input');
      (inp || btn).focus(); scrollOn();
    }
    function close() { panel.hidden = true; host.classList.remove('open'); if (openOne === api) openOne = null; }
    function pick(i) {
      const o = flat[i]; if (!o) return;
      const changed = !o.selected;
      o.selected = true; refresh(); close(); btn.focus();
      if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function key(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) return open();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length;
        panel.querySelectorAll('.nsel-opt').forEach(el => el.classList.toggle('on', +el.dataset.i === active)); scrollOn();
      } else if (e.key === 'Enter' && !panel.hidden) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { close(); btn.focus(); }
    }
    btn.onclick = () => panel.hidden ? open() : close();
    btn.onkeydown = key;
    panel.addEventListener('mousedown', (e) => { if (!e.target.closest('.nsel-search')) e.preventDefault(); });
    panel.addEventListener('click', (e) => { const el = e.target.closest('.nsel-opt'); if (el) pick(+el.dataset.i); });
    const api = { host, close };
    refresh();
    return api;
  }
  return { enhance, enhanceAll: (root = document) => root.querySelectorAll('select:not([multiple])').forEach(enhance) };
})();
