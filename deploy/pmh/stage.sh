#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
archive=${1:?archive required}
release_id=${2:?release ID required}
config=${3:?private native config required}
database=${4:?inactive rehearsal database required}
[[ "$release_id" =~ ^[a-zA-Z0-9-]+$ ]] || exit 2
release="/srv/vtdd/releases/$release_id"
test ! -e "$release"
install -d -o vtdd -g vtdd -m 0750 "$release"
install -d -o vtdd -g vtdd -m 0700 /var/lib/vtdd/pmh
install -o root -g vtdd -m 0640 "$config" /etc/vtdd/pmh.json
test ! -e /var/lib/vtdd/pmh/staging.sqlite
install -o vtdd -g vtdd -m 0600 "$database" /var/lib/vtdd/pmh/staging.sqlite
install -o root -g vtdd -m 0640 /etc/vtdd/app.env /etc/vtdd/pmh-stage.env
printf '\nPMH_DATABASE_PATH=/var/lib/vtdd/pmh/staging.sqlite\nPMH_CONFIG_PATH=/etc/vtdd/pmh.json\n' >> /etc/vtdd/pmh-stage.env
tar -xzf "$archive" -C "$release" --no-same-owner
ln -s /etc/vtdd/pmh-stage.env "$release/.env.production.local"
chown -R vtdd:vtdd "$release"
sudo -u vtdd -H bash -c 'cd "$1"; export PATH=/opt/node-current/bin:/usr/bin:/bin; export NEXT_TELEMETRY_DISABLED=1; npm ci --no-audit --no-fund; NODE_OPTIONS=--max-old-space-size=2048 npm run build' bash "$release"
test -s "$release/.next/BUILD_ID"
# Loopback only; leave the current release and public Nginx configuration alone.
systemd-run --unit=vtdd-pmh-preview --uid=vtdd --gid=vtdd --working-directory="$release" --property=Environment=NODE_ENV=production --property=Environment=VTDD_BACKUP_DIR=/var/lib/vtdd/pmh/staging-backups --property=UMask=0077 --property=Restart=on-failure /opt/node-current/bin/node "$release/node_modules/next/dist/bin/next" start --hostname 127.0.0.1 --port 3002
printf 'Staging release: %s\n' "$release_id"
