"""Asumsi model (lihat Bab 4.2 report)."""

ROAD_FACTOR = 1.3          # jarak jalan ~= jarak garis lurus x 1.3
SAFE_HOP_RATIO = 0.8       # lompatan aman = 80% range mobil
MAX_RANGE_KM = 480         # range terbesar yang didukung
MAX_EDGE_KM = SAFE_HOP_RATIO * MAX_RANGE_KM  # 384 km: batas relasi :REACHABLE
MIN_RANGE_KM = 50

DEFAULT_RANGES = [150, 200, 250, 300, 400, 480]
# Bobot per lompatan: jauh lebih besar dari total km path mana pun, sehingga
# Dijkstra(hop_cost) = jumlah berhenti minimum, tie-break jarak terpendek.
HOP_WEIGHT = 100000.0

MAX_PATH_HOPS = 80         # batas panjang path untuk query shortest path

# Preset kota -> SPKLU acuan (dipakai di report)
CITY_PRESETS = {
    "surabaya": {"label": "Surabaya", "site_id": 607, "name": "SPKLU PLN ULP Embong Wungu"},
    "jakarta": {"label": "Jakarta", "site_id": 233, "name": "SPKLU HVT PLN UID JAKARTA RAYA"},
    "denpasar": {"label": "Denpasar", "site_id": 752, "name": "SPKLU PLN ULP DENPASAR"},
    "medan": {"label": "Medan", "site_id": 840, "name": "SPKLU PLN ULP Medan Kota"},
    "lubuk_linggau": {"label": "Lubuk Linggau", "site_id": 80, "name": "SPKLU PLN ULP LUBUK LINGGAU"},
}


def hop_limit(range_km: float) -> float:
    return round(SAFE_HOP_RATIO * range_km, 1)
