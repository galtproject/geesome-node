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
image=$(node --input-type=module - "$directory/tree/one/media" <<'JS'
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const bytes = await sharp({create:{width:8,height:8,channels:3,background:'blue'}}).png().toBuffer();
const hash = createHash('sha256').update(bytes).digest('hex');
writeFileSync(process.argv[2] + '/1.' + hash + '.png', bytes);
console.log(hash);
JS
)
media="/media/1.$image.png"
asset_hash() {
    node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$directory/tree/one/$1"
}
style="/style.$(asset_hash style.css).css"
font="/font.$(asset_hash site.woff2).woff2"
cp "$directory/tree/one/style.css" "$directory/tree/one$style"
cp "$directory/tree/one/site.woff2" "$directory/tree/one$font"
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
# Fresh sync and bind, then upgrade the same populated table from its previous schema.
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {Sequelize} from 'sequelize';
import config from './app/modules/database/config.ts';
import migration from './app/modules/staticSiteGenerator/migrations/20261228000000-independent-origin.cjs';
import ownerMigration from './app/modules/staticSiteGenerator/migrations/20261228010000-owner-site.cjs';
import originalRegistry from './app/modules/staticSiteGenerator/migrations/20270101000000-hosting-registry.cjs';
import hostingMigration from './app/modules/staticSiteGenerator/migrations/20270101010000-single-domain-registry.cjs';
import managedMigration from './app/modules/staticSiteGenerator/migrations/20261228020000-managed-origin.cjs';
const db = new Sequelize(config);
const schema = db.getQueryInterface();
const defaults = async () => assert.deepEqual((await db.query('SELECT "managedOrigin", "independentOrigin", "approvedOwnerCid" FROM "siteDomains"'))[0],
    [{managedOrigin:false,independentOrigin:false,approvedOwnerCid:null}, {managedOrigin:false,independentOrigin:false,approvedOwnerCid:null}]);
await defaults();
await managedMigration.down(schema);
await ownerMigration.down(schema);
await migration.down(schema);
await migration.up(schema);
await ownerMigration.up(schema);
await db.query(`UPDATE "siteDomains" SET "independentOrigin"=true, "approvedOwnerCid"='reviewed' WHERE "staticSiteId"=2`);
const pins = async () => (await db.query('SELECT * FROM "siteDomains" ORDER BY domain'))[0];
const previous = await pins();
await managedMigration.up(schema);
assert.deepEqual(await pins(), previous.map(row => ({...row, managedOrigin:false})));
await db.query('UPDATE "siteDomains" SET "managedOrigin"=true WHERE "staticSiteId"=1');
await managedMigration.down(schema);
assert.deepEqual(await pins(), previous);
await managedMigration.up(schema);
await db.query('UPDATE "siteDomains" SET "independentOrigin"=false, "approvedOwnerCid"=NULL');
await defaults();
await originalRegistry.up(schema);
await hostingMigration.up(schema);
await defaults();
await db.close();
JS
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
reject_operator() {
    if operator "$@" >"$directory/out" 2>&1; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}
