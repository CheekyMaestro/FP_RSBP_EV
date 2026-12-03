from fastapi import APIRouter, Query

from ..constants import DEFAULT_RANGES, MAX_RANGE_KM, MIN_RANGE_KM
from ..graph_engine import engine

router = APIRouter(prefix="/analysis", tags=["Analysis (RQ3)"])

RANGE_Q = Query(250, ge=MIN_RANGE_KM, le=MAX_RANGE_KM, description="Range mobil (km)")


@router.get("/betweenness", summary="Betweenness centrality (SPKLU paling sering jadi perantara)")
def betweenness(range_km: int = RANGE_Q, limit: int = Query(10, ge=1, le=900)):
    return {
        "range_km": range_km,
        "engine": engine.engine_name,
        "top": engine.betweenness(range_km, limit),
    }


@router.get("/components", summary="Komponen terhubung (WCC) untuk satu range")
def components(
    range_km: int = RANGE_Q,
    top: int = Query(10, ge=1, le=900),
    include_station_map: bool = Query(False, description="Sertakan peta site_id -> component (untuk mewarnai peta)"),
):
    res = engine.component_summary(range_km, top)
    if not include_station_map:
        res.pop("station_component")
    return res


@router.get("/removal-impact", summary="Uji hapus: SPKLU mana yang terputus jika satu SPKLU tutup")
def removal_impact(
    site_id: int = Query(..., description="site_id SPKLU yang 'ditutup'"),
    range_km: int = RANGE_Q,
):
    return engine.removal_impact(range_km, site_id)


@router.get("/critical-points", summary="RQ3: titik rawan untuk satu range")
def critical_points(
    range_km: int = RANGE_Q,
    min_disconnected: int = Query(5, ge=1, description="Minimal SPKLU terputus agar disebut rawan"),
    candidates: int = Query(20, ge=1, le=200, description="Jumlah kandidat dari betweenness"),
    scope: str = Query("main", pattern="^(main|all)$", description="main = hanya jaringan utama (seperti report), all = semua komponen"),
):
    return engine.critical_points(range_km, min_disconnected, candidates, scope)


@router.get("/critical-points/sweep", summary="RQ3: titik rawan untuk berbagai range (Tabel 2 report)")
def critical_sweep(
    ranges: list[int] = Query(DEFAULT_RANGES),
    min_disconnected: int = Query(5, ge=1),
    candidates: int = Query(20, ge=1, le=200),
    scope: str = Query("main", pattern="^(main|all)$", description="main = hanya jaringan utama (seperti report), all = semua komponen"),
):
    out = []
    for r in sorted(set(ranges)):
        if MIN_RANGE_KM <= r <= MAX_RANGE_KM:
            res = engine.critical_points(r, min_disconnected, candidates, scope)
            out.append(
                {
                    "range_km": r,
                    "largest_component": res["largest_component"],
                    "critical_points": [
                        {"site_id": c["site_id"], "name": c["name"], "province": c["province"],
                         "disconnected_count": c["disconnected_count"]}
                        for c in res["critical_points"]
                    ],
                }
            )
    return {"engine": engine.engine_name, "scope": scope, "results": out}
