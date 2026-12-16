# SPKLU Graph — Backend (FastAPI + Neo4j)

Backend Final Project RSBP "Analisis Jaringan SPKLU Indonesia dengan Neo4j".
Mengimplementasikan model graf, asumsi, dan query di report (Q1–Q6) sebagai REST API.

```
FP_RSBP_EV/
├── README.md                 # README dataset (Mendeley)
├── docker-compose.yml        # Neo4j 5.26 + GDS + APOC
├── data/
│   ├── spklu_stations.csv    # dataset mentah (3.029 SPKLU)
│   ├── spklu_dc_sites.csv    # 861 lokasi SPKLU DC publik (input graf)
│   ├── ev_cars_indonesia.csv # 42 varian mobil listrik di Indonesia + sumber
│   └── ferry_routes.csv      # 9 rute ferry mobil + koordinat pelabuhan (OpenStreetMap)
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI app, CORS, error handler
│   │   ├── config.py         # baca .env
│   │   ├── constants.py      # asumsi model (x1.3, 80% range, 384 km, preset kota)
│   │   ├── db.py             # driver Neo4j
│   │   ├── importer.py       # Q1 + Q2: import node & relasi REACHABLE
│   │   ├── graph_engine.py   # rute, Dijkstra, betweenness, WCC, uji hapus, titik rawan
│   │   ├── cars.py           # import :Car/:Brand, konversi mobil -> range graf
│   │   ├── graph_view.py     # data {nodes, edges} ala Neo4j Browser + Cypher console
│   │   └── routers/          # endpoint: meta, stations, cars, routes, analysis, graph
│   ├── scripts/import_data.py
│   ├── requirements.txt
│   ├── .env.example
│   └── README.md             # file ini
└── frontend-dummy/index.html # UI tester (mode Peta + mode Graf), disajikan di http://localhost:8000/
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
# -> 861 :Station, 115.480 :REACHABLE, 42 :Car, 14 :Brand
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
| `(:Station)` | `site_id, name, kw, province, regency, island, n_stations, loc (point)` | 1 lokasi SPKLU DC publik |
| `-[:REACHABLE]->` | `km`, `hop_cost`, (`ferry`, `via`, `ferry_km`) | jarak jalan (garis lurus × 1,3) ≤ 384 km; `hop_cost = 100000 + km`. Relasi lintas pulau: lihat bagian *Lintas pulau & ferry* |
| `(:Car)` | `car_id, brand, model, variant, battery_kwh, range_claimed_km, range_standard, range_estimated_km, dc_fast_charging, dc_connector, source_url` | 1 varian mobil listrik |
| `(:Brand)` | `name` | merek |
| `(:Car)-[:MADE_BY]->(:Brand)` | | |

Untuk range mobil `R`, hanya relasi dengan `km ≤ 0,8 × R` yang dipakai (lompatan aman 80%).
Proyeksi GDS: `spklu_full` dan `spklu_r{R}` (hasil `gds.graph.filter`). Keduanya dibuat otomatis lalu di-cache.

## Lintas pulau & ferry (mobil tidak bisa lewat laut)

Garis lurus × 1,3 antar dua SPKLU di pulau berbeda melintasi laut. Karena itu (aturan di `app/islands.py`, daftar rute di
`data/ferry_routes.csv`; setelah CSV diubah, restart backend lalu import ulang):

* Setiap `:Station` punya `island` (Jawa, Sumatra, Bali, Lombok, Sumbawa, Flores, Sumba, Timor, Bangka, Belitung,
  Bintan, Kalimantan, Sulawesi, Ternate, Halmahera, Ambon, Papua). Madura dihitung Jawa (Jembatan Suramadu).
* Relasi lintas pulau **hanya dipertahankan bila ada penyeberangan ferry mobil (ro-ro)**:
  Merak–Bakauheni, Ketapang–Gilimanuk, Padangbai–Lembar, Kayangan–Pototano, Sape–Labuan Bajo, Sape–Waikelo,
  Tanjung Api-Api–Tanjung Kalian, Sadai–Tanjung Ru, Bastiong–Sidangoli (semua ada sebagai `route=ferry` di OpenStreetMap;
  koordinat dermaga diambil dari sana). Rantai beberapa ferry dicari dengan Dijkstra antar pelabuhan.
* `km` relasi lintas pulau = max(garis lurus × 1,3, jarak jalan lewat pelabuhan). Ruas ferry tidak memakai baterai.
  Relasi diberi `ferry=true`, `via`, `ferry_km`. Lewat 384 km atau tanpa ferry → relasi dihapus.
* Hasil impor: 8.999 relasi lintas pulau → 8.829 lewat ferry, 170 dihapus (mis. Kalimantan–Sulawesi,
  Bintan–Sumatra, Sumenep–Lombok langsung, Bitung–Ternate).

Peta frontend tidak menggambar garis lurus. `GET /api/routes/geometry?ids=607,709,752` mengembalikan geometri per leg:
ruas darat dari OSRM (`router.project-osrm.org`, data OSM, di-cache di `backend/.cache/`) dan ruas ferry antar dermaga.
Jika OSRM tidak terjangkau, dipakai garis perkiraan yang tetap lewat pelabuhan. Frontend juga memperingatkan
bila jarak jalan nyata sebuah leg melebihi lompatan aman (model memakai estimasi garis lurus × 1,3).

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
| GET | `/cars?brand=&dc_only=` | daftar mobil untuk dropdown (sudah berisi `range_used_km` + `warnings`) |
| GET | `/cars/brands` | daftar merek |
| GET | `/cars/{car_id}` | detail mobil + range yang dipakai graf |
| GET | `/cars/range-standards` | faktor koreksi NEDC/CLTC/WLTP |
| GET | `/routes/geometry?ids=607,709,752` | geometri jalan nyata per leg (darat via OSRM, antar pulau hanya via ferry) |
| GET | `/routes/feasible-cars?from=&to=` | mobil apa saja yang bisa menempuh rute ini + jumlah berhenti |
| GET | `/graph/schema` | meta-graf (label, relasi, jumlah) |
| GET | `/graph/route?from=&to=&car_id=&context=3` | graf rute + SPKLU alternatif |
| GET | `/graph/neighborhood/{site_id}?range_km=&mesh=` | ego network satu SPKLU |
| GET | `/graph/region?provinces=&range_km=` | subgraf provinsi + tanda titik rawan & betweenness |
| GET | `/graph/removal/{site_id}?range_km=` | graf uji hapus (ditutup / terputus / tetangga) |
| GET | `/graph/cars?brand=` | graf (:Car)-[:MADE_BY]->(:Brand) |
| GET | `/graph/cypher/samples` | contoh query console |
| POST | `/graph/cypher` | Cypher console read-only, body `{"query": "..."}` → tabel + graf |

**Pakai mobil, bukan range manual.** Semua endpoint yang punya `range_km` juga menerima `car_id` (dan `range_basis=estimated|claimed`).
Respons lalu berisi `car` (info range) dan `warnings` (mis. mobil tanpa DC fast charging, soket GB/T).

**Format graf** (semua `/graph/*`), siap dipakai vis-network / Cytoscape / react-force-graph:

```json
{
  "nodes": [{"id": "s:80", "labels": ["Station"], "caption": "SPKLU PLN ULP LUBUK LINGGAU",
             "properties": {"site_id": 80, "kw": 60.0, "lat": -3.277164, "lon": 102.897732},
             "flags": {"critical": 78, "betweenness_rank": 1, "component": 6}}],
  "edges": [{"id": "r:56-80", "from": "s:56", "to": "s:80", "type": "REACHABLE",
             "properties": {"km": 194.9}, "flags": {}}],
  "meta":  {"view": "region", "range_km": 250, "node_count": 76, "edge_count": 633}
}
```

`flags` dipakai untuk pewarnaan: `role` (origin/stop/destination/alternative/center/neighbor), `in_path`,
`status` (removed/disconnected/neighbor), `critical` (jumlah SPKLU terputus), `betweenness_rank`, `component`, `dc_fast_charging`.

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

## Dataset mobil listrik (`data/ev_cars_indonesia.csv`)

42 varian dari 14 merek yang dijual di Indonesia. Setiap baris punya kolom `source_url` (berita otomotif atau situs resmi).

Range dari mobil ke graf:

1. `range_claimed_km` = klaim pabrikan, sesuai standar ujinya (`range_standard`).
2. `range_estimated_km` = klaim × faktor standar uji: WLTP 1,00 · NEDC 0,85 · CLTC 0,85 · MIDC 0,80 · klaim tanpa standar 0,85.
   Ini **asumsi**: NEDC/CLTC adalah siklus ringan yang umumnya ±15% lebih optimis dari WLTP.
3. Dibulatkan ke bawah per 10 km, lalu dibatasi 50–480 km (`range_used_km`).
4. Lompatan aman 80% tetap diterapkan seperti di report.

Peringatan otomatis:
- `dc_fast_charging = no` (mis. Wuling Air ev): graf hanya berisi SPKLU DC.
- `dc_connector = GB/T` (BinguoEV): mayoritas SPKLU memakai CCS2.
- range di atas 480 km dipotong ke 480 km.

Angka antar sumber kadang berbeda (kolom `notes`); konfirmasi ke situs resmi sebelum dipakai untuk klaim kuat.

## Cypher console

`POST /api/graph/cypher` menjalankan Cypher di transaksi **read-only** (penulisan ditolak Neo4j), dengan timeout
`CYPHER_TIMEOUT_S`, dan memblokir `dbms.*`, `LOAD CSV`, `apoc.load/export/cypher/periodic`, serta `gds.graph.project/drop`.
Aktifkan dengan `CYPHER_CONSOLE=true` di `.env`. Jangan aktifkan jika backend dibuka ke publik.

## Verifikasi terhadap report

| Uji | Report | API |
|---|---|---|
| Surabaya–Jakarta, berhenti per range 150…480 | 7, 6, 4, 3, 2, 2 | 7, 6, 4, 3, 2, 2 |
| Jakarta–Denpasar | 12, 8, 6, 5, 3, 3 | 12, 8, 6, 5, 3, 3 |
| Jakarta–Medan | –, –, 12, 9, 6, 5 | –, –, 12, 9, 6, 5 |
| Rute contoh 6.1 (range 300) | KM 575 A → KM 360 B → KM 164 B | sama (195,8 / 229,3 / 237,3 / 214,1 km) |
| Dijkstra Surabaya–Jakarta range 300 | 865 km, 5 berhenti | 866,1 km, 5 berhenti |
| Betweenness range 250 (top 3) | 0,185 / 0,184 / 0,177 | 0,185 / 0,184 / 0,178 |
| Komponen terbesar per range | 670, 676, 759, 759, 759, 761 | 670, 676, 759, 759, 759, **759** (lihat catatan) |
| Hapus Lubuk Linggau (range 250) | 78 terputus | 78 terputus |
| Titik rawan range 250 | LL (78), Langsa (8), Mentok (5) | LL (78), **Posko Bangko (77)**, Langsa (8), Mentok (5) |
| Titik rawan range 300 | Langsa (8) | Langsa (8) |

Catatan:
* Jumlah relasi 115.480 (report: 115.703). Sebagian karena pembulatan jari-jari bumi pada `point.distance`
  (tanpa aturan ferry: 115.650), sisanya karena 170 relasi yang menyeberang laut tanpa ferry dihapus.
* Komponen terbesar pada range 480 menjadi 759 (report: 761) karena 2 SPKLU Bintan (Tanjung Pinang) tidak
  punya ferry mobil ke Sumatra. Kalimantan dan Sulawesi juga kini menjadi komponen terpisah (42 dan 38).
  Semua hasil lain di tabel tidak berubah.
