from fastapi import APIRouter, Query

from ..constants import DEFAULT_RANGES, MAX_RANGE_KM, MIN_RANGE_KM
from ..graph_engine import engine

router = APIRouter(prefix="/routes", tags=["Routes (RQ1 & RQ2)"])

FROM_Q = Query(..., alias="from", description="site_id SPKLU asal")
TO_Q = Query(..., alias="to", description="site_id SPKLU tujuan")
RANGE_Q = Query(300, ge=MIN_RANGE_KM, le=MAX_RANGE_KM, description="Range mobil (km)")


@router.get("/fewest-stops", summary="RQ1: rute dengan berhenti paling sedikit")
def fewest_stops(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    range_km: int = RANGE_Q,
    method: str = Query("auto", pattern="^(auto|cypher)$",
                        description="auto = GDS (berhenti min, lalu km terpendek); cypher = query shortestPath Q3 report"),
):
    return engine.fewest_stops(from_id, to_id, range_km, method)


@router.get("/shortest-distance", summary="RQ1: rute jarak terpendek (Dijkstra)")
def shortest_distance(from_id: int = FROM_Q, to_id: int = TO_Q, range_km: int = RANGE_Q):
    return engine.shortest_distance(from_id, to_id, range_km)


@router.get("/compare", summary="RQ1: bandingkan paling sedikit berhenti vs jarak terpendek")
def compare(from_id: int = FROM_Q, to_id: int = TO_Q, range_km: int = RANGE_Q):
    fewest = engine.fewest_stops(from_id, to_id, range_km)
    shortest = engine.shortest_distance(from_id, to_id, range_km)
    diff = None
    if fewest["found"] and shortest["found"]:
        diff = {
            "extra_km_for_fewest_stops": round(fewest["total_km"] - shortest["total_km"], 1),
            "stops_saved": shortest["stops"] - fewest["stops"],
        }
    return {"range_km": range_km, "fewest_stops": fewest, "shortest_distance": shortest, "difference": diff}


@router.get("/range-sweep", summary="RQ2: jumlah berhenti untuk berbagai range mobil")
def range_sweep(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    ranges: list[int] = Query(DEFAULT_RANGES, description="Daftar range (km), boleh diulang: ?ranges=200&ranges=300"),
    include_path: bool = Query(False, description="Sertakan detail path tiap range"),
):
    results = []
    min_feasible = None
    for r in sorted(set(ranges)):
        if not (MIN_RANGE_KM <= r <= MAX_RANGE_KM):
            continue
        res = engine.fewest_stops(from_id, to_id, r)
        if res["found"] and min_feasible is None:
            min_feasible = r
        if not include_path:
            res = {k: v for k, v in res.items() if k != "path"}
        results.append(res)
    return {
        "from": from_id,
        "to": to_id,
        "min_feasible_range_km": min_feasible,
        "results": results,
    }
