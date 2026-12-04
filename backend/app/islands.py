"""Pulau & penyeberangan ferry (asumsi model untuk relasi lintas pulau).

Masalah: relasi :REACHABLE dibuat dari jarak garis lurus x 1.3. Untuk dua SPKLU di
pulau yang berbeda, garis lurus itu melintasi laut, padahal mobil tidak bisa
menyeberang laut kecuali naik kapal ferry (ro-ro).

Aturan yang dipakai:
  * Setiap SPKLU diberi properti `island`.
  * Relasi lintas pulau hanya dipertahankan bila ada rantai penyeberangan ferry
    mobil antar pulau tersebut (tabel FERRIES). Perjalanan dimodelkan:
        SPKLU A --jalan--> pelabuhan --ferry--> pelabuhan --jalan--> SPKLU B
  * `km` relasi lintas pulau = jarak JALAN saja (ferry tidak memakai baterai),
    dihitung via pelabuhan (garis lurus x 1.3 per ruas darat). Bila > 384 km
    atau tidak ada ferry, relasi dihapus.
  * Properti tambahan relasi: ferry=true, ferry_km, via (nama penyeberangan).

Koordinat pelabuhan adalah perkiraan (cukup untuk estimasi jarak & gambar peta).
"""
from __future__ import annotations

import heapq
import math

from .constants import ROAD_FACTOR

SUMATRA = {"Aceh", "Sumatera Utara", "Sumatera Barat", "Riau", "Jambi", "Sumatera Selatan", "Bengkulu", "Lampung"}
JAWA = {"Banten", "DKI Jakarta", "Jawa Barat", "Jawa Tengah", "DI Yogyakarta", "Jawa Timur"}  # Madura via Suramadu
KALIMANTAN = {"Kalimantan Barat", "Kalimantan Selatan", "Kalimantan Tengah", "Kalimantan Timur", "Kalimantan Utara"}
SULAWESI = {"Sulawesi Selatan", "Sulawesi Barat", "Sulawesi Tengah", "Sulawesi Tenggara", "Gorontalo", "Sulawesi Utara"}


def island_of(province: str, regency: str, lat: float, lon: float, name: str = "") -> str:
    p, r = province, regency
    if p in SUMATRA:
        return "Sumatra"
    if p in JAWA:
        return "Jawa"
    if p in KALIMANTAN:
        return "Kalimantan"
    if p in SULAWESI:
        return "Sulawesi"
    if p == "Bali":
        return "Bali"
    if p == "Kepulauan Bangka Belitung":
        return "Belitung" if lon > 107.0 else "Bangka"
    if p == "Kepulauan Riau":
        return "Bintan" if lon > 104.2 else "Batam"
    if p == "Nusa Tenggara Barat":
        return "Sumbawa" if lon > 116.75 else "Lombok"
    if p == "Nusa Tenggara Timur":
        if lat < -9.3 and lon < 120.9:
            return "Sumba"
        if lon < 123.4 and lat > -9.0:
            return "Flores"
        return "Timor"
    if p == "Maluku":
        return "Ambon"
    if p == "Maluku Utara":
        if lon < 127.42 and lat > 0.7:
            return "Ternate"
        return "Halmahera"   # termasuk Sofifi (Kota Tidore Kepulauan tapi di daratan Halmahera)
    if p in ("Papua", "Papua Barat"):
        return "Papua"
    return p


