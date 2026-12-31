# Use the same validation, transaction guards and balance checks as the CLI import.
FROM python:3.11-slim AS demo
WORKDIR /build
COPY dl_service/ingest_dual_domain_data.py ./dl_service/
COPY scripts/demo ./scripts/demo
COPY scripts/trace_demo.py ./scripts/
RUN python -c "from dl_service import ingest_dual_domain_data as d; print(d.sql_batch(d.load_samples(), True))" > /05-menu.sql \
 && python -c "from scripts import trace_demo as t; print(t.sql_batch(t.plan(), align_to_import=True))" > /06-trace-demo.sql

FROM mysql:8.4
WORKDIR /docker-entrypoint-initdb.d
COPY src/main/resources/db/init.sql ./01-init.sql
COPY src/main/resources/db/upgrade_authoritative_knowledge_base.sql ./02-knowledge.sql
COPY src/main/resources/db/upgrade_practical_enhancements.sql ./03-practical.sql
COPY src/main/resources/db/upgrade_v2_1_0.sql ./04-trace.sql
COPY src/main/resources/db/upgrade_v2_3_0.sql ./04b-incidents.sql
COPY src/main/resources/db/upgrade_public_accounts.sql ./04c-site-accounts.sql
COPY src/main/resources/db/upgrade_public_security.sql ./04d-site-security.sql
COPY src/main/resources/db/upgrade_public_passkeys.sql ./04e-passkeys.sql
COPY src/main/resources/db/upgrade_public_recovery.sql ./04f-recovery.sql
COPY --from=demo /05-menu.sql /06-trace-demo.sql ./
# MySQL only runs initdb.d on a new data directory. A partial import must not pass on restart.
RUN printf 'touch /var/lib/mysql/.fs-demo-ready\n' > 07-ready.sh
WORKDIR /
