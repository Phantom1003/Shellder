#!/bin/sh
# The scroll bars can be taken with the mouse: the page in
# Tests/scroll-bars/ has an area that begins under the strip that moves
# the window, one that scrolls sideways (both with the thumbs shellder.js
# draws) and a long web page as preview.js shows one (its `webPage`: a
# frame that runs no script, the page's thumb over its edge), in the
# system's WebKit (the app's engine) in a window that is on no screen,
# and `drag.swift` presses the mouse on each bar, drags it to its end and
# looks at the picture of the page for what the area shows then; the page
# checks itself where the thumbs are and when. Once with the system's
# bars shown always and once with the ones shown only while scrolling.
# Needs macOS with swiftc and python3; nothing of the app is built or
# started. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-scrollbars.XXXXXX)
PORT=$((8900 + $$ % 200))

cleanup() {
    if [ -n "${SERVER:-}" ]; then
        kill "$SERVER" 2>/dev/null || true
        wait "$SERVER" 2>/dev/null || true
    fi
    rm -rf "$WORK"
}
trap cleanup EXIT

swiftc -O Tests/scroll-bars/drag.swift -o "$WORK/drag" 2>"$WORK/swiftc.log" || { cat "$WORK/swiftc.log" >&2; exit 1; }
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/Tests/scroll-bars/index.html"; do
    n=$((n + 1))
    [ "$n" -lt 50 ] || { echo "the page's server did not come up" >&2; exit 1; }
    sleep 0.1
done
failed=0
# The system's setting, for this process alone (the argument domain).
for bars in Always WhenScrolling; do
    "$WORK/drag" "http://127.0.0.1:$PORT/Tests/scroll-bars/index.html" -AppleShowScrollBars "$bars" || failed=1
done
exit "$failed"
