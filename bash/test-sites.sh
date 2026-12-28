#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
directory=$(mktemp -d /tmp/gee-sites.XXXXXX)
export SITES_CONFIG_DIR="$directory/conf" SITES_PORT=0 COMPOSE_PROFILES=
project="sites-$$-${RANDOM}"
export COMPOSE_PROJECT_NAME="$project"
compose() {
    docker compose -p "$project" -f docker-compose.yml -f "$directory/fixture.yml" --profile sites "$@"
}
cleanup() {
    compose down -v -t 1 >/dev/null
    rm -rf "$directory"
}
test "$(docker compose -p "$project" -f docker-compose.yml config --services | sort | xargs)" = "client ipfs postgres temp-cleaner web"
cat > "$directory/fixture.yml" <<YAML
services:
  web: !override
    image: node:24-trixie-slim
    command: node check/isolatedSite.mjs fixture --sites
    working_dir: /test
    environment:
      DATABASE_HOST: postgres
      DATABASE_NAME: postgres
      DATABASE_USER: postgres
      DATABASE_PASSWORD: disposable
    stop_grace_period: 1s
    volumes:
      - "$PWD/app/modules:/test/modules:ro"
      - "$PWD/bash:/test/bash:ro"
      - "$PWD/check:/test/check:ro"
      - "$(cd node_modules && pwd -P):/test/node_modules:ro"
  postgres: !override
    image: postgres:14-alpine
    environment:
      POSTGRES_PASSWORD: disposable
  ipfs: !override
    image: ipfs/kubo:v0.42.0
    environment:
      IPFS_TELEMETRY: "off"
    command: ["daemon", "--offline"]
    volumes:
      - "$directory/tree:/export:ro"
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
mkdir -p "$directory/tree/one/"{Tag/How\ to,Test-\(A\).2,locked,media,feed} "$directory/tree/two/only-second"
for path in "$directory/tree/"{one,one/Tag/*,one/Test*,one/locked,one/media,one/feed,two,two/only-second}; do
    echo page > "$path/index.html"
done
compose up -d --no-deps web postgres ipfs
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
one=$(publish one)
two=$(publish two)
compose exec -T web node --input-type=module - "$one" "$two" <<'JS'
import {Sequelize} from 'sequelize';
import groups from './modules/group/models/group.ts';
import sites from './modules/staticSiteGenerator/models.ts';
import accounts from './modules/accountStorage/models.ts';
import bindings from './modules/staticId/models.ts';

const db = new Sequelize('postgres', 'postgres', 'disposable', {host:'postgres', dialect:'postgres', logging:false});
const User = await db.define('user', {}).sync();
const Content = await db.define('content', {}).sync();
const Group = await groups(db, {User, Content});
const {StaticSite, EditorDraft} = await sites(db);
const {Account} = await accounts(db);
const {StaticIdBinding} = await bindings(db);
for (const [id, staticId, storageId] of [[1,'k51fixture',process.argv[2]], [2,'k51second',process.argv[3]]]) {
    const groupId = id * 11;
    await User.create({id});
    await Group.create({id:groupId, creatorId:id, isPublic:true});
    await Account.create({staticId, userId:id, groupId, isRemote:false});
    await StaticSite.create({id, staticId, storageId, userId:id, entityType:'group', entityId:String(groupId),
        options:JSON.stringify({composition:{feedPath:'feed',directoryContentId:9},seo:{domain:'other.test'}})});
    await StaticIdBinding.create({staticId, dynamicId:storageId, isActive:true});
    await EditorDraft.create({staticSiteId:id, userId:id, revision:1, document:{routes:{'/draft':'index.html'}}});
}
await db.close();
JS
cat > "$directory/sites.json" <<'JSON'
[
  {"domain":"isolated.test","staticSiteId":1},
  {"domain":"second.test","staticSiteId":2}
]
JSON
for invalid in isolated.test '*.test' 'a..test' 'x:80' 'x;return.test'; do
    sed "s/second.test/$invalid/" "$directory/sites.json" > "$directory/bad.json"
    if node bash/sites.mjs "$directory/bad.json" 2>"$directory/errors"; then
        exit 1
    fi
    grep -Eq 'Invalid or duplicate domain|Expected unique' "$directory/errors"
done
for invalid in '1' '0' '2,"media":"media.json"' '2,"key":"k51fixture"' '2,"routes":"routes.json"'; do
    sed "s/:2}/:$invalid}/" "$directory/sites.json" > "$directory/bad.json"
    if node bash/sites.mjs "$directory/bad.json" 2>"$directory/errors"; then
        exit 1
    fi
    grep -Eq 'Invalid or duplicate domain|Expected unique' "$directory/errors"
done
refresh() {
    bash bash/refresh-sites.sh "$directory/sites.json" "$@"
}
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {renderSites} from './bash/sites.mjs';
const first = {domain:'one.test', key:'k51fixture', routes:{'/':true}};
for (const key of ['k51fixture','x;return','x/y','$host']) {
    assert.throws(() => renderSites([first, {...first,domain:'two.test',key}]), /Invalid or duplicate site/);
}
JS
refresh --enroll
if grep -E 'allow-same-origin|SITE_HOST|SITE_KEY|# (MIGRATION_|REDIRECTS)' "$SITES_CONFIG_DIR/sites.conf"; then
    exit 1
fi
compose exec -T sites nginx -t
compose exec -T sites nginx -s reload
probe() {
    curl -fsS --noproxy '*' --retry 20 --retry-delay 1 --retry-all-errors -H 'Host: second.test' "http://$endpoint/identity/" | grep -Fx /ipns/k51second/
}
probe
node check/isolatedSite.mjs "${endpoint##*:}" "$directory/routes.json" --sites
compose up -d --no-deps --force-recreate web
probe
compose exec -T sites nginx -t
compose exec -T sites nginx -s reload
probe

expect_status() {
    local status
    for attempt in {1..30}; do
        status=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -H "Host: ${3:-isolated.test}" "http://$endpoint$1")
        if [[ $status == "$2" ]]; then
            return
        fi
        sleep 0.2
    done
    echo "$1 expected $2, got $status" >&2
    exit 1
}
expect_status /draft 404
expect_status / 421 other.test
live="$SITES_CONFIG_DIR/sites.conf"
cp "$live" "$directory/initial"
reject_refresh() {
    if refresh > "$directory/error" 2>&1; then
        echo 'Unexpected successful refresh' >&2
        exit 1
    fi
    cmp "$live" "$directory/initial"
    probe
}
sql -c 'ALTER TABLE "staticSites" RENAME TO unavailable'
reject_refresh
sql -c 'ALTER TABLE unavailable RENAME TO "staticSites"'
compose stop -t 1 ipfs
refresh # unchanged CID needs no Kubo
mkdir -p "$directory/tree/one/"{updated,alias}
cp "$directory/tree/one/index.html" "$directory/tree/one/updated/"
cp "$directory/tree/one/index.html" "$directory/tree/one/alias/"
rm "$directory/tree/one/locked/index.html"
update_publication() {
    sql <<SQL
BEGIN;
UPDATE "staticSites" SET "storageId"='$1' WHERE id=1;
UPDATE "staticIdBindings" SET "dynamicId"='$1' WHERE "staticId"='k51fixture';
COMMIT;
SQL
}
update_publication missing
reject_refresh
compose start ipfs
for attempt in {1..30}; do
    if compose exec -T ipfs ipfs id >/dev/null; then
        break
    fi
    sleep 1
done
update_publication "$(publish one)"
echo 'invalid_nginx_directive;' > "$SITES_CONFIG_DIR/bad.conf"
reject_refresh
grep -q invalid_nginx_directive "$directory/error"
rm "$SITES_CONFIG_DIR/bad.conf"
refresh
expect_status /updated 308
expect_status /alias 308
expect_status /locked 404
probe
cp "$live" "$directory/before-content"
echo changed > "$directory/tree/one/index.html"
update_publication "$(publish one)"
refresh > "$directory/content-log" 2>&1
test ! -s "$directory/content-log"
! cmp -s "$directory/before-content" "$live" || exit 1
touch "$SITES_CONFIG_DIR/.reload"
refresh
test ! -e "$SITES_CONFIG_DIR/.reload"
sql -c 'UPDATE "staticIdBindings" SET "isActive"=false WHERE id=2'
refresh
expect_status / 421 second.test
expect_status /alias 308
sql -c 'UPDATE "staticSites" SET "userId"=2 WHERE id=1'
refresh
expect_status / 421
sql -c 'UPDATE "staticSites" SET "userId"=1 WHERE id=1'
refresh
expect_status / 421
refresh --enroll
expect_status /alias 308
echo '[]' > "$directory/sites.json"
refresh
expect_status / 421
