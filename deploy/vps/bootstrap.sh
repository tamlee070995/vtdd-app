#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

test "$(id -u)" = 0
apt-get update -qq
apt-get install -y --no-install-recommends ca-certificates curl xz-utils nginx certbot python3-certbot-nginx

# Install the latest maintained Node 22 release from the official distribution.
node_version=$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c 'import json,sys; print(next(v["version"] for v in json.load(sys.stdin) if v["version"].startswith("v22.") and v["lts"]))')
archive="node-${node_version}-linux-x64.tar.xz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL "https://nodejs.org/dist/${node_version}/${archive}" -o "$work/$archive"
curl -fsSL "https://nodejs.org/dist/${node_version}/SHASUMS256.txt" -o "$work/SHASUMS256.txt"
(cd "$work"; grep "  ${archive}$" SHASUMS256.txt | sha256sum -c -)
tar -xJf "$work/$archive" -C /opt
ln -sfn "/opt/node-${node_version}-linux-x64" /opt/node-current
for executable in node npm npx; do
  ln -sfn "/opt/node-current/bin/$executable" "/usr/local/bin/$executable"
done

if ! id vtdd >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/vtdd --create-home --shell /usr/sbin/nologin vtdd
fi
install -d -m 0755 /srv/vtdd/releases
install -d -o root -g vtdd -m 0750 /etc/vtdd
install -d -o vtdd -g vtdd -m 0700 /var/lib/vtdd/backups
install -d -m 0755 /var/www/letsencrypt
timedatectl set-timezone Asia/Ho_Chi_Minh

# Build-time headroom on the 4 GB VPS; the application still runs as one process.
if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
  if [ ! -e /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 0600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || printf '\n/swapfile none swap sw 0 0\n' >> /etc/fstab
printf 'vm.swappiness=10\n' > /etc/sysctl.d/90-vtdd.conf
sysctl -p /etc/sysctl.d/90-vtdd.conf
node --version
npm --version

