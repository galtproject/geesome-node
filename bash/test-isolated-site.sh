#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
directory=$(mktemp -d "$PWD/.isolated.XXXXXX")
fixture="isolated-fixture-$$"
proxy="isolated-proxy-$$"
cleanup() {
    docker rm -f "$proxy" "$fixture" >/dev/null 2>&1 || true
    rm -rf "$directory"
}
trap cleanup EXIT
sed 's/SITE_HOST/isolated.test/g;s/SITE_KEY/k51fixture/g' bash/isolated-site.conf.example > "$directory/default.conf"
docker run -d --rm --name "$fixture" -p 127.0.0.1::8080 \
    -v "$PWD/check/isolatedSite.mjs:/fixture.mjs:ro" node:24-trixie-slim node /fixture.mjs fixture >/dev/null
port=$(docker port "$fixture" 8080/tcp | cut -d: -f2)
docker run -d --rm --name "$proxy" --network "container:$fixture" \
    -v "$directory/default.conf:/etc/nginx/conf.d/default.conf:ro" nginx:1.27-alpine >/dev/null
for attempt in {1..40}; do
    if curl --silent --fail -H 'Host: isolated.test' "http://127.0.0.1:$port/" >/dev/null; then
        break
    fi
    sleep 0.25
done
node check/isolatedSite.mjs "$port" || { docker logs "$proxy"; exit 1; }
