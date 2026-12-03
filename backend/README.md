# SPKLU Graph — Backend (FastAPI + Neo4j)

Backend Final Project RSBP "Analisis Jaringan SPKLU Indonesia dengan Neo4j".
Mengimplementasikan model graf, asumsi, dan query di report (Q1–Q6) sebagai REST API.

```
FP_RSBP_EV/
├── README.md                 # README dataset (Mendeley)
├── docker-compose.yml        # Neo4j 5.26 + GDS + APOC
├── data/
│   ├── spklu_stations.csv    # dataset mentah (3.029 SPKLU)
│   └── spklu_dc_sites.csv    # 861 lokasi SPKLU DC publik (input graf)
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI app, CORS, error handler
│   │   ├── config.py         # baca .env
│   │   ├── constants.py      # asumsi model (x1.3, 80% range, 384 km, preset kota)
│   │   ├── db.py             # driver Neo4j
│   │   ├── importer.py       # Q1 + Q2: import node & relasi REACHABLE
│   │   ├── graph_engine.py   # rute, Dijkstra, betweenness, WCC, uji hapus, titik rawan
│   │   └── routers/          # endpoint: meta, stations, routes, analysis
│   ├── scripts/import_data.py
│   ├── requirements.txt
│   ├── .env.example
│   └── README.md             # file ini
└── frontend-dummy/index.html # UI tester (peta Leaflet), disajikan di http://localhost:8000/
```

## Cara menjalankan

**1. Nyalakan Neo4j** (pilih salah satu)

- Docker (paling mudah, GDS & APOC otomatis):
  ```bash
  docker compose up -d          # Browser: http://localhost:7474  (neo4j / spklu12345)
  ```
- Neo4j Desktop: buat DBMS versi 5.x (≥ 5.21), pasang plugin **Graph Data Science**, lalu samakan password di `backend/.env`.
  Tanpa GDS backend tetap jalan (otomatis fallback ke NetworkX).

**2. Siapkan backend**

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate            # Windows   (Mac/Linux: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env            # Mac/Linux: cp .env.example .env
```

**3. Import data ke Neo4j** (sekali saja, atau setiap CSV berubah)

```bash
python -m scripts.import_data
# -> 861 node :Station, 115.650 relasi :REACHABLE
```

**4. Jalankan API**

```bash
uvicorn app.main:app --reload --port 8000
```

- Demo UI: http://localhost:8000/
- Swagger (dokumentasi + coba endpoint): http://localhost:8000/docs

## Model graf

| Elemen | Properti | Keterangan |
|---|---|---|
| `(:Station)` | `site_id, name, kw, province, regency, n_stations, loc (point)` | 1 lokasi SPKLU DC publik |
| `-[:REACHABLE]->` | `km`, `hop_cost` | jarak jalan (garis lurus × 1,3) ≤ 384 km; `hop_cost = 100000 + km` |

Untuk range mobil `R`, hanya relasi dengan `km ≤ 0,8 × R` yang dipakai (lompatan aman 80%).
Proyeksi GDS: `spklu_full` dan `spklu_r{R}` (hasil `gds.graph.filter`). Keduanya dibuat otomatis lalu di-cache.

## Daftar endpoint (untuk tim frontend)

Semua di bawah prefix `/api`. Parameter `range_km` = range mobil (50–480).

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/health` | status Neo4j, versi GDS, jumlah node/relasi |
| GET | `/config` | asumsi model + preset kota |
| GET | `/stats` | ringkasan: jumlah SPKLU, per provinsi, per tier daya |
| GET | `/provinces` | daftar provinsi |
| GET | `/cities` | preset kota → SPKLU acuan (Surabaya, Jakarta, Denpasar, Medan, Lubuk Linggau) |
| GET | `/stations?province=&min_kw=` | semua SPKLU (untuk peta) |
| GET | `/stations/search?q=` | cari nama / kota / provinsi |
| GET | `/stations/nearest?lat=&lon=&limit=` | SPKLU terdekat dari koordinat |
| GET | `/stations/{site_id}` | detail SPKLU |
| GET | `/stations/{site_id}/reachable?range_km=` | SPKLU yang terjangkau sekali ngecas |
| GET | `/routes/fewest-stops?from=&to=&range_km=&method=` | **RQ1** rute paling sedikit berhenti |
| GET | `/routes/shortest-distance?from=&to=&range_km=` | **RQ1** jarak terpendek (Dijkstra) |
| GET | `/routes/compare?from=&to=&range_km=` | **RQ1** bandingkan kedua rute di atas |
| GET | `/routes/range-sweep?from=&to=&ranges=150&ranges=200…` | **RQ2** jumlah berhenti per range |
| GET | `/analysis/betweenness?range_km=&limit=` | **RQ3** betweenness centrality |
| GET | `/analysis/components?range_km=&include_station_map=` | komponen terhubung (WCC) |
| GET | `/analysis/removal-impact?site_id=&range_km=` | **RQ3** uji hapus: siapa yang terputus |
| GET | `/analysis/critical-points?range_km=&scope=main` | **RQ3** titik rawan satu range |
| GET | `/analysis/critical-points/sweep` | **RQ3** titik rawan semua range (Tabel 2) |
| POST | `/admin/import` | import ulang CSV dari API |

