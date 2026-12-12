/* SPKLU Router — ilustrasi mobil (SVG, dibuat dari kode, tanpa aset luar).
 * CarArt.side(bodyType, paint, {drive})  -> mobil tampak samping (gaya ilustrasi gradient)
 * CarArt.top(paint)                       -> mobil tampak atas (untuk landing & marker peta)
 * CarArt.paintFor(brand)                  -> warna cat default per merek
 */
const CarArt = (() => {
  let uid = 0;

  // [terang, tengah, gelap]
  const PAINT = {
    white: ['#ffffff', '#e9ecf1', '#c4cad3'],
    silver: ['#f3f5f8', '#d3d8df', '#a7afba'],
    graphite: ['#9aa1ab', '#666d78', '#3f444c'],
    yellow: ['#ffe27a', '#f8c232', '#d99a0b'],
    mint: ['#e6fbef', '#a8e6c4', '#5fbf8d'],
    sky: ['#eef6ff', '#bcd8fb', '#80aeea'],
    red: ['#ffb0a8', '#ec6158', '#b83a33'],
    orange: ['#ffd3a1', '#f8a04a', '#d47a1f'],
  };
  const BRAND_PAINT = {
    BYD: 'white', Wuling: 'mint', Hyundai: 'graphite', VinFast: 'sky', Chery: 'silver',
    Geely: 'white', Aion: 'yellow', Denza: 'graphite', MG: 'red', Citroen: 'orange',
    Toyota: 'white', Polytron: 'silver', Changan: 'sky', Seres: 'mint',
  };

  // Siluet per tipe bodi (menghadap ke kanan). wheels: [x1, x2], r: jari-jari roda
  const SHAPES = {
    'city car': {
      body: 'M40,60 Q40,46 52,44 L66,42 Q76,20 98,18 L140,18 Q156,19 162,36 L166,50 Q169,55 169,62 L169,66 Q169,70 163,70 L46,70 Q40,70 40,66 Z',
      glass: 'M72,42 Q81,23 100,22 L138,22 Q151,23 157,40 Z', pillar: 118, door: 116,
      wheels: [66, 146], r: 12, head: [161, 50], tail: [41, 50], shadow: [104, 62],
    },
    hatchback: {
      body: 'M14,62 Q14,50 26,48 L60,45 Q76,28 98,26 L140,26 Q158,28 170,40 L182,50 Q187,54 187,62 L187,66 Q187,70 181,70 L20,70 Q14,70 14,66 Z',
      glass: 'M68,45 Q82,30 100,30 L138,30 Q152,32 163,44 Z', pillar: 118, door: 114,
      wheels: [48, 152], r: 13, head: [178, 52], tail: [15, 54], shadow: [100, 86],
    },
    sedan: {
      body: 'M12,62 Q12,51 24,49 L62,46 Q78,30 100,28 L132,28 Q150,30 162,44 L182,48 Q192,50 192,60 L192,66 Q192,70 186,70 L18,70 Q12,70 12,66 Z',
      glass: 'M70,46 Q84,33 102,32 L128,32 Q143,34 154,45 Z', pillar: 113, door: 110,
      wheels: [50, 158], r: 13, head: [184, 52], tail: [13, 54], shadow: [102, 90],
    },
    suv: {
      body: 'M12,60 Q12,46 24,44 L58,42 Q72,22 96,20 L150,20 Q170,21 178,36 L186,46 Q190,50 190,60 L190,66 Q190,70 184,70 L18,70 Q12,70 12,66 Z',
      glass: 'M66,42 Q78,25 98,24 L150,24 Q164,25 172,40 Z', pillar: 122, door: 118,
      wheels: [50, 154], r: 14, head: [182, 49], tail: [13, 50], shadow: [101, 90],
    },
    mpv: {
      body: 'M10,58 Q10,44 22,42 L48,40 Q60,18 84,16 L170,16 Q186,17 188,32 L190,56 Q190,70 182,70 L16,70 Q10,70 10,64 Z',
      glass: 'M58,40 Q68,21 86,20 L170,20 Q182,21 184,34 L184,40 Z', pillar: 128, door: 122,
      wheels: [46, 160], r: 13, head: [186, 44], tail: [11, 50], shadow: [100, 92],
    },
  };

  function shapeFor(bodyType) {
    const k = String(bodyType || '').toLowerCase();
    return SHAPES[k] || SHAPES.hatchback;
  }

  // Velg 5 jari-jari tebal & kontras (bukan simetris 180°) supaya arah putaran maju terbaca jelas
  function wheel(cx, cy, r) {
    const rim = r * 0.66, hub = r * 0.2;
    const spokes = [0, 72, 144, 216, 288].map(a => {
      const rad = (a - 90) * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      return `<path d="M${(cx + c * hub).toFixed(2)},${(cy + s * hub).toFixed(2)} L${(cx + c * rim * .9).toFixed(2)},${(cy + s * rim * .9).toFixed(2)}" stroke="#545c68" stroke-width="${(r * 0.2).toFixed(2)}" stroke-linecap="round"/>`;
    }).join('');
    return `<g class="wheel"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#23272e"/>
      <circle cx="${cx}" cy="${cy}" r="${r * 0.86}" fill="none" stroke="#3a3f48" stroke-width="${(r * 0.08).toFixed(2)}"/>
      <circle cx="${cx}" cy="${cy}" r="${rim}" fill="#e6e9ee"/>${spokes}
      <circle cx="${cx}" cy="${cy}" r="${hub}" fill="#9aa2ad" stroke="#545c68" stroke-width=".8"/>
      <circle cx="${cx}" cy="${(cy - r * 0.93).toFixed(2)}" r="${(r * 0.07).toFixed(2)}" fill="#59606b"/></g>`;
  }

  function side(bodyType, paint = 'white', opts = {}) {
    const s = shapeFor(bodyType), p = PAINT[paint] || PAINT.white, id = `ca${++uid}`;
    const wy = 70;
    return `<svg class="car-side${opts.drive ? ' drive' : ''}" viewBox="0 0 200 92" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${p[0]}"/><stop offset=".55" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[2]}"/>
        </linearGradient>
        <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#5b6472"/><stop offset=".5" stop-color="#2f3540"/><stop offset="1" stop-color="#4a525f"/>
        </linearGradient>
        <linearGradient id="${id}h" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
        <clipPath id="${id}c"><path d="${s.glass}"/></clipPath>
      </defs>
      <ellipse class="car-shadow" cx="${s.shadow[0]}" cy="${wy + 10}" rx="${s.shadow[1]}" ry="5" fill="#1d2230" opacity=".13"/>
      <g class="car-body">
        <path d="${s.body}" fill="url(#${id}b)" stroke="${p[2]}" stroke-width=".8"/>
        <path d="${s.glass}" fill="url(#${id}g)"/>
        <path d="${s.glass}" fill="url(#${id}h)" opacity=".7"/>
        <line x1="${s.pillar}" y1="10" x2="${s.pillar}" y2="50" stroke="${p[1]}" stroke-width="3" clip-path="url(#${id}c)"/>
        <line x1="${s.door}" y1="48" x2="${s.door - 2}" y2="66" stroke="${p[2]}" stroke-width=".8" opacity=".6"/>
        <rect x="${s.head[0] - 7}" y="${s.head[1]}" width="9" height="3.2" rx="1.6" fill="#eef4ff" stroke="#9fb3c8" stroke-width=".5"/>
        <rect x="${s.tail[0]}" y="${s.tail[1]}" width="6" height="3.2" rx="1.6" fill="#ff6b6b" opacity=".85"/>
      </g>
      ${wheel(s.wheels[0], wy, s.r)}${wheel(s.wheels[1], wy, s.r)}
    </svg>`;
  }

  function top(paint = 'white') {
    const p = PAINT[paint] || PAINT.white, id = `ct${++uid}`;
    return `<svg class="car-top" viewBox="0 0 100 190" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${p[2]}"/><stop offset=".18" stop-color="${p[1]}"/><stop offset=".5" stop-color="${p[0]}"/>
          <stop offset=".82" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[2]}"/>
        </linearGradient>
        <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#3a414c"/><stop offset=".6" stop-color="#0f1217"/><stop offset="1" stop-color="#252a32"/>
        </linearGradient>
        <filter id="${id}s" x="-30%" y="-20%" width="160%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
      </defs>
      <rect x="18" y="16" width="70" height="166" rx="30" fill="#1d2230" opacity=".28" filter="url(#${id}s)"/>
      <ellipse cx="9" cy="64" rx="7" ry="4" fill="${p[1]}" stroke="${p[2]}" stroke-width=".6"/>
      <ellipse cx="91" cy="64" rx="7" ry="4" fill="${p[1]}" stroke="${p[2]}" stroke-width=".6"/>
      <rect x="13" y="6" width="74" height="174" rx="32" fill="url(#${id}b)" stroke="${p[2]}" stroke-width=".8"/>
      <path d="M30,22 Q50,14 70,22" fill="none" stroke="${p[2]}" stroke-width=".8" opacity=".7"/>
      <rect x="20" y="12" width="13" height="5" rx="2.5" fill="#f3f8ff" stroke="#a9b9cc" stroke-width=".5"/>
      <rect x="67" y="12" width="13" height="5" rx="2.5" fill="#f3f8ff" stroke="#a9b9cc" stroke-width=".5"/>
      <path d="M22,62 Q50,48 78,62 L74,82 Q50,75 26,82 Z" fill="url(#${id}r)"/>
      <rect x="25" y="82" width="50" height="58" rx="10" fill="url(#${id}r)"/>
      <path d="M31,88 L44,88 L36,132 L30,132 Z" fill="#fff" opacity=".08"/>
      <path d="M26,142 Q50,147 74,142 L76,158 Q50,165 24,158 Z" fill="url(#${id}r)"/>
      <rect x="18" y="172" width="16" height="4" rx="2" fill="#ff6b6b"/>
      <rect x="66" y="172" width="16" height="4" rx="2" fill="#ff6b6b"/>
    </svg>`;
  }

  return { side, top, paintFor: (brand) => BRAND_PAINT[brand] || 'white', SHAPES };
})();
