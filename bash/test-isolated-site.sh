#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
directory=$(mktemp -d "/tmp/isolated.XXXXXX")
fixture="isolated-fixture-$$"
proxy="isolated-proxy-$$"
cleanup() {
    docker rm -f "$proxy" "$fixture" >/dev/null 2>&1 || true
    rm -rf "$directory"
}
trap cleanup EXIT

test_profile() {
    local profile=$1 port
    sed 's/SITE_HOST/isolated.test/g;s/SITE_KEY/k51fixture/g' "$profile" > "$directory/default.conf"
    docker run -d --rm --name "$fixture" -p 127.0.0.1::8080 \
        -v "$PWD/check/isolatedSite.mjs:/fixture.mjs:ro" node:24-trixie-slim node /fixture.mjs fixture >/dev/null
    port=$(docker port "$fixture" 8080/tcp | cut -d: -f2)
    docker run -d --name "$proxy" --network "container:$fixture" \
        -v "$directory/default.conf:/etc/nginx/conf.d/default.conf:ro" nginx:1.27-alpine >/dev/null
    for attempt in {1..40}; do
        if curl --silent --fail -H 'Host: isolated.test' "http://127.0.0.1:$port/" >/dev/null; then
            break
        fi
        sleep 0.25
    done
    node check/isolatedSite.mjs "$port" "${@:2}" || { docker logs "$proxy" 2>&1 | tail -10; exit 1; }
    docker rm -f "$proxy" "$fixture" >/dev/null
}

test_migration() {
    node bash/isolated-site.mjs "$1" > "$directory/migration.conf"
    test_profile "$directory/migration.conf" "$1"
}

test_profile bash/isolated-site.conf.example
echo '{"/":"index.html","/Tag/How to":"one.html","/Test-(A).2":"two.html","/locked":"three.html"}' > "$directory/routes.json"
if [[ -n ${SITE_MEDIA+x} ]]; then
    echo 'SITE_MEDIA is no longer supported' >&2
    exit 1
fi
if node bash/isolated-site.mjs "$directory/routes.json" media.json 2>/dev/null; then
    exit 1
fi
test_migration "$directory/routes.json"
if [[ -n ${SITE_ROUTES:-} ]]; then
    test_migration "$SITE_ROUTES"
fi
