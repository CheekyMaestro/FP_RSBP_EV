from fastapi import APIRouter, Query

from .. import db
from ..config import settings
from ..constants import (
    CITY_PRESETS, DEFAULT_RANGES, MAX_EDGE_KM, MAX_RANGE_KM, MIN_RANGE_KM,
    ROAD_FACTOR, SAFE_HOP_RATIO,
)
from ..graph_engine import engine
from ..cars import import_cars
from ..importer import import_sites

router = APIRouter(tags=["Meta"])


@router.get("/health", summary="Status backend + koneksi Neo4j")
def health():
    try:
        db.get_driver().verify_connectivity()
        counts = db.query_one(
            "OPTIONAL MATCH (s:Station) WITH count(s) AS nodes "
            "OPTIONAL MATCH ()-[r:REACHABLE]->() RETURN nodes, count(r) AS relationships"
        )
        return {
            "status": "ok",
            "neo4j": settings.neo4j_uri,
            "gds_version": engine.gds_version,
            "analytics_engine": engine.engine_name,
            "nodes": counts["nodes"],
            "relationships": counts["relationships"],
            "data_loaded": counts["nodes"] > 0,
        }
    except Exception as e:  # noqa: BLE001
        return {"status": "error", "neo4j": settings.neo4j_uri, "detail": str(e)}


@router.get("/config", summary="Asumsi model yang dipakai")
def config():
    return {
        "road_factor": ROAD_FACTOR,
        "safe_hop_ratio": SAFE_HOP_RATIO,
        "max_edge_km": MAX_EDGE_KM,
        "min_range_km": MIN_RANGE_KM,
        "max_range_km": MAX_RANGE_KM,
        "default_ranges": DEFAULT_RANGES,
        "city_presets": CITY_PRESETS,
    }


@router.get("/stats", summary="Ringkasan data untuk dashboard")
def stats():
    total = db.query_one(
        """
        MATCH (s:Station)
        RETURN count(s) AS sites, sum(s.n_stations) AS stations,
               round(avg(s.kw), 1) AS avg_kw, max(s.kw) AS max_kw,
               count(DISTINCT s.province) AS provinces
        """
    )
    rel = db.query_one("MATCH ()-[r:REACHABLE]->() RETURN count(r) AS n, round(avg(r.km),1) AS avg_km")
    by_prov = db.query(
        """
        MATCH (s:Station)
        RETURN s.province AS province, count(s) AS sites, round(avg(s.kw),1) AS avg_kw
        ORDER BY sites DESC
        """
    )
    tiers = db.query(
        """
        MATCH (s:Station)
        WITH CASE WHEN s.kw < 50 THEN 'DC fast (25-49 kW)'
                  WHEN s.kw < 100 THEN 'DC rapid (50-99 kW)'
                  ELSE 'DC ultra-rapid (>=100 kW)' END AS tier
        RETURN tier, count(*) AS sites ORDER BY tier
        """
    )
    return {
        **total,
        "reachable_relationships": rel["n"],
        "avg_reachable_km": rel["avg_km"],
        "by_province": by_prov,
        "by_power_tier": tiers,
    }


@router.get("/provinces", summary="Daftar provinsi")
def provinces():
    rows = db.query("MATCH (s:Station) RETURN DISTINCT s.province AS p ORDER BY p")
    return {"provinces": [r["p"] for r in rows]}


@router.post("/admin/import", summary="Import ulang CSV ke Neo4j (hapus data lama)")
def admin_import(reset: bool = Query(True)):
    result = import_sites(settings.data_csv, reset=reset)
    result.update(import_cars(settings.cars_csv, reset=reset))
    engine.reset_cache()
    return result
