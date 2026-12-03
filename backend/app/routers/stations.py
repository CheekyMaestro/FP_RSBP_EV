from fastapi import APIRouter, HTTPException, Query

from .. import db
from ..constants import CITY_PRESETS, MAX_RANGE_KM, MIN_RANGE_KM, hop_limit

router = APIRouter(tags=["Stations"])

RANGE_Q = Query(300, ge=MIN_RANGE_KM, le=MAX_RANGE_KM, description="Range mobil (km)")


@router.get("/stations", summary="Semua SPKLU (untuk ditampilkan di peta)")
def list_stations(
    province: str | None = Query(None, description="Filter nama provinsi (persis)"),
    min_kw: float | None = Query(None, description="Daya minimum (kW)"),
):
    rows = db.query(
        f"""
        MATCH (s:Station)
        WHERE ($province IS NULL OR s.province = $province)
          AND ($min_kw IS NULL OR s.kw >= $min_kw)
        RETURN {db.station_map('s')} AS s ORDER BY s.site_id
        """,
        province=province, min_kw=min_kw,
    )
    return {"count": len(rows), "stations": [r["s"] for r in rows]}


@router.get("/stations/search", summary="Cari SPKLU berdasarkan nama / kota / provinsi")
def search_stations(q: str = Query(..., min_length=2), limit: int = Query(20, ge=1, le=100)):
    rows = db.query(
        f"""
        MATCH (s:Station)
        WHERE toLower(s.name) CONTAINS toLower($q)
           OR toLower(s.regency) CONTAINS toLower($q)
           OR toLower(s.province) CONTAINS toLower($q)
        RETURN {db.station_map('s')} AS s
        ORDER BY CASE WHEN toLower(s.name) CONTAINS toLower($q) THEN 0 ELSE 1 END, s.name
        LIMIT $limit
        """,
        q=q, limit=limit,
    )
    return {"count": len(rows), "stations": [r["s"] for r in rows]}


@router.get("/stations/nearest", summary="SPKLU terdekat dari suatu koordinat")
def nearest_stations(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    limit: int = Query(5, ge=1, le=50),
):
    rows = db.query(
        f"""
        MATCH (s:Station)
        WITH s, point.distance(s.loc, point({{latitude: $lat, longitude: $lon}})) / 1000.0 AS km
        RETURN {db.station_map('s')} AS s, round(km, 1) AS straight_km
        ORDER BY km LIMIT $limit
        """,
        lat=lat, lon=lon, limit=limit,
    )
    return {"stations": [{**r["s"], "straight_line_km": r["straight_km"]} for r in rows]}


@router.get("/stations/{site_id}", summary="Detail satu SPKLU")
def get_station(site_id: int):
    row = db.query_one(
        f"""
        MATCH (s:Station {{site_id: $id}})
        OPTIONAL MATCH (s)-[r:REACHABLE]-()
        RETURN {db.station_map('s')} AS s, count(r) AS degree_384km
        """,
        id=site_id,
    )
    if not row:
        raise HTTPException(404, f"Station site_id={site_id} tidak ditemukan")
    return {**row["s"], "degree_384km": row["degree_384km"]}


@router.get("/stations/{site_id}/reachable", summary="SPKLU yang bisa dicapai dengan sekali ngecas")
def reachable_from(site_id: int, range_km: int = RANGE_Q, limit: int = Query(200, ge=1, le=1000)):
    hop = hop_limit(range_km)
    if not db.query_one("MATCH (s:Station {site_id: $id}) RETURN s.site_id AS id", id=site_id):
        raise HTTPException(404, f"Station site_id={site_id} tidak ditemukan")
    rows = db.query(
        f"""
        MATCH (s:Station {{site_id: $id}})-[r:REACHABLE]-(n:Station)
        WHERE r.km <= $hop
        RETURN {db.station_map('n')} AS n, r.km AS km
        ORDER BY km LIMIT $limit
        """,
        id=site_id, hop=hop, limit=limit,
    )
    return {
        "site_id": site_id,
        "range_km": range_km,
        "max_hop_km": hop,
        "count": len(rows),
        "neighbors": [{**r["n"], "road_km": r["km"]} for r in rows],
    }


@router.get("/cities", tags=["Meta"], summary="Preset kota -> SPKLU acuan (dipakai di report)")
def city_presets():
    return {"cities": [{"key": k, **v} for k, v in CITY_PRESETS.items()]}
