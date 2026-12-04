from fastapi import APIRouter, Query

from .. import db
from ..cars import CAR_MAP, car_range, resolve_range
from ..constants import DEFAULT_RANGES, MAX_RANGE_KM, MIN_RANGE_KM
from ..geometry import route_geometry
from ..graph_engine import engine

router = APIRouter(prefix="/routes", tags=["Routes (RQ1 & RQ2)"])

FROM_Q = Query(..., alias="from", description="site_id SPKLU asal")
TO_Q = Query(..., alias="to", description="site_id SPKLU tujuan")
RANGE_Q = Query(None, ge=MIN_RANGE_KM, le=MAX_RANGE_KM,
                description="Range mobil (km). Diabaikan jika car_id diisi. Default 300.")
CAR_Q = Query(None, description="car_id dari /api/cars: range diambil otomatis dari mobil")
BASIS_Q = Query("estimated", pattern="^(estimated|claimed)$",
                description="estimated = range dikoreksi sesuai standar uji; claimed = klaim pabrikan")
DEFAULT_RANGE = 300


def _with_car(result: dict, car: dict | None) -> dict:
    result["car"] = car
    result["warnings"] = car["warnings"] if car else []
    return result


@router.get("/fewest-stops", summary="RQ1: rute dengan berhenti paling sedikit")
def fewest_stops(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    range_km: int | None = RANGE_Q,
    car_id: str | None = CAR_Q,
    range_basis: str = BASIS_Q,
    method: str = Query("auto", pattern="^(auto|cypher)$",
                        description="auto = GDS (berhenti min, lalu km terpendek); cypher = query shortestPath Q3 report"),
):
    rng, car = resolve_range(range_km, car_id, range_basis, DEFAULT_RANGE)
    return _with_car(engine.fewest_stops(from_id, to_id, rng, method), car)


@router.get("/shortest-distance", summary="RQ1: rute jarak terpendek (Dijkstra)")
def shortest_distance(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    range_km: int | None = RANGE_Q,
    car_id: str | None = CAR_Q,
    range_basis: str = BASIS_Q,
):
    rng, car = resolve_range(range_km, car_id, range_basis, DEFAULT_RANGE)
    return _with_car(engine.shortest_distance(from_id, to_id, rng), car)


@router.get("/compare", summary="RQ1: bandingkan paling sedikit berhenti vs jarak terpendek")
def compare(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    range_km: int | None = RANGE_Q,
    car_id: str | None = CAR_Q,
    range_basis: str = BASIS_Q,
):
    rng, car = resolve_range(range_km, car_id, range_basis, DEFAULT_RANGE)
    fewest = engine.fewest_stops(from_id, to_id, rng)
    shortest = engine.shortest_distance(from_id, to_id, rng)
    diff = None
    if fewest["found"] and shortest["found"]:
        diff = {
            "extra_km_for_fewest_stops": round(fewest["total_km"] - shortest["total_km"], 1),
            "stops_saved": shortest["stops"] - fewest["stops"],
        }
    return _with_car(
        {"range_km": rng, "fewest_stops": fewest, "shortest_distance": shortest, "difference": diff}, car
    )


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


@router.get("/feasible-cars", summary="RQ2 versi mobil: mobil apa saja yang bisa menempuh rute ini?")
def feasible_cars(
    from_id: int = FROM_Q,
    to_id: int = TO_Q,
    range_basis: str = BASIS_Q,
    dc_only: bool = Query(True, description="Hanya mobil yang mendukung DC fast charging"),
):
    engine.ensure_station(from_id, to_id)
    cars = [r["c"] for r in db.query(f"MATCH (c:Car) RETURN {CAR_MAP} AS c ORDER BY c.brand, c.model, c.variant")]
    cache: dict[int, dict] = {}
    out = []
    for c in cars:
        if dc_only and c["dc_fast_charging"] == "no":
            continue
        info = car_range(c, range_basis)
        rng = info["range_used_km"]
        if rng not in cache:
            cache[rng] = engine.fewest_stops(from_id, to_id, rng)
        r = cache[rng]
        out.append(
            {
                **{k: info[k] for k in ("car_id", "name", "range_claimed_km", "range_standard",
                                         "range_used_km", "dc_fast_charging", "dc_connector", "warnings")},
                "brand": c["brand"],
                "feasible": r["found"],
                "stops": r["stops"],
                "total_km": r["total_km"],
            }
        )
    out.sort(key=lambda x: (not x["feasible"], x["stops"] if x["stops"] is not None else 999, x["range_used_km"]))
    feasible = [x for x in out if x["feasible"]]
    return {
        "from": from_id,
        "to": to_id,
        "range_basis": range_basis,
        "cars_checked": len(out),
        "cars_feasible": len(feasible),
        "min_range_needed_km": min((x["range_used_km"] for x in feasible), default=None),
        "cars": out,
    }


@router.get("/geometry", summary="Geometri jalan nyata per leg untuk peta (darat via OSRM, laut hanya via ferry)")
def geometry(ids: str = Query(..., description="site_id berurutan dipisah koma, mis. 607,612,752")):
    seq = [int(x) for x in ids.split(",") if x.strip()]
    if len(seq) < 2:
        return {"source": "none", "legs": []}
    engine.ensure_station(*seq)
    st = engine.stations_by_ids(seq)
    return route_geometry([st[i] for i in seq])