`method` di `fewest-stops`:
- `auto` (default): GDS Dijkstra memakai `hop_cost`. Hasilnya jumlah berhenti minimum, lalu km terpendek di antara rute dengan jumlah berhenti yang sama (deterministik).
- `cypher`: query `shortestPath` seperti Q3 di report. Kalau ada beberapa rute dengan jumlah berhenti sama, yang dipilih salah satunya.

Contoh respons rute (dipersingkat):

```json
{
  "algorithm": "fewest_stops", "engine": "gds",
  "range_km": 300, "max_hop_km": 240.0,
  "found": true, "stops": 3, "total_km": 876.5,
  "path": [
    {"site_id": 607, "name": "SPKLU PLN ULP Embong Wungu", "lat": -7.28132, "lon": 112.739942,
     "kw": 25.0, "province": "Jawa Timur", "regency": "Kota Surabaya",
     "role": "origin", "leg_km": null, "cumulative_km": 0.0},
    {"site_id": 637, "name": "(VOLTRON) Rest Area KM 575 A Ruas Solo-Ngawi", "role": "stop",
     "leg_km": 195.8, "cumulative_km": 195.8},
    "..."
  ]
}
```

Jika tidak ada rute: `found: false`, `path: []`, ada field `message`. Jika `site_id` tidak ada: HTTP 404. Jika Neo4j mati: HTTP 503.

## Verifikasi terhadap report

| Uji | Report | API |
|---|---|---|
| Surabaya–Jakarta, berhenti per range 150…480 | 7, 6, 4, 3, 2, 2 | 7, 6, 4, 3, 2, 2 |
| Jakarta–Denpasar | 12, 8, 6, 5, 3, 3 | 12, 8, 6, 5, 3, 3 |
| Jakarta–Medan | –, –, 12, 9, 6, 5 | –, –, 12, 9, 6, 5 |
| Rute contoh 6.1 (range 300) | KM 575 A → KM 360 B → KM 164 B | sama (195,8 / 229,3 / 237,3 / 214,1 km) |
| Dijkstra Surabaya–Jakarta range 300 | 865 km, 5 berhenti | 866,1 km, 5 berhenti |
| Betweenness range 250 (top 3) | 0,185 / 0,184 / 0,177 | 0,185 / 0,184 / 0,178 |
| Komponen terbesar per range | 670, 676, 759, 759, 759, 761 | sama |
| Hapus Lubuk Linggau (range 250) | 78 terputus | 78 terputus |
| Titik rawan range 250 | LL (78), Langsa (8), Mentok (5) | LL (78), **Posko Bangko (77)**, Langsa (8), Mentok (5) |
| Titik rawan range 300 | Langsa (8) | Langsa (8) |

Catatan: jumlah relasi 115.650 (report: 115.703). Selisihnya berasal dari pembulatan jari-jari bumi pada `point.distance` dibanding perhitungan Python sebelumnya.
