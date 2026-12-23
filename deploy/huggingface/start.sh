#!/bin/bash
# Nyalakan Neo4j, import CSV ke graf, lalu jalankan API + web app di port 7860.
set -euo pipefail

# Password acak setiap start; Neo4j tidak terbuka ke luar container.
NEO4J_PASSWORD="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
export NEO4J_PASSWORD
# Launcher Neo4j membaca semua variabel NEO4J_* sebagai pengaturan server,
# jadi variabel milik backend disembunyikan saat menjalankannya.
neo_env() { env -u NEO4J_URI -u NEO4J_USER -u NEO4J_PASSWORD "$@"; }
neo_env neo4j-admin dbms set-initial-password "$NEO4J_PASSWORD" >/dev/null
neo_env neo4j start

cd /app/backend
python - <<'PY'
import os, time
from neo4j import GraphDatabase
auth = (os.environ["NEO4J_USER"], os.environ["NEO4J_PASSWORD"])
for i in range(120):
    try:
        with GraphDatabase.driver(os.environ["NEO4J_URI"], auth=auth) as d:
            d.verify_connectivity()
        print("Neo4j siap", flush=True)
        break
    except Exception:
        time.sleep(2)
else:
    raise SystemExit("Neo4j gagal menyala")
PY

python -m scripts.import_data
exec uvicorn app.main:app --host 0.0.0.0 --port 7860
