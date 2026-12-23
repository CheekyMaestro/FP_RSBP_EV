"""Import CSV SPKLU DC ke Neo4j (Q1 + Q2 di report).

Model graf:
  (:Station {site_id, name, kw, province, regency, n_stations, loc: point})
  (:Station)-[:REACHABLE {km, hop_cost}]->(:Station)  jika jarak jalan (garis lurus x 1.3) <= 384 km
  hop_cost = 100000 + km  -> Dijkstra pada hop_cost = paling sedikit berhenti, lalu km terpendek

Relasi lintas pulau (lihat app/islands.py): mobil tidak bisa lewat laut, jadi relasi
antar pulau hanya dipertahankan bila ada penyeberangan ferry mobil, dengan
  km = max(garis lurus x 1.3, jarak jalan lewat pelabuhan)   (ferry tidak memakai baterai)
  ferry = true, via = "Ketapang–Gilimanuk", ferry_km
Relasi lintas pulau tanpa ferry (mis. Kalimantan–Sulawesi, Bintan–Sumatra) dihapus.
"""
import csv
import time
from pathlib import Path

from . import db
from .constants import HOP_WEIGHT, MAX_EDGE_KM, ROAD_FACTOR
from .islands import crossing, island_of


def read_sites(csv_path: Path) -> list[dict]:
    rows = []
    with open(csv_path, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            rows.append(
                {
                    "site_id": int(r["site_id"]),
                    "name": r["name"].strip(),
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                    "province": r["prov"].strip(),
                    "regency": r["reg"].strip(),
                    "kw": float(r["kw"]),
                    "n_stations": int(r.get("n_stations") or 1),
                }
            )
            rows[-1]["island"] = island_of(
                rows[-1]["province"], rows[-1]["regency"], rows[-1]["lat"], rows[-1]["lon"], rows[-1]["name"]
            )
    return rows


def import_sites(csv_path: Path, reset: bool = True) -> dict:
    t0 = time.time()
    rows = read_sites(csv_path)

    if reset:
        db.query("MATCH (s:Station) DETACH DELETE s")

    db.query(
        "CREATE CONSTRAINT station_site_id IF NOT EXISTS "
        "FOR (s:Station) REQUIRE s.site_id IS UNIQUE"
    )
    db.query("CREATE INDEX station_name IF NOT EXISTS FOR (s:Station) ON (s.name)")
    db.query("CREATE INDEX station_province IF NOT EXISTS FOR (s:Station) ON (s.province)")

    # Q1: node :Station
    db.query(
        """
        UNWIND $rows AS r
        MERGE (s:Station {site_id: r.site_id})
        SET s.name = r.name, s.kw = r.kw, s.province = r.province,
            s.regency = r.regency, s.n_stations = r.n_stations, s.island = r.island,
            s.loc = point({latitude: r.lat, longitude: r.lon})
        """,
        rows=rows,
    )

    # Q2: relasi :REACHABLE (jarak x 1.3, maksimal 384 km)
    db.query("MATCH (:Station)-[r:REACHABLE]->(:Station) DELETE r")
    # Dibuat per 50 SPKLU asal supaya tiap transaksi kecil (batas memori Neo4j AuraDB Free)
    ids = sorted(r["site_id"] for r in rows)
    for i in range(0, len(ids), 50):
        db.query(
            """
            UNWIND $ids AS sid
            MATCH (a:Station {site_id: sid}), (b:Station)
            WHERE a.site_id < b.site_id
            WITH a, b, point.distance(a.loc, b.loc) / 1000.0 * $factor AS km
            WHERE km <= $max_km
            WITH a, b, round(km, 1) AS km
            CREATE (a)-[:REACHABLE {km: km, hop_cost: $hop_weight + km}]->(b)
            """,
            ids=ids[i:i + 50],
            factor=ROAD_FACTOR,
            max_km=MAX_EDGE_KM,
            hop_weight=HOP_WEIGHT,
        )

    sea = fix_sea_crossings()

    counts = db.query_one(
        """
        MATCH (s:Station) WITH count(s) AS nodes
        MATCH ()-[r:REACHABLE]->() RETURN nodes, count(r) AS relationships
        """
    )
    return {
        "csv": str(csv_path),
        "rows_in_csv": len(rows),
        "nodes": counts["nodes"],
        "relationships": counts["relationships"],
        "sea_crossings": sea,
        "seconds": round(time.time() - t0, 2),
    }


def fix_sea_crossings() -> dict:
    """Perbaiki relasi :REACHABLE yang menyeberang laut (lihat docstring modul)."""
    edges = db.query(
        """
        MATCH (a:Station)-[r:REACHABLE]->(b:Station) WHERE a.island <> b.island
        RETURN elementId(r) AS rid, r.km AS km, a.island AS ai, b.island AS bi,
               a.loc.latitude AS alat, a.loc.longitude AS alon,
               b.loc.latitude AS blat, b.loc.longitude AS blon
        """
    )
    keep, drop = [], []
    for e in edges:
        c = crossing(e["ai"], (e["alat"], e["alon"]), e["bi"], (e["blat"], e["blon"]))
        km = round(max(e["km"], c["road_km"]), 1) if c else None
        if km is None or km > MAX_EDGE_KM:
            drop.append(e["rid"])
        else:
            keep.append({"rid": e["rid"], "km": km, "via": " + ".join(c["via"]), "ferry_km": c["ferry_km"]})
    if drop:
        db.query("UNWIND $ids AS id MATCH ()-[r]->() WHERE elementId(r) = id DELETE r", ids=drop)
    if keep:
        db.query(
            """
            UNWIND $rows AS x MATCH ()-[r]->() WHERE elementId(r) = x.rid
            SET r.km = x.km, r.hop_cost = $hw + x.km, r.ferry = true, r.via = x.via, r.ferry_km = x.ferry_km
            """,
            rows=keep, hw=HOP_WEIGHT,
        )
    return {"cross_island": len(edges), "kept_via_ferry": len(keep), "removed_no_ferry": len(drop)}
