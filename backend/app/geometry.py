"""Geometri jalan untuk menggambar rute di peta (hanya tampilan, tidak mengubah model graf).

Model graf memakai jarak garis lurus x 1.3, tetapi peta tidak boleh menggambar garis
lurus (bisa melintasi laut / teluk). Untuk setiap leg:
  * ruas darat  -> geometri jalan nyata dari OSRM (router.project-osrm.org, data OSM)
  * ruas ferry  -> garis penyeberangan antar pelabuhan (lihat app/islands.py)
Hasil OSRM disimpan di cache (memori + file) agar demo tetap cepat / bisa offline
untuk rute yang pernah dibuka. Bila OSRM tidak bisa dihubungi, dipakai garis perkiraan
yang tetap melewati pelabuhan ferry (tidak menyeberang laut sembarangan).
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import httpx

from .config import BACKEND_DIR
from .constants import ROAD_FACTOR
from .islands import _hav, crossing

OSRM_URL = "https://router.project-osrm.org/route/v1/driving/"
# Di Vercel hanya /tmp yang bisa ditulis
CACHE_FILE = (Path("/tmp") if os.getenv("VERCEL") else BACKEND_DIR / ".cache") / "osrm_legs.json"
_lock = threading.Lock()
_cache: dict[str, dict] | None = None


def _load() -> dict:
    global _cache
    if _cache is None:
        try:
            _cache = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            _cache = {}
    return _cache


def _save() -> None:
    try:
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        CACHE_FILE.write_text(json.dumps(_cache), encoding="utf-8")
    except Exception:
        pass


def _key(a, b) -> str:
    return f"{a[0]:.5f},{a[1]:.5f};{b[0]:.5f},{b[1]:.5f}"


def _osrm_many(points: list[tuple[float, float]]) -> list[dict] | None:
    """Satu panggilan OSRM untuk deretan titik -> geometri per ruas [(coords, km)]."""
    coords = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in points)
    try:
        r = httpx.get(
            OSRM_URL + coords,
            params={"overview": "false", "steps": "true", "geometries": "geojson",
                    "continue_straight": "false"},
            headers={"User-Agent": "spklu-router-demo/1.0"},
            timeout=25,
        )
        data = r.json()
    except Exception:
        return None
    if data.get("code") != "Ok":
        return None
    out = []
    for leg in data["routes"][0]["legs"]:
        line: list[list[float]] = []
        for st in leg["steps"]:
            for lon, lat in st["geometry"]["coordinates"]:
                if not line or line[-1] != [round(lat, 5), round(lon, 5)]:
                    line.append([round(lat, 5), round(lon, 5)])
        # sederhanakan: cukup ~1 titik per ~300 m agar respons ringan
        step = max(1, len(line) // 600)
        line = line[::step] + ([line[-1]] if line and (len(line) - 1) % step else [])
        out.append({"coords": line, "km": round(leg["distance"] / 1000, 1)})
    return out


def _land(pairs: list[tuple[tuple, tuple]]) -> dict[str, dict]:
    """Ambil geometri jalan untuk banyak ruas darat (pakai cache, sisanya sekali panggil)."""
    cache = _load()
    result, missing = {}, []
    for a, b in pairs:
        k = _key(a, b)
        if k in cache:
            result[k] = cache[k]
        elif k not in [_key(*m) for m in missing]:
            missing.append((a, b))
    # kelompokkan ruas yang bersambung (b == a berikutnya) supaya 1 request per rangkaian
    chains: list[list[tuple]] = []
    for a, b in missing:
        if chains and chains[-1][-1] == a:
            chains[-1].append(b)
        else:
            chains.append([a, b])
    fetched = False
    for ch in chains:
        for i in range(0, len(ch) - 1, 24):           # batas waypoint per request
            part = ch[i:i + 25]
            got = _osrm_many(part)
            if got is None:
                continue
            for (a, b), g in zip(zip(part, part[1:]), got):
                result[_key(a, b)] = g
                cache[_key(a, b)] = g
                fetched = True
    if fetched:
        with _lock:
            _save()
    return result


def route_geometry(path: list[dict]) -> dict:
    """path = list station dict berurutan (lat, lon, island). Return geometri per leg."""
    legs_plan = []
    land_pairs = []
    for a, b in zip(path, path[1:]):
        pa, pb = (a["lat"], a["lon"]), (b["lat"], b["lon"])
        c = None
        if a.get("island") and b.get("island") and a["island"] != b["island"]:
            c = crossing(a["island"], pa, b["island"], pb)
        pts = [pa] + [(w["lat"], w["lon"]) for w in (c["waypoints"] if c else [])] + [pb]
        kinds = [s["kind"] for s in c["segments"]] if c else ["road"]
        names = [s.get("name") for s in c["segments"]] if c else [None]
        segs = list(zip(pts, pts[1:], kinds, names))
        legs_plan.append((a, b, c, segs))
        land_pairs += [(p, q) for p, q, k, _ in segs if k == "road"]

    land = _land(land_pairs)
    legs, all_osrm = [], True
    for a, b, c, segs in legs_plan:
        out, road_km, ferry_km = [], 0.0, 0.0
        for p, q, kind, name in segs:
            if kind == "ferry":
                km = round(_hav(p, q), 1)
                ferry_km += km
                out.append({"kind": "ferry", "name": name, "km": km, "coords": [list(p), list(q)]})
                continue
            g = land.get(_key(p, q))
            if g:
                road_km += g["km"]
                out.append({"kind": "road", "km": g["km"], "coords": g["coords"], "source": "osrm"})
            else:
                all_osrm = False
                km = round(_hav(p, q) * ROAD_FACTOR, 1)
                road_km += km
                out.append({"kind": "road", "km": km, "coords": [list(p), list(q)], "source": "estimate"})
        legs.append({
            "from": a["site_id"], "to": b["site_id"],
            "road_km": round(road_km, 1), "ferry_km": round(ferry_km, 1),
            "via": c["via"] if c else [],
            "segments": out,
        })
    return {"source": "osrm" if all_osrm else "estimate", "legs": legs}
