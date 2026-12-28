#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
directory=$(mktemp -d /tmp/gee-sites.XXXXXX)
export SITES_PORT=0 COMPOSE_PROFILES=
project="sites-$$-${RANDOM}"
compose() {
    docker compose -p "$project" -f docker-compose.yml -f "$directory/fixture.yml" --profile sites "$@"
}
cleanup() {
    if [[ -n ${gateway:-} ]]; then
        kill "$gateway" 2>/dev/null || true
        wait "$gateway" 2>/dev/null || true
    fi
    compose down -v -t 1 >/dev/null
    rm -rf "$directory"
}
test "$(docker compose -p "$project" -f docker-compose.yml config --services | sort | xargs)" = "client ipfs postgres temp-cleaner web"
# Run the real TS handlers with host dependencies. Bridge the container network
# to the loopback-only process on Docker Desktop without forwarding extra headers.
export PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
cat > "$directory/nginx.conf" <<YAML
events {}
stream { server { listen 2052; proxy_pass host.docker.internal:$PORT; } }
YAML
cat > "$directory/fixture.yml" <<YAML
services:
  web: !override
    image: nginx:1.27-alpine
    volumes:
      - "$directory/nginx.conf:/etc/nginx/nginx.conf:ro"
  postgres: !override
    image: postgres:14-alpine
    ports: ["127.0.0.1::5432"]
    environment:
      POSTGRES_PASSWORD: disposable
  ipfs: !override
    image: ipfs/kubo:v0.42.0
    environment:
      IPFS_TELEMETRY: "off"
    ports: ["127.0.0.1::5001"]
    command: ["daemon", "--offline"]
    volumes:
      - "$directory/tree:/export:ro"
YAML
trap cleanup EXIT
mkdir -p "$directory/tree/"{one/Tag/How\ to\ \(A\),one/media,one/images/gallery,one/v1/help,one/img,one/feed/post/7,two/only-second}
for path in one one/images/gallery one/v1/help one/img "one/Tag/How to (A)" one/feed one/feed/post/7 two two/only-second; do
    echo "$path" > "$directory/tree/$path/index.html"
done
for file in robots.txt sitemap.xml favicon.ico media/1.png style.css site.woff2 site.ttf feed/style.css; do
    echo "$file" > "$directory/tree/one/$file"
done
cp -R "$directory/tree/one" "$directory/tree/changed"
echo changed > "$directory/tree/changed/index.html"
mv "$directory/tree/changed/Tag" "$directory/tree/changed/New"
compose up -d --no-deps web postgres ipfs sites
compose exec -T sites nginx -t
endpoint=$(compose port sites 8080)
[[ $endpoint == 127.0.0.1:* ]]
sql() {
    compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres "$@"
}
publish() {
    compose exec -T ipfs ipfs add -Qr "/export/$1"
}
for attempt in {1..40}; do
    if compose exec -T postgres pg_isready -h 127.0.0.1 -U postgres >/dev/null && compose exec -T ipfs ipfs id >/dev/null; then
        break
    fi
    sleep 1
done
export DATABASE_HOST=127.0.0.1 DATABASE_NAME=postgres DATABASE_USER=postgres DATABASE_PASSWORD=disposable
export DATABASE_PORT=$(compose port postgres 5432 | cut -d: -f2)
export STORAGE_URL="http://$(compose port ipfs 5001)" IPFS_PROFILE=
one=$(publish one)
two=$(publish two)
node --import tsx check/siteGateway.ts "$one" "$two" "$directory/ready" &
gateway=$!
for attempt in {1..80}; do
    kill -0 "$gateway"
    if [[ -e "$directory/ready" ]]; then
        break
    fi
    sleep .25
