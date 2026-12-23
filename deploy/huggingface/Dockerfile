# SPKLU Router: Neo4j + GDS + FastAPI dalam satu container (Hugging Face Spaces, Docker).
# Versi sama dengan docker-compose.yml lokal supaya hasil rute identik.
FROM neo4j:5.26.34-community
SHELL ["/bin/bash", "-c"]

USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Plugin Graph Data Science (versi pasangan Neo4j 5.26.34, lihat graphdatascience.ninja/versions.json)
RUN curl -fsSL -o /var/lib/neo4j/plugins/neo4j-graph-data-science-2.13.15.jar \
      https://graphdatascience.ninja/neo4j-graph-data-science-2.13.15.jar

# Neo4j hanya bisa diakses dari dalam container (Bolt di localhost, Browser HTTP mati).
# Baris lama dengan kunci yang sama dihapus dulu agar tidak dobel.
RUN printf '%s\n' \
      'server.default_listen_address=127.0.0.1' \
      'server.bolt.listen_address=127.0.0.1:7687' \
      'server.http.enabled=false' \
      'server.https.enabled=false' \
      'server.memory.heap.initial_size=1G' \
      'server.memory.heap.max_size=2G' \
      'server.memory.pagecache.size=512m' \
      'dbms.security.procedures.unrestricted=gds.*' \
      'dbms.security.procedures.allowlist=gds.*' \
      'dbms.usage_report.enabled=false' \
      > /tmp/extra.conf \
 && cut -d= -f1 /tmp/extra.conf | while read -r k; do sed -i "/^${k//./\\.}=/d" /var/lib/neo4j/conf/neo4j.conf; done \
 && cat /tmp/extra.conf >> /var/lib/neo4j/conf/neo4j.conf && rm /tmp/extra.conf

# Hugging Face menjalankan container sebagai user UID 1000
RUN useradd -m -u 1000 user \
 && mkdir -p /data /logs \
 && chown -R user:user /var/lib/neo4j /data /logs

# Kode diambil langsung dari GitHub. Factory rebuild di Space = ambil versi terbaru branch ini.
ARG GITHUB_REPO=CheekyMaestro/FP_RSBP_EV
ARG BRANCH=backend-neo4j
ADD https://github.com/${GITHUB_REPO}/archive/refs/heads/${BRANCH}.tar.gz /tmp/src.tar.gz
WORKDIR /app
RUN mkdir /tmp/src && tar xzf /tmp/src.tar.gz -C /tmp/src --strip-components=1 \
 && mkdir -p backend data \
 && cp -r /tmp/src/backend/app /tmp/src/backend/scripts /tmp/src/backend/requirements.txt backend/ \
 && cp -r /tmp/src/frontend-dummy . \
 && cp /tmp/src/data/spklu_dc_sites.csv /tmp/src/data/ev_cars_indonesia.csv /tmp/src/data/ferry_routes.csv data/ \
 && cp /tmp/src/deploy/huggingface/start.sh . && sed -i 's/\r$//' start.sh && chmod +x start.sh \
 && rm -rf /tmp/src /tmp/src.tar.gz \
 && chown -R user:user /app \
 && python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r backend/requirements.txt

USER user
ENV HOME=/home/user PATH=/opt/venv/bin:$PATH \
    NEO4J_URI=bolt://127.0.0.1:7687 NEO4J_USER=neo4j \
    CYPHER_CONSOLE=true ANALYTICS_ENGINE=auto CORS_ORIGINS=*
EXPOSE 7860
# Entrypoint bawaan image Neo4j diganti: ia mengubah semua variabel NEO4J_* jadi pengaturan server.
ENTRYPOINT ["/app/start.sh"]
CMD []
