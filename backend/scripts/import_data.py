"""Import data SPKLU ke Neo4j.

Pemakaian (dari folder backend):
    python -m scripts.import_data              # pakai DATA_CSV dari .env
    python -m scripts.import_data path/ke.csv
"""
import sys
from pathlib import Path

from app.config import settings
from app.graph_engine import engine
from app.cars import import_cars
from app.importer import import_sites

if __name__ == "__main__":
    csv_path = Path(sys.argv[1]) if len(sys.argv) > 1 else settings.data_csv
    print(f"Import {csv_path} -> {settings.neo4j_uri} ...")
    result = import_sites(csv_path)
    result.update(import_cars(settings.cars_csv))
    engine.reset_cache()
    for k, v in result.items():
        print(f"  {k:15}: {v}")
    print(f"  GDS            : {engine.gds_version or 'tidak terpasang (fallback NetworkX)'}")
