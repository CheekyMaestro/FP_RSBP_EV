"""Import CSV SPKLU DC ke Neo4j (Q1 + Q2 di report).

Model graf:
  (:Station {site_id, name, kw, province, regency, n_stations, loc: point})
  (:Station)-[:REACHABLE {km, hop_cost}]->(:Station)  jika jarak jalan (garis lurus x 1.3) <= 384 km
  hop_cost = 100000 + km  -> Dijkstra pada hop_cost = paling sedikit berhenti, lalu km terpendek
"""
import csv
import time
from pathlib import Path

from . import db
from .constants import HOP_WEIGHT, MAX_EDGE_KM, ROAD_FACTOR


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
            s.regency = r.regency, s.n_stations = r.n_stations,
            s.loc = point({latitude: r.lat, longitude: r.lon})
        """,
        rows=rows,
    )

    # Q2: relasi :REACHABLE (jarak x 1.3, maksimal 384 km)
    db.query("MATCH (:Station)-[r:REACHABLE]->(:Station) DELETE r")
    db.query(
        """
        MATCH (a:Station), (b:Station)
        WHERE a.site_id < b.site_id
        WITH a, b, point.distance(a.loc, b.loc) / 1000.0 * $factor AS km
        WHERE km <= $max_km
        WITH a, b, round(km, 1) AS km
        CREATE (a)-[:REACHABLE {km: km, hop_cost: $hop_weight + km}]->(b)
        """,
        factor=ROAD_FACTOR,
        max_km=MAX_EDGE_KM,
        hop_weight=HOP_WEIGHT,
    )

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
        "seconds": round(time.time() - t0, 2),
    }
