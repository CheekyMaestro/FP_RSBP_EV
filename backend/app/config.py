"""Konfigurasi aplikasi, dibaca dari environment / file backend/.env."""
import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent
load_dotenv(BACKEND_DIR / ".env")


class Settings:
    neo4j_uri: str = os.getenv("NEO4J_URI", "bolt://localhost:7687")
    # NEO4J_USERNAME = nama variabel di file kredensial Neo4j Aura
    neo4j_user: str = os.getenv("NEO4J_USER") or os.getenv("NEO4J_USERNAME") or "neo4j"
    neo4j_password: str = os.getenv("NEO4J_PASSWORD", "spklu12345")
    # Kosong = database utama akun (Aura memberi nama database sendiri per instance)
    neo4j_database: str | None = os.getenv("NEO4J_DATABASE") or None

    # CSV hasil pembersihan (861 lokasi SPKLU DC publik)
    data_csv: Path = Path(os.getenv("DATA_CSV", str(PROJECT_DIR / "data" / "spklu_dc_sites.csv")))

    # Dataset mobil listrik Indonesia (:Car, :Brand)
    cars_csv: Path = Path(os.getenv("CARS_CSV", str(PROJECT_DIR / "data" / "ev_cars_indonesia.csv")))

    # Rute ferry mobil antar pulau + koordinat pelabuhan (dipakai aturan R4)
    ferries_csv: Path = Path(os.getenv("FERRIES_CSV", str(PROJECT_DIR / "data" / "ferry_routes.csv")))

    # Cypher console read-only (seperti Neo4j Browser). Jangan aktifkan di server publik.
    cypher_console: bool = os.getenv("CYPHER_CONSOLE", "false").lower() in ("1", "true", "yes")
    cypher_timeout_s: float = float(os.getenv("CYPHER_TIMEOUT_S", "10"))

    # "*" atau daftar origin dipisah koma, mis. "http://localhost:5173,http://localhost:3000"
    cors_origins: list[str] = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]

    # "auto" = pakai GDS kalau plugin terpasang, kalau tidak pakai NetworkX.
    # "gds" / "networkx" untuk memaksa salah satu.
    analytics_engine: str = os.getenv("ANALYTICS_ENGINE", "auto").lower()

    # Isi database otomatis saat backend menyala bila masih kosong (dipakai di Render + Aura)
    auto_import: bool = os.getenv("AUTO_IMPORT", "false").lower() in ("1", "true", "yes")

    frontend_dir: Path = PROJECT_DIR / "frontend-dummy"


settings = Settings()
