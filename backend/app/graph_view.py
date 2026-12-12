"""Tampilan graf ala Neo4j Browser: semua fungsi mengembalikan format generik

{
  "nodes": [{"id", "labels", "caption", "properties", "flags"}],
  "edges": [{"id", "from", "to", "type", "properties", "flags"}],
  "meta":  {...}
}

sehingga frontend bisa memakai library graf apa pun (vis-network, Cytoscape,
react-force-graph, Sigma, dll).
"""
from __future__ import annotations

from neo4j import READ_ACCESS, unit_of_work
from neo4j.graph import Node, Path, Relationship
from neo4j.spatial import Point

from . import db
from .cars import CAR_MAP
from .config import settings
from .constants import hop_limit
from .graph_engine import engine


# ---------------------------------------------------------------- builders
def station_node(s: dict, **flags) -> dict:
    return {
        "id": f"s:{s['site_id']}",
        "labels": ["Station"],
        "caption": s["name"],
        "properties": s,
        "flags": flags,
    }


def reach_edge(a: int, b: int, km: float, **flags) -> dict:
    lo, hi = sorted((a, b))
    return {
        "id": f"r:{lo}-{hi}",
        "from": f"s:{lo}",
        "to": f"s:{hi}",
        "type": "REACHABLE",
        "properties": {"km": km},
        "flags": flags,
    }


def _edges_among(ids: list[int], hop: float, limit: int) -> list[dict]:
    rows = db.query(
        """
        MATCH (a:Station)-[r:REACHABLE]->(b:Station)
        WHERE a.site_id IN $ids AND b.site_id IN $ids AND r.km <= $hop
        RETURN a.site_id AS a, b.site_id AS b, r.km AS km
        ORDER BY km LIMIT $limit
        """,
        ids=ids, hop=hop, limit=limit,
    )
    return [reach_edge(r["a"], r["b"], r["km"]) for r in rows]


def _backbone(ids: list[int], hop: float, k: int = 2) -> tuple[list[dict], int]:
    """Versi ringkas subgraf yang padat: minimum spanning forest (Kruskal, bobot km)
    + k tetangga terdekat per SPKLU. Keterhubungan (komponen, jembatan) sama persis
    dengan graf penuh, tapi jumlah relasi turun drastis sehingga graf mudah dibaca."""
    rows = db.query(
        """
        MATCH (a:Station)-[r:REACHABLE]->(b:Station)
        WHERE a.site_id IN $ids AND b.site_id IN $ids AND r.km <= $hop
        RETURN a.site_id AS a, b.site_id AS b, r.km AS km ORDER BY km
        """,
        ids=ids, hop=hop,
    )
    parent = {i: i for i in ids}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    keep, deg = set(), {i: 0 for i in ids}
    for idx, r in enumerate(rows):                       # Kruskal: urut km naik
        ra, rb = find(r["a"]), find(r["b"])
        if ra != rb:
            parent[ra] = rb
            keep.add(idx)
    for idx, r in enumerate(rows):                       # + k tetangga terdekat
        if deg[r["a"]] < k or deg[r["b"]] < k:
            keep.add(idx)
        if idx in keep:
            deg[r["a"]] += 1
            deg[r["b"]] += 1
    edges = [reach_edge(rows[i]["a"], rows[i]["b"], rows[i]["km"]) for i in sorted(keep)]
    return edges, len(rows)


def _graph(nodes: list[dict], edges: list[dict], **meta) -> dict:
    # buang duplikat
    nodes = list({n["id"]: n for n in nodes}.values())
    seen, uniq = set(), []
    for e in edges:
        if e["id"] not in seen:
            seen.add(e["id"])
            uniq.append(e)
    meta.update(node_count=len(nodes), edge_count=len(uniq))
    return {"nodes": nodes, "edges": uniq, "meta": meta}