reject_operator enable-origin isolated.test 2
reject_operator enable-origin unknown.test 1
reject_operator enable-origin isolated.test
request 200 /feed/
feedTag=$(header 'ETag:')
request 200 /style.css
assetTag=$(header 'ETag:')
reject_operator manage-origin isolated.test 2
reject_operator manage-origin isolated.test 1 --managed
reject_operator bind third.test 3 --independent
sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId"=9 WHERE "staticSiteId"=2'
for mode in manage-origin disable-origin enable-origin disable-origin; do
    sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId"=10 WHERE "staticSiteId"=1'
    operator "$mode" isolated.test 1
    reject_operator disable-origin isolated.test 2
    if [[ $mode == manage-origin ]]; then
        reject_operator enable-origin isolated.test 1
        request 200 /
        header 'sandbox allow-scripts allow-popups'
        header "ETag: $etag"
    fi
    request 200 "$style" -H 'X-Geesome-Site-Kind: editor-style'
    header 'Cache-Control: private, no-cache'
    request 200 "$media" -H 'X-Geesome-Site-Kind: independent-image'
    header 'Cache-Control: private, no-cache'
    sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId" = 9 WHERE "staticSiteId" = 1'
    for asset in "$style" "$font"; do
        for method in --get --head; do
            request 200 "$asset" "$method"
            if [[ $mode != disable-origin ]]; then
                header 'Cache-Control: private, max-age=3600'
                header 'Content-Digest: sha-256='
            else
                header 'Cache-Control: private, no-cache'
            fi
            if [[ $asset == "$font" ]]; then
                header 'Access-Control-Allow-Origin: *'
            fi
        done
        request 304 "$asset" -H "If-None-Match: $(header 'ETag:' | cut -d' ' -f2)"
        request 206 "$asset" -H 'Range: bytes=0-1'
        header 'Cache-Control: private, no-cache'
    done
    for method in --get --head; do
        request 200 "$media" "$method"
        if [[ $mode != disable-origin ]]; then
            header 'Cache-Control: private, max-age=3600'
            header "Content-Digest: sha-256=:$(node -e 'console.log(Buffer.from(process.argv[1],"hex").toString("base64"))' "$image"):"
        else
            header 'Cache-Control: private, no-cache'
        fi
    done
    request 304 "$media" -H "If-None-Match: $(header 'ETag:' | cut -d' ' -f2)"
    if [[ $mode != disable-origin ]]; then
        header 'Cache-Control: private, max-age=3600'
    else
        header 'Cache-Control: private, no-cache'
    fi
    request 206 "$media" -H 'Range: bytes=0-1'
    header 'Cache-Control: private, no-cache'
    if header "Content-Digest:"; then
        exit 1
    fi
    request 404 "/media/2.$image.png"
    header 'Cache-Control: private, no-cache'
    request 200 "/media/1.png?v=$image"
    header 'Cache-Control: private, no-cache'
    if [[ $mode == enable-origin ]]; then
        sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId" = 10 WHERE "staticSiteId" = 1'
    fi
    for method in --get --head; do
        request 200 / "$method" -H "$condition"
        if [[ $method == --get ]]; then
            next=$(header 'ETag:' | cut -d' ' -f2)
            test "$condition" != "If-None-Match: $next"
            grep -qx one "$directory/body"
        else
            header "ETag: $next"
        fi
        header "script-src 'sha256-$hash'"
        header 'Cache-Control: private, no-cache'
        if [[ $mode != disable-origin ]]; then
            header allow-same-origin
        else
            test "$next" = "$etag"
            if header allow-same-origin; then
                exit 1
            fi
        fi
        curl --noproxy '*' -fsS "$method" -D "$directory/headers" -o /dev/null "http://127.0.0.1:$PORT/_sites/isolated.test/"
        header 'Content-Security-Policy: sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox'
        if header allow-same-origin; then
            exit 1
        fi
        request 304 / "$method" -H "If-None-Match: $next"
        header "ETag: $next"
        if header Content-Security-Policy; then
            exit 1
        fi
    done
    condition="If-None-Match: $next"
    if [[ $mode == manage-origin ]]; then
        curl --noproxy '*' -fsS -D "$directory/headers" -o /dev/null "http://127.0.0.1:$PORT/ipfs/$one/"
        header 'Content-Security-Policy: sandbox allow-scripts'
        if header allow-same-origin; then
            exit 1
        fi
        for mismatch in '"userId"=2' '"directoryContentId"=NULL' '"directoryContentId"=10'; do
            sql -c "UPDATE \"staticSiteEditorDrafts\" SET $mismatch WHERE \"staticSiteId\"=1"
            request 200 / -H "$condition"
            header "ETag: $etag"
            request 200 "$media"
            header 'Cache-Control: private, no-cache'
            sql -c 'UPDATE "staticSiteEditorDrafts" SET "userId"=1, "directoryContentId"=9 WHERE "staticSiteId"=1'
        done
        sql <<'SQL'
UPDATE "staticSites" SET options=jsonb_set(options::jsonb,'{composition,latestPosts}','{"limit":3}')::text WHERE id=1;
SQL
        request 200 / -I -H "$condition"
        header "ETag: $etag"
        request 200 "$media"
        header 'Cache-Control: private, no-cache'
        sql <<'SQL'
