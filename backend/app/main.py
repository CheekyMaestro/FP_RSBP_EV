"""SPKLU Graph API — FastAPI + Neo4j.

Jalankan (dari folder backend):
    uvicorn app.main:app --reload --port 8000
Swagger UI : http://localhost:8000/docs
Demo UI    : http://localhost:8000/
"""
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from neo4j.exceptions import AuthError, ServiceUnavailable

from . import db
from .config import settings
from .graph_engine import StationNotFound
from .routers import analysis, cars, graph, meta, routes, stations

log = logging.getLogger("spklu")


def _auto_import() -> None:
    """Database kosong (mis. Aura baru) -> import CSV di background; API sudah bisa diakses."""
    from .cars import import_cars
    from .graph_engine import engine
    from .importer import import_sites

    if db.query_one("MATCH (s:Station) RETURN count(s) AS n")["n"] > 0:
        return
    log.warning("Database kosong, import CSV dimulai")
    result = import_sites(settings.data_csv)
    result.update(import_cars(settings.cars_csv))
    engine.reset_cache()
    log.warning("Import selesai: %s", result)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        db.get_driver().verify_connectivity()
        log.info("Terhubung ke Neo4j %s", settings.neo4j_uri)
        if settings.auto_import:
            threading.Thread(target=_auto_import, daemon=True).start()
    except Exception as e:  # noqa: BLE001
        log.warning("Belum bisa konek ke Neo4j (%s): %s", settings.neo4j_uri, e)
    yield
    db.close()


app = FastAPI(
    title="SPKLU Graph API",
    description=(
        "Backend Final Project RSBP: analisis jaringan SPKLU DC Indonesia dengan Neo4j.\n\n"
        "- **Routes**: rute paling sedikit berhenti & jarak terpendek per range mobil (RQ1, RQ2)\n"
        "- **Analysis**: betweenness, komponen terhubung, uji hapus, titik rawan (RQ3)\n"
        "- **Cars**: mobil listrik Indonesia; `car_id` bisa dipakai menggantikan `range_km`\n"
        "- **Graph view**: data `{nodes, edges}` untuk tampilan graf ala Neo4j Browser + Cypher console\n\n"
        "Semua `range_km` = range mobil; lompatan aman = 80% range."
    ),
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(StationNotFound)
async def station_not_found(_: Request, exc: StationNotFound):
    return JSONResponse(status_code=404, content={"detail": str(exc)})


@app.exception_handler(ServiceUnavailable)
async def neo4j_down(_: Request, exc: ServiceUnavailable):
    return JSONResponse(
        status_code=503,
        content={"detail": f"Neo4j tidak bisa dihubungi di {settings.neo4j_uri}. Sudah dinyalakan?"},
    )


@app.exception_handler(AuthError)
async def neo4j_auth(_: Request, exc: AuthError):
    return JSONResponse(status_code=503, content={"detail": "Login Neo4j gagal: cek NEO4J_USER / NEO4J_PASSWORD di .env"})


for r in (meta.router, stations.router, cars.router, routes.router, analysis.router, graph.router):
    app.include_router(r, prefix="/api")

if settings.frontend_dir.exists():
    app.mount("/demo", StaticFiles(directory=settings.frontend_dir, html=True), name="demo")

    @app.get("/", include_in_schema=False)
    def root():
        return RedirectResponse("/demo/")
