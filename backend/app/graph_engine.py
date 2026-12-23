"""Mesin analisis graf SPKLU.

- Rute "paling sedikit berhenti" (RQ1/RQ2) -> Cypher SHORTEST (BFS) langsung di Neo4j.
- Jarak terpendek (Dijkstra), Betweenness, WCC, uji hapus (RQ1/RQ3)
  -> Neo4j Graph Data Science (GDS) jika plugin terpasang,
     jika tidak ada GDS otomatis fallback ke NetworkX (data tetap dibaca dari Neo4j).

Proyeksi GDS:
  spklu_full          : semua :Station + :REACHABLE (undirected, properti km & site_id)
  spklu_r{range}      : hasil gds.graph.filter dari spklu_full dengan r.km <= 0.8 x range
"""
from __future__ import annotations

import threading
import uuid
from collections import Counter

import networkx as nx
from neo4j.exceptions import ClientError, CypherSyntaxError, Neo4jError

from . import db
from .islands import crossing
from .config import settings
from .constants import HOP_WEIGHT, MAX_PATH_HOPS, hop_limit


class StationNotFound(Exception):
    def __init__(self, site_id: int):
        super().__init__(f"Station site_id={site_id} tidak ditemukan")
        self.site_id = site_id


class GraphEngine:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._gds_version: str | None = None
        self._gds_checked = False
        self._ap_proc: str | None = None
        self._nx_cache: dict[int, nx.Graph] = {}
        self._nx_all: tuple[list, list] | None = None
        self._critical_cache: dict[tuple, dict] = {}
        self._betweenness_cache: dict[int, list[dict]] = {}

    # ------------------------------------------------------------------ util
    def reset_cache(self) -> None:
        """Dipanggil setelah import ulang data."""
        with self._lock:
            self._nx_cache.clear()
            self._nx_all = None
            self._critical_cache.clear()
            self._betweenness_cache.clear()
            if self.use_gds:
                rows = db.query(
                    "CALL gds.graph.list() YIELD graphName "
                    "WHERE graphName STARTS WITH 'spklu_' RETURN graphName"
                )
                for r in rows:
                    db.query("CALL gds.graph.drop($g, false) YIELD graphName RETURN graphName", g=r["graphName"])

    @property
    def gds_version(self) -> str | None:
        if settings.analytics_engine == "networkx":
            return None
        if not self._gds_checked:
            try:
                row = db.query_one("RETURN gds.version() AS v")
                self._gds_version = row["v"] if row else None
                ap = db.query(
                    "SHOW PROCEDURES YIELD name WHERE name STARTS WITH 'gds.' "
                    "AND toLower(name) CONTAINS 'articulationpoints.stream' RETURN name"
                )
                self._ap_proc = ap[0]["name"] if ap else None
            except (ClientError, CypherSyntaxError, Neo4jError):
                # Aura Free: gds.version() melempar DatabaseError (tanpa GDS)
                self._gds_version = None
                self._ap_proc = None
            self._gds_checked = True
        return self._gds_version

    @property
    def use_gds(self) -> bool:
        if settings.analytics_engine == "networkx":
            return False
        if settings.analytics_engine == "gds":
            return True
        return self.gds_version is not None

    @property
    def engine_name(self) -> str:
        return "gds" if self.use_gds else "networkx"

    def stations_by_ids(self, ids: list[int]) -> dict[int, dict]:
        rows = db.query(
            f"MATCH (s:Station) WHERE s.site_id IN $ids RETURN {db.station_map('s')} AS s",
            ids=ids,
        )
        return {r["s"]["site_id"]: r["s"] for r in rows}

    def ensure_station(self, *site_ids: int) -> None:
        found = self.stations_by_ids(list(site_ids))
        for sid in site_ids:
            if sid not in found:
                raise StationNotFound(sid)

    @staticmethod
    def _build_path(ids: list[int], legs: list[float], stations: dict[int, dict]) -> list[dict]:
        path, cum = [], 0.0
        for i, sid in enumerate(ids):
            st = dict(stations[sid])
            leg = None if i == 0 else round(legs[i - 1], 1)
            cum += leg or 0.0
            st["role"] = "origin" if i == 0 else ("destination" if i == len(ids) - 1 else "stop")
            st["leg_km"] = leg
            prev = stations[ids[i - 1]] if i > 0 else None
            if prev and prev.get("island") and st.get("island") and prev["island"] != st["island"]:
                c = crossing(prev["island"], (prev["lat"], prev["lon"]), st["island"], (st["lat"], st["lon"]))
                st["ferry"] = {"via": c["via"], "ferry_km": c["ferry_km"], "road_km": c["road_km"]} if c else None
            st["cumulative_km"] = round(cum, 1)
            path.append(st)
        return path

    def _route_result(self, algorithm: str, engine: str, range_km: int, ids, legs) -> dict:
        base = {
            "algorithm": algorithm,
            "engine": engine,
            "range_km": range_km,
            "max_hop_km": hop_limit(range_km),
        }
        if not ids:
            return {
                **base,
                "found": False,
                "stops": None,
                "total_km": None,
                "path": [],
                "message": f"Tidak ada rute: dengan range {range_km} km (lompatan maks "
                f"{hop_limit(range_km)} km) kedua SPKLU tidak terhubung.",
            }
        stations = self.stations_by_ids(ids)
        return {
            **base,
            "found": True,
            "stops": max(len(ids) - 2, 0),
            "total_km": round(sum(legs), 1),
            "path": self._build_path(ids, legs, stations),
        }

    # ------------------------------------------------------- RQ1/RQ2: rute
    def fewest_stops(self, from_id: int, to_id: int, range_km: int, method: str = "auto") -> dict:
        """Rute dengan jumlah berhenti paling sedikit.

        method="auto"  : GDS Dijkstra pada hop_cost (=100000+km) -> berhenti minimum,
                         dan di antara rute dengan jumlah berhenti sama dipilih km terpendek.
                         Jika GDS tidak ada -> NetworkX Dijkstra dengan bobot yang sama.
        method="cypher": Cypher shortest path (BFS) persis seperti Q3 report; jika ada
                         beberapa rute dengan jumlah berhenti sama, dipilih salah satunya.
        """
        self.ensure_station(from_id, to_id)
        if from_id == to_id:
            return self._route_result("fewest_stops", "cypher", range_km, [from_id], [])
        if method != "cypher" and self.use_gds:
            g = self._range_graph(range_km)
            row = db.query_one(
                """
                MATCH (a:Station {site_id: $f}), (b:Station {site_id: $t})
                CALL gds.shortestPath.dijkstra.stream($g, {
                    sourceNode: a, targetNode: b, relationshipWeightProperty: 'hop_cost'})
                YIELD nodeIds, costs
                RETURN [id IN nodeIds | gds.util.asNode(id).site_id] AS ids, costs
                """,
                f=from_id, t=to_id, g=g,
            )
            if not row:
                return self._route_result("fewest_stops", "gds", range_km, [], [])
            c = row["costs"]
            legs = [c[i] - c[i - 1] - HOP_WEIGHT for i in range(1, len(c))]
            return self._route_result("fewest_stops", "gds", range_km, row["ids"], legs)
        if method != "cypher":
            # Tanpa GDS (mis. Neo4j AuraDB Free): bobot sama dengan hop_cost, jadi hasilnya identik.
            G = self._nx_graph(range_km)
            try:
                ids = nx.dijkstra_path(G, from_id, to_id, weight=lambda a, b, d: HOP_WEIGHT + d["km"])
            except nx.NetworkXNoPath:
                return self._route_result("fewest_stops", "networkx", range_km, [], [])
            legs = [G[a][b]["km"] for a, b in zip(ids, ids[1:])]
            return self._route_result("fewest_stops", "networkx", range_km, ids, legs)
        hop = hop_limit(range_km)
        params = dict(f=from_id, t=to_id, hop=hop)
        # Neo4j >= 5.21: SHORTEST dengan predikat inline (tidak jatuh ke exhaustive search)
        q_new = f"""
            MATCH (a:Station {{site_id: $f}}), (b:Station {{site_id: $t}})
            MATCH p = SHORTEST 1 (a) (()-[r:REACHABLE WHERE r.km <= $hop]-()){{1,{MAX_PATH_HOPS}}} (b)
            RETURN [n IN nodes(p) | n.site_id] AS ids, [x IN relationships(p) | x.km] AS legs
        """
        # Versi klasik seperti di report (Q3)
        q_old = f"""
            MATCH (a:Station {{site_id: $f}}), (b:Station {{site_id: $t}})
            MATCH p = shortestPath((a)-[:REACHABLE*..{MAX_PATH_HOPS}]-(b))
            WHERE all(r IN relationships(p) WHERE r.km <= $hop)
            RETURN [n IN nodes(p) | n.site_id] AS ids, [x IN relationships(p) | x.km] AS legs
        """
        try:
            row = db.query_one(q_new, **params)
        except CypherSyntaxError:
            row = db.query_one(q_old, **params)
        ids, legs = (row["ids"], row["legs"]) if row else ([], [])
        return self._route_result("fewest_stops", "cypher", range_km, ids, legs)

    def shortest_distance(self, from_id: int, to_id: int, range_km: int) -> dict:
        """Rute jarak terpendek (Dijkstra, bobot km)."""
        self.ensure_station(from_id, to_id)
        if from_id == to_id:
            return self._route_result("dijkstra", self.engine_name, range_km, [from_id], [])
        if self.use_gds:
            g = self._range_graph(range_km)
            row = db.query_one(
                """
                MATCH (a:Station {site_id: $f}), (b:Station {site_id: $t})
                CALL gds.shortestPath.dijkstra.stream($g, {
                    sourceNode: a, targetNode: b, relationshipWeightProperty: 'km'})
                YIELD totalCost, nodeIds, costs
                RETURN [id IN nodeIds | gds.util.asNode(id).site_id] AS ids, costs
                """,
                f=from_id, t=to_id, g=g,
            )
            if not row:
                return self._route_result("dijkstra", "gds", range_km, [], [])
            costs = row["costs"]
            legs = [costs[i] - costs[i - 1] for i in range(1, len(costs))]
            return self._route_result("dijkstra", "gds", range_km, row["ids"], legs)
        G = self._nx_graph(range_km)
        try:
            ids = nx.dijkstra_path(G, from_id, to_id, weight="km")
        except nx.NetworkXNoPath:
            return self._route_result("dijkstra", "networkx", range_km, [], [])
        legs = [G[a][b]["km"] for a, b in zip(ids, ids[1:])]
        return self._route_result("dijkstra", "networkx", range_km, ids, legs)

    # ------------------------------------------------- GDS projections
    def _graph_exists(self, name: str) -> bool:
        row = db.query_one("CALL gds.graph.exists($g) YIELD exists RETURN exists", g=name)
        return bool(row and row["exists"])

    def _full_graph(self) -> str:
        name = "spklu_full"
        with self._lock:
            if not self._graph_exists(name):
                # data yang diimport lewat query Q2 report belum punya hop_cost
                db.query(
                    "MATCH ()-[r:REACHABLE]->() WHERE r.hop_cost IS NULL "
                    "SET r.hop_cost = $w + r.km",
                    w=HOP_WEIGHT,
                )
                db.query(
                    """
                    CALL gds.graph.project($g,
                        {Station: {properties: ['site_id']}},
                        {REACHABLE: {orientation: 'UNDIRECTED', properties: ['km', 'hop_cost']}})
                    YIELD graphName RETURN graphName
                    """,
                    g=name,
                )
        return name

    def _range_graph(self, range_km: int) -> str:
        name = f"spklu_r{int(range_km)}"
        with self._lock:
            if not self._graph_exists(name):
                full = self._full_graph()
                db.query(
                    """
                    CALL gds.graph.filter($g, $full, '*', 'r.km <= $hop', {parameters: {hop: $hop}})
                    YIELD graphName RETURN graphName
                    """,
                    g=name, full=full, hop=float(hop_limit(range_km)),
                )
        return name

    # ------------------------------------------------- NetworkX fallback
    def _nx_graph(self, range_km: int) -> nx.Graph:
        key = int(range_km)
        with self._lock:
            if key not in self._nx_cache:
                # Semua relasi diambil sekali dari Neo4j, graf per range dibuat di memori
                # (penting untuk database jarak jauh seperti AuraDB).
                if self._nx_all is None:
                    nodes = [r["id"] for r in db.query("MATCH (s:Station) RETURN s.site_id AS id")]
                    edges = db.query(
                        "MATCH (a:Station)-[r:REACHABLE]->(b:Station) "
                        "RETURN a.site_id AS a, b.site_id AS b, r.km AS km"
                    )
                    self._nx_all = (nodes, [(e["a"], e["b"], e["km"]) for e in edges])
                nodes, edges = self._nx_all
                hop = hop_limit(range_km)
                G = nx.Graph()
                G.add_nodes_from(nodes)
                G.add_edges_from((a, b, {"km": km}) for a, b, km in edges if km <= hop)
                self._nx_cache[key] = G
            return self._nx_cache[key]

    # ------------------------------------------------- RQ3: centralitas
    def betweenness(self, range_km: int, limit: int = 10) -> list[dict]:
        """Betweenness centrality.

        score            : skor mentah (jumlah pasangan yang jalur terpendeknya lewat node ini)
        score_normalized : skor / jumlah pasangan di komponen node tsb, skala 0-1
                           (sama dengan Gambar 5 report).
        """
        key = int(range_km)
        if key not in self._betweenness_cache:
            if self.use_gds:
                g = self._range_graph(range_km)
                rows = db.query(
                    "CALL gds.betweenness.stream($g) YIELD nodeId, score "
                    "RETURN gds.util.asNode(nodeId).site_id AS site_id, score",
                    g=g,
                )
                raw = {r["site_id"]: r["score"] for r in rows}
            else:
                raw = nx.betweenness_centrality(self._nx_graph(range_km), normalized=False)
            comp = self.components(range_km)
            size = Counter(comp.values())

            def norm(sid: int, v: float) -> float:
                n = size[comp[sid]]
                return v / ((n - 1) * (n - 2) / 2) if n > 2 else 0.0

            scores = {sid: (v, norm(sid, v)) for sid, v in raw.items()}
            ranked = sorted(scores.items(), key=lambda kv: kv[1][0], reverse=True)
            self._betweenness_cache[key] = [
                {"site_id": sid, "score": round(raw, 2), "score_normalized": round(norm, 4),
                 "component_pairs": (size[comp[sid]] - 1) * (size[comp[sid]] - 2) // 2}
                for sid, (raw, norm) in ranked
            ]
        top = self._betweenness_cache[key][:limit]
        stations = self.stations_by_ids([t["site_id"] for t in top])
        return [
            {"rank": i + 1, **stations[t["site_id"]], **t} for i, t in enumerate(top)
        ]

    def components(self, range_km: int, exclude: int | None = None) -> dict[int, int]:
        """WCC: site_id -> component id (opsional tanpa satu SPKLU)."""
        if self.use_gds:
            g = self._range_graph(range_km)
            if exclude is None:
                rows = db.query(
                    "CALL gds.wcc.stream($g) YIELD nodeId, componentId "
                    "RETURN gds.util.asNode(nodeId).site_id AS site_id, componentId AS c",
                    g=g,
                )
                return {r["site_id"]: r["c"] for r in rows}
            tmp = f"spklu_tmp_{uuid.uuid4().hex[:10]}"
            try:
                db.query(
                    """
                    CALL gds.graph.filter($tmp, $g, 'n.site_id <> $sid', '*', {parameters: {sid: $sid}})
                    YIELD graphName RETURN graphName
                    """,
                    tmp=tmp, g=g, sid=exclude,
                )
                rows = db.query(
                    "CALL gds.wcc.stream($tmp) YIELD nodeId, componentId "
                    "RETURN gds.util.asNode(nodeId).site_id AS site_id, componentId AS c",
                    tmp=tmp,
                )
                return {r["site_id"]: r["c"] for r in rows}
            finally:
                db.query("CALL gds.graph.drop($tmp, false) YIELD graphName RETURN graphName", tmp=tmp)
        G = self._nx_graph(range_km)
        if exclude is not None:
            G = G.subgraph([n for n in G.nodes if n != exclude])
        comp = {}
        for i, nodes in enumerate(sorted(nx.connected_components(G), key=len, reverse=True)):
            for n in nodes:
                comp[n] = i
        return comp

    def component_summary(self, range_km: int, top: int = 10) -> dict:
        comp = self.components(range_km)
        sizes = Counter(comp.values())
        ordered = sizes.most_common()
        # id komponen dinormalkan: 0 = komponen terbesar, 1 = kedua, ...
        rank = {cid: i for i, (cid, _) in enumerate(ordered)}
        prov_by_comp: dict[int, Counter] = {}
        stations = self.stations_by_ids(list(comp.keys()))
        for sid, cid in comp.items():
            prov_by_comp.setdefault(rank[cid], Counter())[stations[sid]["province"]] += 1
        return {
            "range_km": range_km,
            "max_hop_km": hop_limit(range_km),
            "engine": self.engine_name,
            "total_stations": len(comp),
            "component_count": len(sizes),
            "largest_component": ordered[0][1] if ordered else 0,
            "isolated_stations": sum(1 for _, s in ordered if s == 1),
            "components": [
                {
                    "component": rank[cid],
                    "size": size,
                    "provinces": [p for p, _ in prov_by_comp[rank[cid]].most_common(5)],
                }
                for cid, size in ordered[:top]
            ],
            "station_component": {sid: rank[cid] for sid, cid in comp.items()},
        }

    def removal_impact(self, range_km: int, site_id: int, include_stations: bool = True) -> dict:
        """Uji hapus (Q6): berapa SPKLU terputus jika `site_id` tutup."""
        self.ensure_station(site_id)
        before = self.components(range_km)
        after = self.components(range_km, exclude=site_id)
        own = before[site_id]
        members = [n for n, c in before.items() if c == own and n != site_id]
        groups = Counter(after[n] for n in members)
        main = groups.most_common(1)[0][0] if groups else None
        cut = [n for n in members if after[n] != main]
        largest_before = max(Counter(before.values()).values())
        largest_after = max(Counter(after.values()).values()) if after else 0
        stations = self.stations_by_ids(cut + [site_id]) if include_stations else {}
        prov = Counter(stations[n]["province"] for n in cut) if include_stations else Counter()
        return {
            "range_km": range_km,
            "max_hop_km": hop_limit(range_km),
            "engine": self.engine_name,
            "removed": stations.get(site_id) if include_stations else {"site_id": site_id},
            "disconnected_count": len(cut),
            "is_critical": len(cut) > 0,
            "component_size_before": len(members) + 1,
            "largest_component_before": largest_before,
            "largest_component_after": largest_after,
            "affected_provinces": dict(prov.most_common()),
            "disconnected_stations": [stations[n] for n in cut] if include_stations else [],
        }

    def critical_points(
        self, range_km: int, min_disconnected: int = 5, candidates: int = 20, scope: str = "main"
    ) -> dict:
        """Titik rawan: kandidat = betweenness tertinggi (+ articulation points jika tersedia),
        lalu dibuktikan dengan uji hapus + WCC.

        scope="main": hanya SPKLU di jaringan utama (komponen terbesar) -> sama dengan Tabel 2 report.
        scope="all" : juga SPKLU di komponen lain (mis. jaringan Sumatra utara yang belum
                      tersambung ke Jawa pada range kecil).
        """
        key = (int(range_km), min_disconnected, candidates, scope)
        if key in self._critical_cache:
            return self._critical_cache[key]
        comp = self.components(range_km)
        main_comp = Counter(comp.values()).most_common(1)[0][0]
        if self.use_gds:
            cand = [b["site_id"] for b in self.betweenness(range_km, limit=candidates)]
            method = f"top-{candidates} betweenness"
        else:
            # NetworkX: setiap SPKLU yang memutus wilayah pasti articulation point,
            # jadi kandidat AP saja sudah lengkap (betweenness eksak lambat di serverless).
            cand = []
            method = "articulation points"
        aps: list[int] = []
        if self.use_gds and self._ap_proc:
            g = self._range_graph(range_km)
            aps = [
                r["site_id"]
                for r in db.query(
                    f"CALL {self._ap_proc}($g) YIELD nodeId "
                    "RETURN gds.util.asNode(nodeId).site_id AS site_id",
                    g=g,
                )
            ]
        elif not self.use_gds:
            aps = list(nx.articulation_points(self._nx_graph(range_km)))
        if aps and self.use_gds:
            method += " + articulation points"
        cand = list(dict.fromkeys(cand + aps))
        if scope == "main":
            cand = [sid for sid in cand if comp.get(sid) == main_comp]

        results = []
        for sid in cand:
            imp = self.removal_impact(range_km, sid, include_stations=False)
            if imp["disconnected_count"] >= min_disconnected:
                results.append((sid, imp))
        stations = self.stations_by_ids([sid for sid, _ in results])
        bmap = {b["site_id"]: b for b in self._betweenness_cache.get(int(range_km), [])}
        critical = sorted(
            (
                {
                    **stations[sid],
                    "disconnected_count": imp["disconnected_count"],
                    "betweenness_normalized": bmap.get(sid, {}).get("score_normalized"),
                }
                for sid, imp in results
            ),
            key=lambda x: x["disconnected_count"],
            reverse=True,
        )
        out = {
            "range_km": range_km,
            "max_hop_km": hop_limit(range_km),
            "engine": self.engine_name,
            "method": method,
            "scope": scope,
            "candidates_tested": len(cand),
            "min_disconnected": min_disconnected,
            "largest_component": max(Counter(comp.values()).values()),
            "critical_points": critical,
        }
        self._critical_cache[key] = out
        return out


engine = GraphEngine()
