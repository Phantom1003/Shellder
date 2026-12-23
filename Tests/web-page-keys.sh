#!/bin/sh
# The keyboard after a click in a web page's preview (`webPage` in
# ui/preview.js), whose frame runs no script and tells the window's page
# of no key: ⌘F, the scrolling keys, a copy and ⌘A have to work, and a
# field of the page has to be typed in, in the system's WebKit in a
# window that is on no screen. Needs macOS with swiftc and python3;
# nothing of the app is built or started. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-webkeys.XXXXXX)
PORT=$((9100 + $$ % 200))

cleanup() {
    if [ -n "${SERVER:-}" ]; then
        kill "$SERVER" 2>/dev/null || true
        wait "$SERVER" 2>/dev/null || true
    fi
    rm -rf "$WORK"
}
trap cleanup EXIT

swiftc -O Tests/web-page-keys/keys.swift -o "$WORK/keys" 2>"$WORK/swiftc.log" || { cat "$WORK/swiftc.log" >&2; exit 1; }
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/Tests/web-page-keys/index.html"; do
    n=$((n + 1))
    [ "$n" -lt 50 ] || { echo "the page's server did not come up" >&2; exit 1; }
    sleep 0.1
done
"$WORK/keys" "http://127.0.0.1:$PORT/Tests/web-page-keys/index.html"