# Penyeberangan ferry mobil (ro-ro) utama: (nama, pulau1, (lat, lon) pelabuhan1, pulau2, (lat, lon) pelabuhan2)
FERRIES = [   # koordinat dermaga dari jalur ferry OpenStreetMap (route=ferry)
    ("Merak–Bakauheni", "Jawa", (-5.9269, 105.9940), "Sumatra", (-5.8663, 105.7573)),
    ("Ketapang–Gilimanuk", "Jawa", (-8.1459, 114.4015), "Bali", (-8.1623, 114.4352)),
    ("Padangbai–Lembar", "Bali", (-8.5339, 115.5096), "Lombok", (-8.7300, 116.0771)),
    ("Kayangan–Pototano", "Lombok", (-8.4849, 116.6745), "Sumbawa", (-8.5200, 116.8330)),
    ("Sape–Labuan Bajo", "Sumbawa", (-8.5726, 119.0218), "Flores", (-8.4921, 119.8751)),
    ("Sape–Waikelo", "Sumbawa", (-8.5726, 119.0218), "Sumba", (-9.3845, 119.2293)),
    ("Tanjung Api-Api–Tanjung Kalian", "Sumatra", (-2.3699, 104.8043), "Bangka", (-2.0849, 105.1336)),
    ("Sadai–Tanjung Ru", "Bangka", (-3.0051, 106.7397), "Belitung", (-2.9367, 107.5297)),
    ("Bastiong–Sidangoli", "Ternate", (0.7638, 127.3763), "Halmahera", (0.8859, 127.4994)),
]


def _hav(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def _ports():
    """node pelabuhan: (id) -> (island, (lat, lon)); edges ferry antar pelabuhan."""
    nodes, ferry_edges = {}, []
    for i, (name, i1, p1, i2, p2) in enumerate(FERRIES):
        a, b = f"f{i}a", f"f{i}b"
        nodes[a] = (i1, p1, name.split("–")[0])
        nodes[b] = (i2, p2, name.split("–")[1])
        ferry_edges.append((a, b, name))
    return nodes, ferry_edges


PORT_NODES, FERRY_EDGES = _ports()


def crossing(a_isl: str, a_pt: tuple[float, float], b_isl: str, b_pt: tuple[float, float]):
    """Rute termurah (jarak JALAN minimum) dari A ke B lewat pelabuhan ferry.

    Return dict {road_km, ferry_km, via: [nama ferry], waypoints: [{lat, lon, kind, name}],
    segments: [{kind: road|ferry, km}]} atau None bila tidak ada penyeberangan.
    """
    if a_isl == b_isl:
        return None
    nodes = dict(PORT_NODES)
    nodes["A"] = (a_isl, a_pt, "asal")
    nodes["B"] = (b_isl, b_pt, "tujuan")
    adj: dict[str, list] = {k: [] for k in nodes}
    keys = list(nodes)
    for i, u in enumerate(keys):            # ruas darat: dua titik di pulau yang sama
        for v in keys[i + 1:]:
            if nodes[u][0] == nodes[v][0]:
                km = _hav(nodes[u][1], nodes[v][1]) * ROAD_FACTOR
                adj[u].append((v, km, "road", None))
                adj[v].append((u, km, "road", None))
    for u, v, name in FERRY_EDGES:          # ruas ferry: tidak memakai baterai (biaya 0)
        adj[u].append((v, 0.0, "ferry", name))
        adj[v].append((u, 0.0, "ferry", name))

    dist, prev, pq = {"A": 0.0}, {}, [(0.0, "A")]
    while pq:
        d, u = heapq.heappop(pq)
        if u == "B":
            break
        if d > dist.get(u, math.inf):
            continue
        for v, w, kind, name in adj[u]:
            nd = d + w
            if nd < dist.get(v, math.inf) - 1e-9:
                dist[v], prev[v] = nd, (u, kind, name)
                heapq.heappush(pq, (nd, v))
    if "B" not in dist:
        return None

    chain, cur = [], "B"
    while cur != "A":
        u, kind, name = prev[cur]
        chain.append((u, cur, kind, name))
        cur = u
    chain.reverse()
    waypoints, segments, via, ferry_km = [], [], [], 0.0
    for u, v, kind, name in chain:
        km = _hav(nodes[u][1], nodes[v][1])
        if kind == "ferry":
            via.append(name)
            ferry_km += km
            segments.append({"kind": "ferry", "km": round(km, 1), "name": name})
        else:
            segments.append({"kind": "road", "km": round(km * ROAD_FACTOR, 1)})
        if v != "B":
            waypoints.append({"lat": nodes[v][1][0], "lon": nodes[v][1][1], "kind": "port", "name": nodes[v][2]})
    return {
        "road_km": round(dist["B"], 1),
        "ferry_km": round(ferry_km, 1),
        "via": via,
        "waypoints": waypoints,
        "segments": segments,
    }
