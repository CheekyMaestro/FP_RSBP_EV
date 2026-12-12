from fastapi import APIRouter, HTTPException, Query
from neo4j.exceptions import ClientError
from pydantic import BaseModel, Field

from .. import graph_view as gv
from ..cars import resolve_range
from ..constants import MAX_RANGE_KM, MIN_RANGE_KM
from ..graph_engine import engine

router = APIRouter(prefix="/graph", tags=["Graph view (ala Neo4j Browser)"])

RANGE_Q = Query(None, ge=MIN_RANGE_KM, le=MAX_RANGE_KM, description="Range mobil (km)")
CAR_Q = Query(None, description="car_id: range diambil dari mobil")
BASIS_Q = Query("estimated", pattern="^(estimated|claimed)$")


@router.get("/schema", summary="Meta-graf: label, relasi, jumlah (seperti db.schema.visualization)")
def schema():
    return gv.schema()


@router.get("/route", summary="Graf rute: path + SPKLU alternatif di sekitarnya")
def route(
    from_id: int = Query(..., alias="from"),
    to_id: int = Query(..., alias="to"),
    range_km: int | None = RANGE_Q, car_id: str | None = CAR_Q, range_basis: str = BASIS_Q,
    algorithm: str = Query("fewest_stops", pattern="^(fewest_stops|dijkstra)$"),
    context: int = Query(3, ge=0, le=10, description="Jumlah SPKLU alternatif per titik path"),
):
    rng, car = resolve_range(range_km, car_id, range_basis, 300)
    r = engine.fewest_stops(from_id, to_id, rng) if algorithm == "fewest_stops" \
        else engine.shortest_distance(from_id, to_id, rng)
    g = gv.route_graph(r, context)
    g["meta"].update(algorithm=algorithm, car=car)
    return g


@router.get("/neighborhood/{site_id}", summary="Ego network: SPKLU yang terjangkau sekali ngecas")
def neighborhood(
    site_id: int,
    range_km: int | None = RANGE_Q, car_id: str | None = CAR_Q, range_basis: str = BASIS_Q,
    limit: int = Query(25, ge=1, le=200),
    mesh: bool = Query(False, description="Tampilkan juga relasi antar tetangga"),
):
    rng, car = resolve_range(range_km, car_id, range_basis, 250)
    g = gv.neighborhood(site_id, rng, limit, mesh)
    g["meta"]["car"] = car
    return g


@router.get("/region", summary="Subgraf provinsi; titik rawan & betweenness ditandai")
def region(
    provinces: list[str] = Query(..., description="Boleh diulang: ?provinces=Jambi&provinces=Riau"),
    range_km: int | None = RANGE_Q, car_id: str | None = CAR_Q, range_basis: str = BASIS_Q,
    max_edges: int = Query(3000, ge=1, le=20000),
    highlight: bool = Query(True),
    edges: str = Query("backbone", pattern="^(backbone|all)$",
                       description="backbone = ringkas (minimum spanning forest + 2 tetangga terdekat), all = semua relasi"),
):
    rng, car = resolve_range(range_km, car_id, range_basis, 250)
    g = gv.region(provinces, rng, max_edges, highlight, edges)
    g["meta"]["car"] = car
    return g


@router.get("/removal/{site_id}", summary="Graf uji hapus: SPKLU ditutup, tetangga, dan yang terputus")
def removal(
    site_id: int,
    range_km: int | None = RANGE_Q, car_id: str | None = CAR_Q, range_basis: str = BASIS_Q,
    max_edges: int = Query(3000, ge=1, le=20000),
):
    rng, car = resolve_range(range_km, car_id, range_basis, 250)
    g = gv.removal(site_id, rng, max_edges)
    g["meta"]["car"] = car
    return g


@router.get("/cars", summary="Graf (:Car)-[:MADE_BY]->(:Brand)")
def cars(brand: str | None = None):
    return gv.cars_graph(brand)


class CypherRequest(BaseModel):
    query: str = Field(..., examples=["MATCH (c:Car)-[m:MADE_BY]->(b:Brand) RETURN c, m, b LIMIT 25"])
    params: dict = Field(default_factory=dict)
    limit: int = Field(500, ge=1, le=5000)


@router.get("/cypher/samples", summary="Contoh query untuk console")
def cypher_samples():
    from ..config import settings
    return {"enabled": settings.cypher_console, "samples": gv.SAMPLE_QUERIES}


@router.post("/cypher", summary="Cypher console READ-ONLY (tabel + graf), seperti Neo4j Browser")
def cypher(req: CypherRequest):
    try:
        return gv.run_cypher(req.query, req.params, req.limit)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ClientError as e:
        raise HTTPException(400, f"{e.code}: {e.message}")
