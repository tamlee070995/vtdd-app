#!/usr/bin/env bash
set -Eeuo pipefail

test "$(id -u)" = 0
umask 077
repo=${VTDD_GITHUB_REPOSITORY:?repository required}
[[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]]
state=/var/lib/vtdd-github-release
mirror="$state/source.git"
current=/srv/vtdd/current
releases=/srv/vtdd/releases
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND="ssh -F /dev/null -oBatchMode=yes -oConnectTimeout=15 -oIdentitiesOnly=yes -oStrictHostKeyChecking=yes -oHostKeyAlgorithms=ssh-ed25519 -oUserKnownHostsFile=/etc/vtdd/github-release/known_hosts -i /etc/vtdd/github-release/deploy_key"

complete_release() {
  [[ ${1%/*} == "$releases" && -d "$1" && ! -L "$1" &&
    -s "$1/.next/BUILD_ID" && -d "$1/node_modules" ]]
}

prune_releases() {
  local active=$1 release failed=0
  local -a retained=()
  [[ -f "$state/retained" ]] || return 0
  mapfile -t retained < "$state/retained" || return 1
  if [[ ${#retained[@]} != 2 || ${retained[0]} != "$active" || ${retained[1]} == "$active" ]] ||
    [[ $(readlink -f "$current") != "$active" ]] ||
    ! complete_release "$active" || ! complete_release "${retained[1]}"; then
    printf 'Chưa xác minh được hai bản cần giữ. Xin kiểm tra lại.\n' >&2
    return 1
  fi
  for release in "$releases"/github-*; do
    [[ ${release##*/} =~ ^github-[0-9a-f]{40}$ && -d "$release" && ! -L "$release" &&
      -f "$release/package-lock.json" && "$release" != "$active" && "$release" != "${retained[1]}" ]] || continue
    if rm -rf --one-file-system -- "$release"; then
      printf 'Đã dọn bản cũ %s.\n' "${release##*/}"
    else
      failed=1
    fi
  done
  return "$failed"
}

exec 9>/run/lock/vtdd-release.lock
flock -x 9
previous=$(readlink -f "$current")
complete_release "$previous"
test -f /etc/vtdd/app.env
if [[ ! -d "$mirror" ]]; then git init --bare --quiet "$mirror"; fi
git --git-dir="$mirror" fetch --quiet --no-tags "ssh://git@ssh.github.com:443/$repo.git" refs/heads/main
commit=$(git --git-dir="$mirror" rev-parse --verify 'FETCH_HEAD^{commit}')
[[ "$commit" =~ ^[0-9a-f]{40}$ ]]
candidate="$releases/github-$commit"
if [[ "$previous" == "$candidate" ]]; then
  prune_releases "$previous"
  exit 0
fi
if [[ -f "$state/failed" && $(cat "$state/failed") == "$commit" ]]; then
  printf 'Bản %s đã gặp lỗi. Web đang giữ bản trước.\n' "$commit"
  exit 0
fi
if [[ -e "$candidate" ]]; then
  printf 'Thư mục của bản %s đã có sẵn.\n' "$commit" >&2
  exit 1
fi
available_space() { df -Pk "$releases" | awk 'NR==2 {print $4}'; }
minimum_space=$((2 * 1024 * 1024))
if (( $(available_space) < minimum_space )); then
  prune_releases "$previous"
fi
if (( $(available_space) < minimum_space )); then
  printf 'VPS cần ít nhất 2 GB còn trống để biên dịch bản mới.\n' >&2
  exit 1
fi

activate() {
  local staging
  staging=$(mktemp -d /srv/vtdd/.github-swap.XXXXXX)
  ln -s "$1" "$staging/current"
  mv -Tf "$staging/current" "$current"
  rmdir "$staging"
}
created=0
rollback() {
  local result=$?
  if (( result == 0 )); then return; fi
  set +e
  if [[ $(readlink -f "$current") == "$candidate" ]]; then
    printf 'Trở về bản %s.\n' "$previous" >&2
    activate "$previous" && systemctl restart vtdd
  fi
  if (( created )) && [[ $(readlink -f "$current") != "$candidate" ]]; then
    rm -rf --one-file-system -- "$candidate"
  fi
  printf '%s\n' "$commit" > "$state/failed"
}
trap rollback EXIT
install -d -o vtdd -g vtdd -m 0750 "$candidate"
created=1
git --git-dir="$mirror" archive "$commit" | sudo -u vtdd -- tar -xf - -C "$candidate" --no-same-owner
sudo -u vtdd -- ln -s /etc/vtdd/app.env "$candidate/.env.production.local"
sudo -u vtdd -H bash -c '
  set -e
  cd "$1"
  export PATH=/opt/node-current/bin:/usr/bin:/bin NEXT_TELEMETRY_DISABLED=1
  npm ci --no-audit --no-fund
  NODE_OPTIONS=--max-old-space-size=2048 npm run build
' bash "$candidate"
complete_release "$candidate"
activate "$candidate"
systemctl restart vtdd

/opt/node-current/bin/node - <<'NODE'
const assert = require("node:assert/strict");
const endpoint = "http://127.0.0.1:3000";
async function verify() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(endpoint+"/", { signal: AbortSignal.timeout(5000) });
      const ready = response.ok;
      await response.body?.cancel();
      if (ready) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve,1500));
  }
  const homepage = await fetch(endpoint+"/", { signal: AbortSignal.timeout(5000) });
  assert.equal(homepage.status,200);
  await homepage.body?.cancel();
  const fee = "/cong-cu-ho-tro/tinh-lech-phi-thu-cu";
  const desktop = await fetch(endpoint+fee, { signal: AbortSignal.timeout(5000) });
  assert.equal(desktop.status,200);
  assert.match(await desktop.text(),/Đăng nhập công cụ/);
  const phone = await fetch(endpoint+fee, {
    signal: AbortSignal.timeout(5000),
    headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Mobile Safari/604.1" },
  });
  assert.equal(phone.status,200);
  assert.match(await phone.text(),/Chức năng không hỗ trợ trên điện thoại/);
  const protectedApi = await fetch(endpoint+"/api/tradein-fee/preview?op=operations", { signal: AbortSignal.timeout(5000) });
  assert.equal(protectedApi.status,401);
  await protectedApi.body?.cancel();
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });
NODE
retained=$(mktemp "$state/.retained.XXXXXX")
printf '%s\n' "$candidate" "$previous" > "$retained"
mv -Tf -- "$retained" "$state/retained"
trap - EXIT
rm -f -- "$state/failed"
printf 'Đã đưa bản GitHub %s lên web.\n' "$commit"
prune_releases "$candidate"
