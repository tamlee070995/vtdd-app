#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
umask 077
repo=${1:?repository required}
[[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]]
config=/etc/vtdd/github-release
test -f "$config/deploy_key"
test -f "$config/known_hosts"
test -s /srv/vtdd/current/.next/BUILD_ID
bash -n pull-github-release.sh
GIT_SSH_COMMAND="ssh -F /dev/null -oBatchMode=yes -oConnectTimeout=15 -oIdentitiesOnly=yes -oStrictHostKeyChecking=yes -oHostKeyAlgorithms=ssh-ed25519 -oUserKnownHostsFile=$config/known_hosts -i $config/deploy_key" \
  git ls-remote --exit-code "ssh://git@ssh.github.com:443/$repo.git" refs/heads/main
printf 'VTDD_GITHUB_REPOSITORY=%s\n' "$repo" > "$config/repository.env"
install -d -o root -g root -m 0755 /usr/local/libexec
install -o root -g root -m 0755 pull-github-release.sh /usr/local/libexec/vtdd-pull-github-release
install -o root -g root -m 0644 vtdd-github-release.service vtdd-github-release.timer /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/vtdd-github-release.service /etc/systemd/system/vtdd-github-release.timer
systemctl daemon-reload
systemctl enable --now vtdd-github-release.timer
