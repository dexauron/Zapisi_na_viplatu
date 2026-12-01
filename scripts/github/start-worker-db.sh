#!/usr/bin/env bash
# Отдельный кластер на временном runner. Данные не выходят за loopback.
set -euo pipefail
sudo pg_createcluster 16 sverka --port 54322 --start-conf manual
sudo pg_conftool 16 sverka set listen_addresses "'127.0.0.1'"
sudo -u postgres pg_ctlcluster 16 sverka start
sudo -u postgres psql -p 54322 -v ON_ERROR_STOP=1 -c "alter user postgres password 'postgres'" >/dev/null
node scripts/github/init-worker-db.cjs
