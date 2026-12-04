"""Koneksi Neo4j (satu driver untuk seluruh aplikasi)."""
from typing import Any

from neo4j import Driver, GraphDatabase

from .config import settings

_driver: Driver | None = None


def get_driver() -> Driver:
    global _driver
    if _driver is None:
        _driver = GraphDatabase.driver(
            settings.neo4j_uri, auth=(settings.neo4j_user, settings.neo4j_password)
        )
    return _driver


def query(cypher: str, **params: Any) -> list[dict]:
    """Jalankan Cypher dan kembalikan list of dict."""
    records, _, _ = get_driver().execute_query(
        cypher, parameters_=params, database_=settings.neo4j_database
    )
    return [r.data() for r in records]


def query_one(cypher: str, **params: Any) -> dict | None:
    rows = query(cypher, **params)
    return rows[0] if rows else None


def close() -> None:
    global _driver
    if _driver is not None:
        _driver.close()
        _driver = None


def station_map(var: str = "s") -> str:
    """Map projection Cypher untuk node :Station -> dict yang dikirim ke frontend."""
    return (
        f"{var} {{.site_id, .name, .kw, .province, .regency, .n_stations, .island, "
        f"lat: {var}.loc.latitude, lon: {var}.loc.longitude}}"
    )
