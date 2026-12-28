#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
directory=$(mktemp -d /tmp/gee-sites.XXXXXX)
export SITES_CONFIG_DIR="$directory/conf" SITES_PORT=0 COMPOSE_PROFILES=
project="sites-$$-${RANDOM}"
compose() {
    docker compose -p "$project" -f docker-compose.yml -f "$directory/fixture.yml" --profile sites "$@"
}
cleanup() {
    compose down -t 1 >/dev/null
    rm -rf "$directory"
}
test "$(docker compose -p "$project" -f docker-compose.yml config --services | sort | xargs)" = "client ipfs postgres temp-cleaner web"
cat > "$directory/fixture.yml" <<YAML
services:
  fixture:
    image: node:24-trixie-slim
    command: node /fixture.mjs fixture --sites
    stop_grace_period: 1s
    volumes:
      - "$PWD/check/isolatedSite.mjs:/fixture.mjs:ro"
    networks:
      default:
        aliases: [web]
YAML
trap cleanup EXIT
if compose up -d --no-deps sites > "$directory/missing.log" 2>&1; then
    echo "Missing config directory accepted" >&2
    exit 1
fi
mkdir "$SITES_CONFIG_DIR"
compose up -d --no-deps sites
endpoint=$(compose port sites 8080)
[[ $endpoint == 127.0.0.1:* ]]
compose exec -T sites nginx -T > "$directory/empty.txt"
if grep -Eq '^[[:space:]]*(listen|server)[[:space:]]' "$directory/empty.txt" || \
    curl -s --max-time 2 --noproxy '*' "http://$endpoint/"; then
    echo "Unexpected server with empty configuration" >&2
    exit 1
fi
echo '{"/":"index.html","/Tag/How to":"one.html","/Test-(A).2":"two.html","/locked":"three.html"}' > "$directory/routes.json"
echo '[["/img/logo.svg","/logo.png"],["/images//_A.JPG","/media/1.jpeg"]]' > "$directory/media.json"
echo '{"/":"index.html","/only-second":"two.html"}' > "$directory/second.json"
echo '[["/img/logo.svg","/second.png"]]' > "$directory/pairs.json"
cat > "$directory/sites.json" <<'JSON'
[
  {"host":"isolated.test","key":"k51fixture","routes":"routes.json","media":"media.json"},
  {"host":"second.test","key":"k51second","routes":"second.json","media":"pairs.json"}
]
JSON
for invalid in isolated.test '*.test' 'a..test' 'x:80' 'x;return.test'; do
    sed "s/second.test/$invalid/" "$directory/sites.json" > "$directory/bad.json"
    ! node bash/sites.mjs "$directory/bad.json" 2>/dev/null || exit 1
done
for invalid in k51fixture 'x;return' 'x/y' '$host'; do
    sed "s|k51second|$invalid|" "$directory/sites.json" > "$directory/bad.json"
    ! node bash/sites.mjs "$directory/bad.json" 2>/dev/null || exit 1
done
node bash/sites.mjs "$directory/sites.json" > "$SITES_CONFIG_DIR/sites.conf"
if grep -E 'allow-same-origin|SITE_HOST|SITE_KEY|# (MIGRATION_|REDIRECTS)' "$SITES_CONFIG_DIR/sites.conf"; then
    exit 1
fi
compose up -d --no-deps fixture
compose exec -T sites nginx -t
compose exec -T sites nginx -s reload
probe() {
    curl -fsS --noproxy '*' --retry 20 --retry-delay 1 --retry-all-errors -H 'Host: second.test' "http://$endpoint/identity/" | grep -Fx /ipns/k51second/
}
probe
node check/isolatedSite.mjs "${endpoint##*:}" "$directory/routes.json" "$directory/media.json" --sites
compose up -d --no-deps --force-recreate fixture
probe
compose exec -T sites nginx -t
compose exec -T sites nginx -s reload
probe
