#!/usr/bin/env bash
# Отдельный кластер на временном runner. Данные не выходят за loopback.
set -euo pipefail
sudo pg_createcluster 16 sverka --port 54322 --start-conf manual
printf "%s\n" "listen_addresses = '127.0.0.1'" | sudo tee -a /etc/postgresql/16/sverka/postgresql.conf >/dev/null
sudo -u postgres pg_ctlcluster 16 sverka start
sudo -u postgres psql -p 54322 -v ON_ERROR_STOP=1 -c "alter user postgres password 'postgres'" >/dev/null
node scripts/github/init-worker-db.cjs
