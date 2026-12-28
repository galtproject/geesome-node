#!/usr/bin/env bash
# Disposable TLS proxies and local upstream. Requires Docker, OpenSSL and HTTP/2 curl.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "$PWD/.nginx-test.XXXXXX")
container=
cleanup() {
    if [[ -n $container ]]; then
        docker rm -f "$container" >/dev/null
    fi
    rm -rf "$tmp"
}
trap cleanup EXIT
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj '/CN=example.test' \
    -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
cat > "$tmp/upstream.conf" <<'CONF'
server {
    listen 2052;
    listen 2082;
    add_header Cache-Control no-cache always;
    add_header X-Test-Host $host always;
    add_header X-Test-Path $request_uri always;
    root /fixtures;
    try_files /sample.css =404;
}
CONF
printf 'body{color:blue}%.0s' {1..1024} > "$tmp/sample.css"
chmod 755 "$tmp"
for template in bash/nginx.conf bash/cf-nginx.conf; do
    sed -E 's/%app_domain%/example.test/g; s|%app_dir%|/fixtures|g;
        s|/etc/letsencrypt/live/[^/]+/fullchain.pem|/fixtures/cert.pem|g;
        s|/etc/letsencrypt/live/[^/]+/privkey.pem|/fixtures/key.pem|g' "$template" > "$tmp/default.conf"
    container=$(docker run --pull=never -d -p 127.0.0.1::443 -p 127.0.0.1::2053 \
        -v "$tmp:/fixtures:ro" -v "$tmp:/etc/nginx/conf.d:ro" nginx:1.27-alpine)
    docker exec "$container" nginx -t
    check_route() {
        local port host=$1 path=$3 expected=$4
        port=$(docker port "$container" "$2/tcp" | cut -d: -f2)
        local url="https://$host:$port$path"
        local opts=(-ksS --http2 --noproxy '*' --resolve "$host:$port:127.0.0.1" -D "$tmp/headers" -o "$tmp/output")
        curl "${opts[@]}" --compressed -H 'Via: 1.1 edge' -H 'Accept-Encoding: gzip' "$url"
        grep -qi "^x-test-host: $host" "$tmp/headers"
        grep -qi '^HTTP/2 200' "$tmp/headers"
        grep -qi '^content-encoding: gzip' "$tmp/headers"
        grep -qi '^vary: Accept-Encoding' "$tmp/headers"
        grep -qi '^cache-control: no-cache' "$tmp/headers"
        grep -Fqi "x-test-path: $expected" "$tmp/headers"
        cmp "$tmp/sample.css" "$tmp/output"
        local tag
        tag=$(awk 'tolower($1)=="etag:" {print $2}' "$tmp/headers" | tr -d '\r')
        test -n "$tag"
        curl "${opts[@]}" -H "If-None-Match: $tag" "$url"
        grep -qi '^HTTP/2 304' "$tmp/headers"
        curl "${opts[@]}" -H 'Range: bytes=0-9' "$url"
        grep -qi '^HTTP/2 206' "$tmp/headers"
        test "$(wc -c < "$tmp/output")" -eq 10
    }
    check_route example.test 443 /api/ipns/example/style.css /ipns/example/style.css
    check_route example.test 443 '/api/ipfs/root/How%20to/style.css?v=2' '/ipfs/root/How%20to/style.css?v=2'
    check_route example.test 2053 /ipfs/root/style.css /ipfs/root/style.css
    check_route gateway.example.test 443 /style.css /style.css
    if [[ $template == bash/nginx.conf ]]; then
        check_route example.test 443 /ipfs/root/style.css /ipfs/root/style.css
    fi
    docker rm -f "$container" >/dev/null
    container=
done