# ---------------------------------------------------------------- views
def schema() -> dict:
    """Meta-graf (mirip CALL db.schema.visualization())."""
    def count(q: str) -> int:
        return db.query_one(q)["n"]

    c = {
        "st": count("MATCH (x:Station) RETURN count(x) AS n"),
        "car": count("MATCH (x:Car) RETURN count(x) AS n"),
        "br": count("MATCH (x:Brand) RETURN count(x) AS n"),
        "reach": count("MATCH ()-[r:REACHABLE]->() RETURN count(r) AS n"),
        "made": count("MATCH ()-[r:MADE_BY]->() RETURN count(r) AS n"),
    }
    nodes = [
        {"id": "Station", "labels": ["Station"], "caption": "Station", "flags": {},
         "properties": {"count": c["st"], "keys": ["site_id", "name", "kw", "province", "regency", "island", "n_stations", "loc"]}},
        {"id": "Car", "labels": ["Car"], "caption": "Car", "flags": {},
         "properties": {"count": c["car"], "keys": ["car_id", "brand", "model", "variant", "range_claimed_km",
                                                    "range_standard", "range_estimated_km", "battery_kwh",
                                                    "dc_fast_charging", "dc_connector", "source_url"]}},
        {"id": "Brand", "labels": ["Brand"], "caption": "Brand", "flags": {},
         "properties": {"count": c["br"], "keys": ["name"]}},
    ]
    edges = [
        {"id": "REACHABLE", "from": "Station", "to": "Station", "type": "REACHABLE", "flags": {},
         "properties": {"count": c["reach"], "keys": ["km", "hop_cost", "ferry", "via", "ferry_km"]}},
        {"id": "MADE_BY", "from": "Car", "to": "Brand", "type": "MADE_BY", "flags": {},
         "properties": {"count": c["made"], "keys": []}},
    ]
    return _graph(nodes, edges, view="schema")


def route_graph(route: dict, context: int = 3) -> dict:
    """Path rute + `context` SPKLU alternatif terdekat di sekitar setiap titik path."""
    if not route["found"]:
        return _graph([], [], view="route", found=False, message=route.get("message"))
    hop = route["max_hop_km"]
    path = route["path"]
    ids = [p["site_id"] for p in path]
    nodes = [station_node({k: v for k, v in p.items()}, role=p["role"], in_path=True) for p in path]
    edges = [reach_edge(a["site_id"], b["site_id"], b["leg_km"], in_path=True) for a, b in zip(path, path[1:])]
    if context > 0:
        rows = db.query(
            f"""
            UNWIND $ids AS pid
            MATCH (p:Station {{site_id: pid}})-[r:REACHABLE]-(n:Station)
            WHERE r.km <= $hop AND NOT n.site_id IN $ids
            WITH pid, n, r ORDER BY r.km
            WITH pid, collect({{n: {db.station_map('n')}, km: r.km}})[..$k] AS near
            UNWIND near AS x
            RETURN pid, x.n AS n, x.km AS km
            """,
            ids=ids, hop=hop, k=context,
        )
        for r in rows:
            nodes.append(station_node(r["n"], role="alternative", in_path=False))
            edges.append(reach_edge(r["pid"], r["n"]["site_id"], r["km"], in_path=False))
    return _graph(nodes, edges, view="route", found=True, range_km=route["range_km"],
                  max_hop_km=hop, stops=route["stops"], total_km=route["total_km"])


def neighborhood(site_id: int, range_km: int, limit: int = 25, mesh: bool = False) -> dict:
    """Ego network satu SPKLU: tetangga yang bisa dicapai sekali ngecas."""
    engine.ensure_station(site_id)
    hop = hop_limit(range_km)
    center = engine.stations_by_ids([site_id])[site_id]
    rows = db.query(
        f"""
        MATCH (s:Station {{site_id: $id}})-[r:REACHABLE]-(n:Station)
        WHERE r.km <= $hop
        RETURN {db.station_map('n')} AS n, r.km AS km ORDER BY km LIMIT $limit
        """,
        id=site_id, hop=hop, limit=limit,
    )
    nodes = [station_node(center, role="center")] + [station_node(r["n"], role="neighbor") for r in rows]
    edges = [reach_edge(site_id, r["n"]["site_id"], r["km"]) for r in rows]
    if mesh and rows:
        edges += _edges_among([r["n"]["site_id"] for r in rows], hop, 2000)
    total = db.query_one(
        "MATCH (:Station {site_id: $id})-[r:REACHABLE]-() WHERE r.km <= $hop RETURN count(r) AS n",
        id=site_id, hop=hop,
    )["n"]
    return _graph(nodes, edges, view="neighborhood", site_id=site_id, range_km=range_km,
                  max_hop_km=hop, degree=total, shown_neighbors=len(rows))