UPDATE "staticSites" SET options=(options::jsonb #- '{composition,latestPosts}')::text WHERE id=1;
SQL
        request 304 / -H "$condition"
        republish "$(publish changed)"
        request 200 / -H "$condition"
        grep -qx changed "$directory/body"
        header allow-same-origin
        republish "$one"
    fi
    request 200 /feed/ -H 'X-Geesome-Site-Kind: independent-page'
    header "$feedTag"
    header "script-src 'none'"
    request 304 /feed/ -H "If-None-Match: ${feedTag#* }"
    if header Content-Security-Policy; then
        exit 1
    fi
    request 200 /style.css
    header "$assetTag"
    domain=second.test request 200 / -H 'X-Geesome-Site-Kind: independent-page'
    header "sandbox allow-scripts allow-popups"
    request 206 / -H 'Range: bytes=1-2'
    header "sandbox; default-src 'none'"
done
operator enable-origin isolated.test 1
request 206 / -H 'Range: bytes=1-2'
header "sandbox; default-src 'none'"
grep -qx ne "$directory/body"
domain=second.test request 200 / -H "$condition"
grep -qx two "$directory/body"
domain=other.test request 421 /
# A mixed registry must neither advertise nor serve an independent reservation.
GEESOME_HOSTING_REGISTRY=1 GEESOME_HOSTING_RESERVED_ZONES=admin.test \
    node --import tsx bash/hosting.ts request reserved.test 1 >/dev/null
operator list >"$directory/legacy-list"
if grep -q reserved.test "$directory/legacy-list" || operator revoke reserved.test >"$directory/out" 2>&1; then
    exit 1
fi
domain=reserved.test request 421 /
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
    request 200 "$uri" -H 'X-Geesome-Site-Kind: independent-page'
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
# The imported owner directory must not match an editor publication.
sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId"=10 WHERE "staticSiteId"=1'
# Reproduce the immutable directory + generated feed layout.
owner="$directory/tree/owner"
mkdir -p "$owner/assets" "$owner/about"
echo '<link rel="stylesheet" href="/assets/site.css"><script defer src="/assets/app.js"></script><p>Owner</p>' > "$owner/index.html"
echo 'document.title = "custom"' > "$owner/assets/app.js"
echo 'p { color: red }' > "$owner/assets/site.css"
echo '<p>About</p>' > "$owner/about/index.html"
publish_owner() {
    sql -v source="$(publish owner)" <<'SQL'
INSERT INTO contents (id,"userId","mimeType","storageId","createdAt","updatedAt")
VALUES (9,1,'directory',:'source',now(),now()) ON CONFLICT (id) DO UPDATE SET "storageId"=EXCLUDED."storageId";
SQL
    cp -R "$directory/tree/one/feed" "$owner/feed"
    custom=$(publish owner)
    rm -rf "$owner/feed"
    republish "$custom"
}
ln -s index.html "$owner/link.js"
publish_owner
reject_operator approve-owner isolated.test 1 "$custom"
rm "$owner/link.js"
echo private > "$owner/routes.json"
publish_owner
reject_operator approve-owner isolated.test 1 "$custom"
rm "$owner/routes.json"
publish_owner
sql -c 'UPDATE contents SET "userId"=2 WHERE id=9'
reject_operator approve-owner isolated.test 1 "$custom"
sql -c 'UPDATE contents SET "userId"=1 WHERE id=9'
reject_operator approve-owner isolated.test 1 "$one"
reject_operator approve-owner isolated.test 2 "$custom"
reject_operator approve-owner second.test 2 "$two"
request 404 /assets/app.js -H 'X-Geesome-Site-Kind: owner-page'
request 200 /
header "script-src 'sha256-$hash'"
prior=$(header 'ETag:' | cut -d' ' -f2)
for action in approve-owner withdraw-owner; do
    if [[ $action == approve-owner ]]; then
        operator "$action" isolated.test 1 "$custom"
        request 308 /about
        request 200 /about/
        header "Content-Security-Policy: worker-src 'none'; frame-ancestors 'none'"
        request 200 /assets/app.js
        header 'Content-Type: text/javascript'
        header 'Cache-Control: private, no-store'
        cmp "$directory/body" "$owner/assets/app.js"
        request 200 /assets/site.css -I
        header 'Content-Type: text/css'
        request 206 / -H 'Range: bytes=0-5'
        header "sandbox; default-src 'none'"
        request 200 /feed/post/7/ -H 'X-Geesome-Site-Kind: owner-page'
        header "script-src 'none'"
        request 404 /assets/%2e%2e/index.html
        curl --noproxy '*' -fsS -D "$directory/headers" -o /dev/null "http://127.0.0.1:$PORT/_sites/isolated.test/"
        header 'Content-Security-Policy: sandbox allow-scripts'
        curl --noproxy '*' -fsS -D "$directory/headers" -o /dev/null "http://127.0.0.1:$PORT/ipfs/$custom/"
        header 'Content-Security-Policy: sandbox allow-scripts'
    else
        operator "$action" isolated.test 1
        request 404 /assets/app.js
        request 404 /assets/site.css
    fi
    for method in --get --head; do
        request 200 / "$method" -H "If-None-Match: $prior"
        header 'Content-Type: text/html'
        if [[ $action == approve-owner ]]; then
            header "Content-Security-Policy: worker-src 'none'; frame-ancestors 'none'"
        else
            header "script-src 'sha256-$hash'"
        fi
        next=$(header 'ETag:' | cut -d' ' -f2)
        test "$next" != "$prior"
        request 304 / "$method" -H "If-None-Match: $next"
        if header Content-Security-Policy; then
            exit 1
        fi
    done
    prior=$next
done
if [[ -n ${SITES_BROWSER:-} ]]; then
    node --input-type=module - "${endpoint##*:}" "$custom" <<'JS'
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
const [port, cid] = process.argv.slice(2);
const browser = await chromium.launch({channel:process.env.SITES_BROWSER,
    args:['--no-proxy-server', '--host-resolver-rules=MAP isolated.test 127.0.0.1']});
try {
    const page = await browser.newPage();
    await page.goto('http://isolated.test:' + port + '/');
    assert.equal(await page.title(), '');
    for (const active of [true, false]) {
        const command = active ? 'approve-owner' : 'withdraw-owner';
        execFileSync(process.execPath, ['--import','tsx','bash/sites.ts',command,'isolated.test','1',...(active ? [cid] : [])]);
        await page.reload();
        assert.equal(await page.title(), active ? 'custom' : '');
        assert.equal(await page.locator('p').evaluate(p => getComputedStyle(p).color), active ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 0)');
    }
    console.log('Warm owner browser checks passed');
} finally {
    await browser.close();
}
JS
fi
operator approve-owner isolated.test 1 "$custom"
reject_operator manage-origin isolated.test 1
request 200 /assets/app.js
operator disable-origin isolated.test 1
operator manage-origin isolated.test 1
request 200 /
header 'sandbox allow-scripts allow-popups'
reject_operator approve-owner isolated.test 1 "$custom"
request 404 /assets/app.js
operator disable-origin isolated.test 1
reject_operator approve-owner isolated.test 1 "$custom"
operator enable-origin isolated.test 1
request 404 /assets/app.js
operator approve-owner isolated.test 1 "$custom"
republish "$(publish changed)"
request 200 / -H "$condition"
grep -qx changed "$directory/body"
header "script-src 'sha256-$hash'"
request 404 "$aliasPath"
request 308 "/New/$name"
sql -c 'UPDATE groups SET "isPublic"=false WHERE id=11'
request 421 / -H 'If-None-Match: *'
request 421 "/New/$name"
sql -c 'UPDATE groups SET "isPublic"=true, "creatorId"=2 WHERE id=11; UPDATE accounts SET "userId"=2 WHERE "groupId"=11'
request 421 / -I -H 'If-None-Match: *'
reject_operator enable-origin isolated.test 1
reject_operator manage-origin isolated.test 1
operator disable-origin isolated.test 1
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
reject_operator enable-origin isolated.test 1
operator revoke isolated.test
operator bind isolated.test 1 --managed
sql -c 'UPDATE "staticSiteEditorDrafts" SET "directoryContentId"=9 WHERE "staticSiteId"=1'
request 200 /
header allow-same-origin
operator revoke isolated.test
operator bind isolated.test 1
request 200 /
header 'sandbox allow-scripts allow-popups'
operator enable-origin isolated.test 1
request 200 /
header allow-same-origin
independent=$(header 'ETag:' | cut -d' ' -f2)
operator revoke isolated.test
request 421 / -H 'If-None-Match: *'
domain=second.test request 200 /
operator bind isolated.test 1
request 200 / -H "If-None-Match: $independent"
header 'sandbox allow-scripts allow-popups'
compose stop -t 1 ipfs
request 503 / -H 'If-None-Match: *'
sql -c 'ALTER TABLE "siteDomains" RENAME TO unavailable'
request 503 /
echo "Dynamic sites checks passed"
