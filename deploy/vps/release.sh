#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
archive=${1:?source archive required}
release_id=${2:?release ID required}
[[ "$release_id" =~ ^[a-zA-Z0-9-]+$ ]] || exit 2
release="/srv/vtdd/releases/$release_id"
test ! -e "$release"
install -d -o vtdd -g vtdd -m 0750 "$release"
tar -xzf "$archive" -C "$release" --no-same-owner
ln -s /etc/vtdd/app.env "$release/.env.production.local"
chown -R vtdd:vtdd "$release"
sudo -u vtdd -H bash -c 'cd "$1"; export PATH=/opt/node-current/bin:/usr/bin:/bin; export NEXT_TELEMETRY_DISABLED=1; npm ci --no-audit --no-fund; NODE_OPTIONS=--max-old-space-size=2048 npm run build' bash "$release"
test -s "$release/.next/BUILD_ID"
ln -sfn "$release" /srv/vtdd/current
systemctl daemon-reload
systemctl enable vtdd
systemctl restart vtdd
for attempt in $(seq 1 30); do
  if curl -fsS -o /dev/null http://127.0.0.1:3000/; then
    printf 'Release ready: %s\n' "$release_id"
    exit 0
  fi
  sleep 2
done
systemctl status vtdd --no-pager
exit 1
