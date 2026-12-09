#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
umask 077
config=/etc/vtdd/github-release
install -d -o root -g root -m 0700 "$config"
known_hosts=$(mktemp "$config/known_hosts.XXXXXX")
trap 'rm -f -- "$known_hosts"' EXIT
ssh-keyscan -T 10 -p 443 -t ed25519 ssh.github.com > "$known_hosts"
fingerprint=$(ssh-keygen -lf "$known_hosts" | awk '{print $2}' | sort -u)
test "$fingerprint" = 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'
install -o root -g root -m 0600 "$known_hosts" "$config/known_hosts"
if [[ ! -f "$config/deploy_key" ]]; then
  ssh-keygen -q -t ed25519 -N '' -C vtdd-production-deploy -f "$config/deploy_key"
fi
ssh-keygen -y -f "$config/deploy_key"
