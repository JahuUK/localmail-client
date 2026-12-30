#!/usr/bin/env bash
# Starts an image with throwaway data and checks that it serves the app, that
# the admin can sign in, and that the account survives replacing the container.
# Usage: deploy/smoke-test.sh <image>
set -euo pipefail

image="$1"
name="localmail-smoke-$$"
volume="$name-data"
jar="$(mktemp)"
key="$(openssl rand -hex 32)"
password="$(openssl rand -hex 12)"

cleanup() {
  status=$?
  [ "$status" -eq 0 ] || docker logs "$name" 2>&1 | tail -50 || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  rm -f "$jar"
  exit "$status"
}
trap cleanup EXIT

start() {
  docker run -d --name "$name" -p 127.0.0.1::5000 -v "$volume:/app/data" \
    -e ENCRYPTION_KEY="$key" "$@" "$image" >/dev/null
  url="http://$(docker port "$name" 5000/tcp | head -1)"
  for _ in $(seq 30); do
    if curl -fsS --noproxy 127.0.0.1 "$url/api/auth/setup-needed" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo "The app did not answer within 30 seconds"
  return 1
}

sign_in() {
  curl -fsS --noproxy 127.0.0.1 -c "$jar" -H 'Content-Type: application/json' \
    -d "{\"username\":\"smoke\",\"password\":\"$password\"}" "$url/api/auth/login" >/dev/null
  curl -fsS --noproxy 127.0.0.1 -b "$jar" "$url/api/auth/me" | grep -q '"smoke"'
}

start -e ADMIN_USERNAME=smoke -e ADMIN_PASSWORD="$password"
curl -fsS --noproxy 127.0.0.1 "$url/" | grep -q '<div id="root">'
sign_in
echo "First start: page served, sign-in works"

docker rm -f "$name" >/dev/null
start
sign_in
echo "Replaced container: account still there, sign-in works"
