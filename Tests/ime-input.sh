#!/bin/sh
# Text an input method puts into a terminal at once (（）with Shift held,
# the keys overlapping) is sent once each: the page in Tests/ime-input/
# gives xterm.js, with ui/imeinput.js, the events in the order WebKit
# sends them, in the system's WebKit in a window on no screen
# (Tests/render-bench/webkit.swift). The events are made by the page: no
# input method runs. Needs macOS with swiftc and python3; nothing of the
# app is built or started. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-ime.XXXXXX)
PORT=$((9100 + $$ % 200))

cleanup() {
    if [ -n "${SERVER:-}" ]; then
        kill "$SERVER" 2>/dev/null || true
        wait "$SERVER" 2>/dev/null || true
    fi
    rm -r "$WORK"
}
trap cleanup EXIT

swiftc -O Tests/render-bench/webkit.swift -o "$WORK/webkit" 2>"$WORK/swiftc.log" || { cat "$WORK/swiftc.log" >&2; exit 1; }
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/Tests/ime-input/index.html"; do
    n=$((n + 1))
    [ "$n" -lt 50 ] || { echo "the page's server did not come up" >&2; exit 1; }
    sleep 0.1
done
"$WORK/webkit" "http://127.0.0.1:$PORT/Tests/ime-input/index.html" 60 | tee "$WORK/out"
grep -q '^ok' "$WORK/out" && ! grep -q '^FAIL' "$WORK/out"
