#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ $# != 1 && ( $# != 2 || ${2:-} != --enroll ) ]]; then
    echo 'Usage: bash bash/refresh-sites.sh approvals.json [--enroll]' >&2
    exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
dir=${SITES_CONFIG_DIR:?set SITES_CONFIG_DIR to the dedicated absolute mount path}
[[ $dir == /* && -f $1 ]]
compose() {
    bash "$root/bash/docker-compose.sh" --profile sites exec -T "$@"
}
live="$dir/sites.conf"
work="$dir/.refresh"
mkdir "$work"
trap 'rm -rf "$work"' EXIT
enrollment=()
if [[ ${2:-} != --enroll ]]; then
    IFS= read -r header < "$live"
    [[ $header == '# enrolled '* ]]
    pins=${header#\# enrolled }
    if [[ -e $dir/.reload ]]; then
        pins="retry ${pins#* }"
    fi
    enrollment=(-e "SITES_ENROLLED=$pins")
fi
compose ${enrollment[@]+"${enrollment[@]}"} web node bash/sites.mjs - < "$1" > "$work/candidate"
if grep -qx '# unchanged' "$work/candidate"; then
    exit 0
fi
grep -q '^# enrolled ' "$work/candidate"
if [[ -f $live && ! -e $dir/.reload ]]; then
    # A content-only publication can change the fingerprint without changing nginx.
    tail -n +2 "$live" > "$work/current-body"
    tail -n +2 "$work/candidate" > "$work/new-body"
    if cmp -s "$work/current-body" "$work/new-body"; then
        mv "$work/candidate" "$live"
        exit 0
    fi
fi
# Check the mounted candidate before replacing even the on-disk configuration.
echo 'events {} http { include /etc/nginx/conf.d/.refresh/candidate; }' > "$work/test"
compose sites nginx -t -c /etc/nginx/conf.d/.refresh/test
if [[ -f $live ]]; then
    cp "$live" "$work/previous"
fi
touch "$dir/.reload"
mv "$work/candidate" "$live"
if compose sites nginx -t && compose sites nginx -s reload; then
    rm "$dir/.reload"
else
    if [[ -f $work/previous ]]; then
        mv "$work/previous" "$live"
    else
        rm "$live"
    fi
    exit 1
fi