done
test -e "$directory/ready"
operator() {
    node --import tsx bash/sites.ts "$@"
}
operator bind isolated.test 1
operator bind second.test 2
operator list
republish() {
    sql -v cid="$1" <<'SQL'
BEGIN;
UPDATE "staticSites" SET "storageId" = :'cid' WHERE id = 1;
UPDATE "staticIdBindings" SET "dynamicId" = :'cid' WHERE "staticId" = 'k51fixture1';
COMMIT;
SQL
}
if [[ -n ${SITES_EXPORT:-} ]]; then
    test -f "$SITES_EXPORT/index.html"
    mkdir "$directory/tree/private"
    cp -R "$SITES_EXPORT/." "$directory/tree/private/"
    republish "$(publish private)"
    curl --noproxy '*' -fsS -H 'Host: isolated.test' "http://$endpoint/" | cmp - "$SITES_EXPORT/index.html"
    echo "SITES_READY http://$endpoint/ Host: isolated.test (second.test also active). Press Enter to clean up."
    read -r || true
    exit 0
fi
for invalid in '*.test' 'a..test' 'x:80' 'x;return.test' 'isolated.test' 'third.test'; do
    if operator bind "$invalid" 2 >"$directory/out" 2>&1; then
        exit 1
    fi
done
if operator bind third.test 3 k51manual >"$directory/out" 2>&1; then
    exit 1
fi
request() {
    local expected=$1 uri=$2 status
    shift 2
    status=$(curl --noproxy '*' -sS --max-time 10 --path-as-is -D "$directory/headers" -o "$directory/body" \
        -w '%{http_code}' -H "Host: ${domain:-isolated.test}" "$@" "http://$endpoint$uri")
    if grep -qi '^X-Geesome-Site-Kind:' "$directory/headers"; then
        echo "Internal site kind leaked for $uri" >&2
        exit 1
    fi
    if [[ $status != "$expected" ]]; then
        echo "Expected $expected for $uri, got $status" >&2
        cat "$directory/headers" >&2
        exit 1
    fi
}
header() {
    tr -d '\r' < "$directory/headers" | grep -Fi -- "$1"
}
request 200 '/?query=dropped' -H 'Cookie: x' -H 'Authorization: secret' -H 'Proxy-Authorization: x' \
    -H 'X-Forwarded-Host: second.test' -H 'Forwarded: host=second.test' -H 'X-Forwarded-For: 127.0.0.1'
grep -qx one "$directory/body"
header 'Cache-Control: private, no-cache'
header 'X-Robots-Tag: noindex, nofollow'
hash=$(node -e 'const viewer=require("fs").readFileSync("app/modules/staticSiteGenerator/editorShell.ts","utf8").split("const viewer = `")[1].split("`;")[0];console.log(require("crypto").createHash("sha256").update(viewer).digest("base64"))')
header "script-src 'sha256-$hash'"
if header allow-same-origin; then
    exit 1
fi
etag=$(header 'ETag:' | cut -d' ' -f2)
condition="If-None-Match: $etag"
request 200 / -I
header 'Content-Length: 4'
request 304 / -I -H "$condition"
request 304 / -H "$condition"
if header Content-Security-Policy; then
    exit 1
fi
request 206 / -H 'Range: bytes=1-2'
header "sandbox; default-src 'none'"
grep -qx ne "$directory/body"
domain=second.test request 200 / -H "$condition"
grep -qx two "$directory/body"
domain=other.test request 421 /
test "$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' -H 'Host: isolated.test' \
    -H 'X-Forwarded-Host: second.test' "http://127.0.0.1:$PORT/_sites/other.test/")" = 421
domain=isolated.test:8080 request 200 /
request 421 / --request-target http://second.test/
request 405 / -X POST
for name in 'How%20to%20(A)' 'How%20to%20%28A%29'; do
    aliasPath="/Tag/$name"
    request 308 "$aliasPath?a=b%20c&x=1"
    header "Location: $aliasPath/?a=b%20c&x=1"
    request 308 "$aliasPath" -I
    request 200 "$aliasPath/"
    grep -Fxq 'one/Tag/How to (A)' "$directory/body"
    domain=second.test request 404 "$aliasPath"
