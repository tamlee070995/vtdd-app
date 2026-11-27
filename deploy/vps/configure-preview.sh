#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
owner_ip=${1:?owner IPv4 required}
[[ "$owner_ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || exit 2
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
install -d -m 0755 /var/www/vtdd/migration-assets
install -m 0644 "$script_dir/migration-maintenance.html" /var/www/vtdd/migration-maintenance.html
cp /srv/vtdd/current/public/fonts/roboto/*.woff2 /var/www/vtdd/migration-assets/
sed 's|/fonts/roboto/|/migration-assets/|g' /srv/vtdd/current/app/roboto.css > /var/www/vtdd/migration-assets/roboto.css
chmod 0644 /var/www/vtdd/migration-assets/*
printf 'if ($remote_addr != %s) { return 503; }\n' "$owner_ip" > /etc/nginx/snippets/vtdd-owner-gate.conf
install -m 0644 "$script_dir/nginx-http.conf" /etc/nginx/sites-available/vtdd
nginx -t
systemctl reload nginx