def region(provinces: list[str], range_km: int, max_edges: int = 3000, highlight: bool = True,
           edges_mode: str = "backbone") -> dict:
    """Subgraf beberapa provinsi; titik rawan & betweenness ditandai (RQ3 secara visual)."""
    hop = hop_limit(range_km)
    rows = db.query(
        f"MATCH (s:Station) WHERE s.province IN $p RETURN {db.station_map('s')} AS s",
        p=provinces,
    )
    ids = [r["s"]["site_id"] for r in rows]
    flags: dict[int, dict] = {sid: {} for sid in ids}
    if highlight and ids:
        crit = engine.critical_points(range_km, scope="all")["critical_points"]
        for c in crit:
            if c["site_id"] in flags:
                flags[c["site_id"]]["critical"] = c["disconnected_count"]
        for b in engine.betweenness(range_km, limit=15):
            if b["site_id"] in flags:
                flags[b["site_id"]]["betweenness_rank"] = b["rank"]
                flags[b["site_id"]]["betweenness"] = b["score_normalized"]
        comp = engine.components(range_km)
        for sid in ids:
            flags[sid]["component"] = comp.get(sid)
    nodes = [station_node(r["s"], **flags[r["s"]["site_id"]]) for r in rows]
    if edges_mode == "backbone":
        edges, total = _backbone(ids, hop)
        return _graph(nodes, edges, view="region", provinces=provinces, range_km=range_km, max_hop_km=hop,
                      total_edges=total, truncated=False, edges_mode="backbone")
    edges = _edges_among(ids, hop, max_edges)
    total = db.query_one(
        """
        MATCH (a:Station)-[r:REACHABLE]->(b:Station)
        WHERE a.province IN $p AND b.province IN $p AND r.km <= $hop RETURN count(r) AS n
        """,
        p=provinces, hop=hop,
    )["n"]
    return _graph(nodes, edges, view="region", provinces=provinces, range_km=range_km, max_hop_km=hop,
                  total_edges=total, truncated=total > len(edges), edges_mode="all")


def removal(site_id: int, range_km: int, max_edges: int = 3000) -> dict:
    """Visual uji hapus: SPKLU yang ditutup, tetangganya, dan SPKLU yang terputus."""
    imp = engine.removal_impact(range_km, site_id)
    hop = hop_limit(range_km)
    cut = {s["site_id"]: s for s in imp["disconnected_stations"]}
    neigh = db.query(
        f"""
        MATCH (:Station {{site_id: $id}})-[r:REACHABLE]-(n:Station) WHERE r.km <= $hop
        RETURN {db.station_map('n')} AS n
        """,
        id=site_id, hop=hop,
    )
    nodes = [station_node(imp["removed"], status="removed")]
    for r in neigh:
        n = r["n"]
        nodes.append(station_node(n, status="disconnected" if n["site_id"] in cut else "neighbor"))
    for s in cut.values():
        nodes.append(station_node(s, status="disconnected"))
    ids = list({n["properties"]["site_id"] for n in nodes})
    edges = _edges_among(ids, hop, max_edges)
    for e in edges:
        e["flags"]["via_removed"] = f"s:{site_id}" in (e["from"], e["to"])
    return _graph(nodes, edges, view="removal", site_id=site_id, range_km=range_km, max_hop_km=hop,
                  disconnected_count=imp["disconnected_count"],
                  largest_component_before=imp["largest_component_before"],
                  largest_component_after=imp["largest_component_after"])


def cars_graph(brand: str | None = None) -> dict:
    rows = db.query(
        f"""
        MATCH (c:Car)-[:MADE_BY]->(b:Brand)
        WHERE $brand IS NULL OR b.name = $brand
        RETURN {CAR_MAP} AS c, b.name AS brand
        """,
        brand=brand,
    )
    nodes, edges = [], []
    for r in rows:
        c = r["c"]
        nodes.append({"id": f"b:{r['brand']}", "labels": ["Brand"], "caption": r["brand"],
                      "properties": {"name": r["brand"]}, "flags": {}})
        nodes.append({"id": f"c:{c['car_id']}", "labels": ["Car"],
                      "caption": f"{c['model']} {c['variant']}", "properties": c,
                      "flags": {"dc_fast_charging": c["dc_fast_charging"]}})
        edges.append({"id": f"m:{c['car_id']}", "from": f"c:{c['car_id']}", "to": f"b:{r['brand']}",
                      "type": "MADE_BY", "properties": {}, "flags": {}})
    return _graph(nodes, edges, view="cars")


# ---------------------------------------------------------------- cypher console
FORBIDDEN = ("dbms.", "apoc.load", "apoc.export", "apoc.import", "apoc.cypher", "apoc.periodic",
             "load csv", "gds.graph.project", "gds.graph.drop")


def _value(v):
    if isinstance(v, Node):
        return {"_type": "node", "labels": sorted(v.labels), **{k: _value(x) for k, x in v.items()}}
    if isinstance(v, Relationship):
        return {"_type": "relationship", "type": v.type, **{k: _value(x) for k, x in v.items()}}
    if isinstance(v, Path):
        return {"_type": "path", "length": len(v.relationships)}
    if isinstance(v, Point):
        return {"lat": v.latitude, "lon": v.longitude} if hasattr(v, "latitude") else list(v)
    if isinstance(v, list):
        return [_value(x) for x in v]
    if isinstance(v, dict):
        return {k: _value(x) for k, x in v.items()}
    return v


