#!/bin/sh
# A web page's preview has a scroll bar that the mouse can take: the page
# in Tests/frame-bar/ puts a long page into a frame the way preview.js
# does (its `framedPage`, the sandbox with nothing allowed), in the
# system's WebKit (the app's engine) in a window that is on no screen,
# and `drag.swift` presses the mouse on the bar at the frame's right
# edge, drags it down and looks at the picture of the page for what the
# frame shows then. Once with the system's bars shown always and once
# with the ones shown only while scrolling, which a pointer at the edge
# does not bring out. Needs macOS with swiftc and python3; nothing of the
# app is built or started. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-framebar.XXXXXX)
PORT=$((8900 + $$ % 200))

cleanup() {
    if [ -n "${SERVER:-}" ]; then
        kill "$SERVER" 2>/dev/null || true
        wait "$SERVER" 2>/dev/null || true
    fi
    rm -rf "$WORK"
}
trap cleanup EXIT

swiftc -O Tests/frame-bar/drag.swift -o "$WORK/drag" 2>"$WORK/swiftc.log" || { cat "$WORK/swiftc.log" >&2; exit 1; }
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/Tests/frame-bar/index.html"; do
    n=$((n + 1))
    [ "$n" -lt 50 ] || { echo "the page's server did not come up" >&2; exit 1; }
    sleep 0.1
done
failed=0
# The system's setting, for this process alone (the argument domain).
for bars in Always WhenScrolling; do
    "$WORK/drag" "http://127.0.0.1:$PORT/Tests/frame-bar/index.html" -AppleShowScrollBars "$bars" || failed=1
done
exit "$failed"
