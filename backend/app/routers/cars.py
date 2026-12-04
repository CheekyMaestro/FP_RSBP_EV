from fastapi import APIRouter, Query

from .. import db
from ..cars import CAR_MAP, car_range, get_car
from ..constants import RANGE_STANDARD_FACTOR, RANGE_STANDARD_LABEL

router = APIRouter(prefix="/cars", tags=["Cars (mobil listrik)"])


@router.get("", summary="Daftar mobil listrik (untuk dropdown)")
def list_cars(
    brand: str | None = Query(None),
    dc_only: bool = Query(False, description="Hanya mobil yang mendukung DC fast charging"),
    range_basis: str = Query("estimated", pattern="^(estimated|claimed)$"),
):
    rows = db.query(
        f"""
        MATCH (c:Car)
        WHERE ($brand IS NULL OR c.brand = $brand)
          AND (NOT $dc_only OR c.dc_fast_charging = 'yes')
        RETURN {CAR_MAP} AS c ORDER BY c.brand, c.model, c.variant
        """,
        brand=brand, dc_only=dc_only,
    )
    cars = []
    for r in rows:
        c = r["c"]
        info = car_range(c, range_basis)
        cars.append({
            **c,
            "label": f"{c['brand']} {c['model']} {c['variant']}",
            "range_used_km": info["range_used_km"],
            "warnings": info["warnings"],
        })
    return {"count": len(cars), "range_basis": range_basis, "cars": cars}


@router.get("/brands", summary="Daftar merek")
def brands():
    rows = db.query(
        "MATCH (c:Car)-[:MADE_BY]->(b:Brand) RETURN b.name AS brand, count(c) AS models ORDER BY brand"
    )
    return {"brands": rows}


@router.get("/range-standards", summary="Faktor koreksi standar uji range (asumsi)")
def range_standards():
    return {
        "note": "range_estimated_km = range_claimed_km x faktor. Lompatan aman 80% tetap diterapkan setelahnya.",
        "standards": [
            {"standard": k, "factor": v, "label": RANGE_STANDARD_LABEL[k]} for k, v in RANGE_STANDARD_FACTOR.items()
        ],
    }


@router.get("/{car_id}", summary="Detail mobil + range yang dipakai di graf")
def car_detail(car_id: str, range_basis: str = Query("estimated", pattern="^(estimated|claimed)$")):
    car = get_car(car_id)
    return {**car, "graph_range": car_range(car, range_basis)}