def _node_out(n: Node) -> dict:
    props = {k: _value(x) for k, x in n.items()}
    labels = sorted(n.labels)
    if "Station" in labels and "site_id" in props:
        nid = f"s:{props['site_id']}"
    elif "Car" in labels and "car_id" in props:
        nid = f"c:{props['car_id']}"
    elif "Brand" in labels and "name" in props:
        nid = f"b:{props['name']}"
    else:
        nid = n.element_id
    caption = props.get("name") or props.get("car_id") or labels[0] if labels else nid
    return {"id": nid, "labels": labels, "caption": caption, "properties": props, "flags": {}}


def run_cypher(query: str, params: dict | None = None, limit: int = 500) -> dict:
    """Jalankan Cypher READ-ONLY (seperti Neo4j Browser) dan kembalikan tabel + graf."""
    if not settings.cypher_console:
        raise PermissionError("Cypher console dimatikan (set CYPHER_CONSOLE=true di backend/.env)")
    low = query.lower()
    bad = [f for f in FORBIDDEN if f in low]
    if bad:
        raise PermissionError(f"Prosedur/klausa tidak diizinkan di console: {', '.join(bad)}")

    @unit_of_work(timeout=settings.cypher_timeout_s)
    def work(tx):
        result = tx.run(query, params or {})
        keys = result.keys()
        records = list(result)
        graph = result.graph()
        return keys, records, graph

    with db.get_driver().session(database=settings.neo4j_database, default_access_mode=READ_ACCESS) as s:
        keys, records, graph = s.execute_read(work)

    nodes = {}
    for n in graph.nodes:
        out = _node_out(n)
        nodes[n.element_id] = out
    edges = []
    for r in graph.relationships:
        if r.start_node is None or r.end_node is None:
            continue
        a, b = nodes.get(r.start_node.element_id), nodes.get(r.end_node.element_id)
        if not a or not b:
            continue
        edges.append({"id": r.element_id, "from": a["id"], "to": b["id"], "type": r.type,
                      "properties": {k: _value(x) for k, x in r.items()}, "flags": {}})
    out = _graph(list(nodes.values())[:limit], edges[: limit * 4], view="cypher")
    out["columns"] = list(keys)
    out["rows"] = [{k: _value(rec[k]) for k in keys} for rec in records[:limit]]
    out["meta"]["row_count"] = len(records)
    out["meta"]["truncated"] = len(records) > limit
    return out


# Contoh query untuk console (diambil dari report, disesuaikan agar read-only)
SAMPLE_QUERIES = [
    {"title": "Skema graf", "cypher": "MATCH (c:Car)-[m:MADE_BY]->(b:Brand) RETURN c, m, b LIMIT 25"},
    {"title": "Q3 · rute paling sedikit berhenti (range 300 km)",
     "cypher": "MATCH (a:Station {name: 'SPKLU PLN ULP Embong Wungu'}),\n"
               "      (b:Station {name: 'SPKLU HVT PLN UID JAKARTA RAYA'})\n"
               "MATCH p = shortestPath((a)-[:REACHABLE*..20]-(b))\n"
               "WHERE all(r IN relationships(p) WHERE r.km <= 0.8 * 300)\n"
               "RETURN p"},
    {"title": "Tetangga Lubuk Linggau (range 250 km)",
     "cypher": "MATCH (s:Station {name: 'SPKLU PLN ULP LUBUK LINGGAU'})-[r:REACHABLE]-(n)\n"
               "WHERE r.km <= 200\nRETURN s, r, n"},
    {"title": "SPKLU di Sumatera Selatan & Jambi",
     "cypher": "MATCH (a:Station)-[r:REACHABLE]->(b:Station)\n"
               "WHERE a.province IN ['Sumatera Selatan','Jambi'] AND b.province IN ['Sumatera Selatan','Jambi']\n"
               "  AND r.km <= 120\nRETURN a, r, b LIMIT 300"},
    {"title": "Jumlah SPKLU per provinsi (tabel)",
     "cypher": "MATCH (s:Station)\nRETURN s.province AS provinsi, count(*) AS jumlah\nORDER BY jumlah DESC"},
    {"title": "Mobil dengan range estimasi >= 400 km",
     "cypher": "MATCH (c:Car)-[m:MADE_BY]->(b:Brand)\nWHERE c.range_estimated_km >= 400\nRETURN c, m, b"},
]