done
for uri in /images/gallery /v1/help /img; do
    request 308 "$uri?alias=1"
    header "Location: $uri/?alias=1"
    request 200 "$uri/"
    grep -Fxq "one$uri" "$directory/body"
done
request 404 /only-second
domain=second.test request 308 /only-second
for uri in /feed /feed/post/7; do
    request 308 "$uri"
    request 200 "$uri/" -H 'X-Geesome-Site-Kind: page'
    header "script-src 'none'"
done
for uri in /robots.txt /sitemap.xml /favicon.ico /media/1.png /style.css /feed/style.css; do
    request 200 "$uri"
done
for uri in /missing-kind/ /wrong-type/ /unknown-kind/; do
    request 200 "$uri" -H 'X-Geesome-Site-Kind: page'
    header "sandbox; default-src 'none'"
done
request 404 /unexpected-redirect/
request 200 /style.css -H 'X-Geesome-Site-Kind: font'
if header Access-Control-Allow-Origin; then
    exit 1
fi
for uri in /site.ttf /site.woff2; do
    request 200 "$uri" -H 'Origin: null'
    header 'Access-Control-Allow-Origin: *'
    request 304 "$uri" -H "If-None-Match: $(header 'ETag:' | cut -d' ' -f2)"
    header 'Access-Control-Allow-Origin: *'
done
for uri in /draft /draft/ /api /v1/ /ipfs/abc /IpNs/abc /content-data/ /img/1.png /images/1.png \
    /media.json /routes.json /foo/../ /foo/../img /%69mg /img%2f /img%252f //img /img// /feed/0 /a%2fb /a//b /_sites/second.test/; do
    request 404 "$uri"
done
request 400 /%2e%2e/
request 404 /unknown
request 404 /unknown/
sleep 3
kill -0 "$gateway"
request 200 /
for uri in /api/ /ipfs/ /v1/ /routes.json /%2e%2e/ /a%2fb; do
    test "$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --path-as-is \
        "http://127.0.0.1:$PORT/_sites/isolated.test$uri")" = 404
done
republish "$(publish changed)"
request 200 / -H "$condition"
grep -qx changed "$directory/body"
request 404 "$aliasPath"
request 308 "/New/$name"
sql -c 'UPDATE groups SET "isPublic"=false WHERE id=11'
request 421 / -H 'If-None-Match: *'
request 421 "/New/$name"
sql -c 'UPDATE groups SET "isPublic"=true, "creatorId"=2 WHERE id=11; UPDATE accounts SET "userId"=2 WHERE "groupId"=11'
request 421 / -I -H 'If-None-Match: *'
sql -c 'UPDATE groups SET "creatorId"=1 WHERE id=11; UPDATE accounts SET "userId"=1 WHERE "groupId"=11; UPDATE "staticSites" SET "userId"=2 WHERE id=1'
request 421 /
sql -c 'UPDATE "staticSites" SET "userId"=1 WHERE id=1; UPDATE "staticIdBindings" SET "isActive"=false'
request 421 /
sql -c 'UPDATE "staticIdBindings" SET "isActive"=true'
request 200 /
sql <<'SQL'
UPDATE "staticSites" SET "staticId"='rotated' WHERE id=1;
UPDATE accounts SET "staticId"='rotated' WHERE "groupId"=11;
UPDATE "staticIdBindings" SET "staticId"='rotated' WHERE "staticId"='k51fixture1';
SQL
request 421 /
operator revoke isolated.test
operator bind isolated.test 1
request 200 /
operator revoke isolated.test
request 421 / -H 'If-None-Match: *'
domain=second.test request 200 /
operator bind isolated.test 1
request 200 /
compose stop -t 1 ipfs
request 503 / -H 'If-None-Match: *'
sql -c 'ALTER TABLE "siteDomains" RENAME TO unavailable'
request 503 /
echo "Dynamic sites checks passed"
