#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
book=${1:?path to the final inactive book required}
[[ "$book" =~ ^/var/lib/vtdd/pmh/[a-zA-Z0-9-]+\.sqlite$ ]] || exit 2
test -f "$book"
test "$book" != /var/lib/vtdd/pmh/review.sqlite
test -s /srv/vtdd/current/.next/BUILD_ID

# This step only exposes the final book for review. Activation is separate.
sudo -u vtdd /opt/node-current/bin/node - "$book" <<'NODE'
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.argv[2],{readOnly:true});
const settings=db.prepare('SELECT value FROM pmh_settings WHERE key=?');
const baseline=JSON.parse(settings.get('source_snapshot')?.value||'{}');
if(settings.get('active')?.value!=='false'||baseline.frozen!==true||!/^[a-f0-9]{64}$/.test(baseline.digest||''))throw Error('Expected the final inactive PMH import');
if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('PMH integrity check failed');
db.close();
NODE

config=/etc/vtdd/app.env
previous=$(mktemp /etc/vtdd/.pmh-before-final.XXXXXX)
updated=$(mktemp /etc/vtdd/.pmh-final.XXXXXX)
cp --preserve=mode,ownership "$config" "$previous"
awk '!/^PMH_DATABASE_PATH=/' "$config" > "$updated"
printf '\nPMH_DATABASE_PATH=%s\n' "$book" >> "$updated"
chown root:vtdd "$updated"
chmod 0640 "$updated"
mv "$updated" "$config"

if systemctl restart vtdd; then
  for attempt in $(seq 1 20); do
    if curl --fail --silent --max-time 4 --output /dev/null http://127.0.0.1:3000/cong-cu-ho-tro/pmh; then
      printf 'Final PMH book is connected and issuance remains disabled.\n'
      exit 0
    fi
    sleep 2
  done
fi

mv "$previous" "$config"
systemctl restart vtdd
printf 'Website returned to the review book after the health check failed.\n' >&2
exit 1
