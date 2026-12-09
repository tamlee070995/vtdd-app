#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
release=${1:?built release required}
database=${2:?inactive reviewed SQLite required}
[[ "$release" == /srv/vtdd/releases/* ]] || exit 2
test -s "$release/.next/BUILD_ID"
test ! -e /var/lib/vtdd/pmh/review.sqlite
install -o vtdd -g vtdd -m 0600 "$database" /var/lib/vtdd/pmh/review.sqlite
/opt/node-current/bin/node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1]);if(db.prepare("SELECT value FROM pmh_settings WHERE key=?").get("active")?.value!=="false")throw Error("Expected inactive review book");db.close();' /var/lib/vtdd/pmh/review.sqlite
test -e /etc/vtdd/app.env.before-pmh || install -o root -g vtdd -m 0640 /etc/vtdd/app.env /etc/vtdd/app.env.before-pmh
awk '!/^PMH_(DATABASE_PATH|CONFIG_PATH)=/' /etc/vtdd/app.env > /etc/vtdd/app.env.pmh-next
printf '\nPMH_DATABASE_PATH=/var/lib/vtdd/pmh/review.sqlite\nPMH_CONFIG_PATH=/etc/vtdd/pmh.json\n' >> /etc/vtdd/app.env.pmh-next
chown root:vtdd /etc/vtdd/app.env.pmh-next
chmod 0640 /etc/vtdd/app.env.pmh-next
mv /etc/vtdd/app.env.pmh-next /etc/vtdd/app.env
ln -sfn /etc/vtdd/app.env "$release/.env.production.local"
ln -sfn "$release" /srv/vtdd/current
systemctl restart vtdd
for attempt in $(seq 1 20); do
  if curl -fsS -o /dev/null http://127.0.0.1:3000/cong-cu-ho-tro/pmh; then
    printf 'Published for review; PMH issuance remains disabled.\n'
    exit 0
  fi
  sleep 2
done
exit 1
