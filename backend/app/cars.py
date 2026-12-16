"""Data mobil listrik (:Car)-[:MADE_BY]->(:Brand) dan konversi mobil -> range graf.

Alur: user pilih mobil -> range klaim -> (opsional) dikoreksi sesuai standar uji
-> dibulatkan ke bawah per 10 km -> dibatasi 50..480 km -> dipakai sebagai range_km.
"""
import csv
import math
from pathlib import Path

from fastapi import HTTPException

from . import db
from .constants import (
    MAX_RANGE_KM, MIN_RANGE_KM, RANGE_STANDARD_FACTOR, RANGE_STANDARD_LABEL, hop_limit,
)

CAR_MAP = (
    "c {.car_id, .brand, .model, .variant, .body_type, .battery_kwh, .range_claimed_km, "
    ".range_standard, .range_estimated_km, .dc_fast_charging, .dc_connector, .source_url, .notes}"
)


def read_cars(csv_path: Path) -> list[dict]:
    rows = []
    with open(csv_path, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            std = (r["range_standard"] or "CLAIM").strip().upper()
            claimed = int(float(r["range_claimed_km"]))
            rows.append(
                {
                    "car_id": r["car_id"].strip(),
                    "brand": r["brand"].strip(),
                    "model": r["model"].strip(),
                    "variant": r["variant"].strip(),
                    "body_type": r["body_type"].strip() or None,
                    "battery_kwh": float(r["battery_kwh"]) if r["battery_kwh"] else None,
                    "range_claimed_km": claimed,
                    "range_standard": std,
                    "range_estimated_km": round(claimed * RANGE_STANDARD_FACTOR.get(std, 0.85)),
                    "dc_fast_charging": (r["dc_fast_charging"] or "unknown").strip().lower(),
                    "dc_connector": r["dc_connector"].strip() or None,
                    "source_url": r["source_url"].strip() or None,
                    "notes": r["notes"].strip() or None,
                }
            )
    return rows


def import_cars(csv_path: Path, reset: bool = True) -> dict:
    rows = read_cars(csv_path)
    if reset:
        db.query("MATCH (n) WHERE n:Car OR n:Brand DETACH DELETE n")
    db.query("CREATE CONSTRAINT car_id IF NOT EXISTS FOR (c:Car) REQUIRE c.car_id IS UNIQUE")
    db.query("CREATE CONSTRAINT brand_name IF NOT EXISTS FOR (b:Brand) REQUIRE b.name IS UNIQUE")
    db.query(
        """
        UNWIND $rows AS r
        MERGE (b:Brand {name: r.brand})
        MERGE (c:Car {car_id: r.car_id})
        SET c += r, c.name = r.brand + ' ' + r.model + ' ' + r.variant
        MERGE (c)-[:MADE_BY]->(b)
        """,
        rows=rows,
    )
    n = db.query_one("MATCH (c:Car) WITH count(c) AS cars MATCH (b:Brand) RETURN cars, count(b) AS brands")
    return {"cars_csv": str(csv_path), "cars": n["cars"], "brands": n["brands"]}


def get_car(car_id: str) -> dict:
    row = db.query_one(f"MATCH (c:Car {{car_id: $id}}) RETURN {CAR_MAP} AS c", id=car_id)
    if not row:
        raise HTTPException(404, f"Mobil car_id={car_id} tidak ditemukan")
    return row["c"]


def car_range(car: dict, basis: str = "estimated") -> dict:
    """Hitung range graf dari data mobil + peringatan yang relevan."""
    raw = car["range_claimed_km"] if basis == "claimed" else car["range_estimated_km"]
    used = int(math.floor(raw / 10) * 10)  # bulat ke bawah (konservatif, proyeksi GDS lebih sedikit)
    warnings = []
    if used > MAX_RANGE_KM:
        warnings.append(
            f"Range {raw} km melebihi batas graf {MAX_RANGE_KM} km; dipakai {MAX_RANGE_KM} km "
            "(hasil untuk range di atas ~400 km sudah hampir sama)."
        )
        used = MAX_RANGE_KM
    if used < MIN_RANGE_KM:
        used = MIN_RANGE_KM
    if car["dc_fast_charging"] == "no":
        warnings.append(
            "Mobil ini tidak mendukung DC fast charging, padahal graf hanya berisi SPKLU DC. "
            "Rute ini hanya bisa ditempuh jika setiap singgah memakai charger AC (berjam-jam)."
        )
    elif car["dc_fast_charging"] == "unknown":
        warnings.append("Dukungan DC fast charging mobil ini belum terverifikasi.")
    if car["dc_fast_charging"] == "yes" and car["dc_connector"] == "Unverified":
        warnings.append("Tipe soket DC mobil ini belum terverifikasi; mayoritas SPKLU memakai CCS2.")
    elif car["dc_fast_charging"] == "yes" and car["dc_connector"] and car["dc_connector"] != "CCS2":
        warnings.append(
            f"Soket DC mobil ini {car['dc_connector']}, sedangkan mayoritas SPKLU memakai CCS2; "
            "dataset SPKLU tidak mencatat tipe konektor."
        )
    return {
        "car_id": car["car_id"],
        "name": f"{car['brand']} {car['model']} {car['variant']}",
        "range_claimed_km": car["range_claimed_km"],
        "range_standard": car["range_standard"],
        "range_standard_label": RANGE_STANDARD_LABEL.get(car["range_standard"]),
        "range_estimated_km": car["range_estimated_km"],
        "range_basis": basis,
        "range_used_km": used,
        "max_hop_km": hop_limit(used),
        "dc_fast_charging": car["dc_fast_charging"],
        "dc_connector": car["dc_connector"],
        "warnings": warnings,
    }


def resolve_range(range_km: int | None, car_id: str | None, basis: str, default: int) -> tuple[int, dict | None]:
    """Prioritas: car_id > range_km > default."""
    if car_id:
        info = car_range(get_car(car_id), basis)
        return info["range_used_km"], info
    return (range_km if range_km is not None else default), None
