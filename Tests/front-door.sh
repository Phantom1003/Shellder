#!/bin/sh
# What the app opens with, in the app itself: started with no window
# state, no prefs and an ssh config of two hosts that are never
# connected, it has to come up with this machine's Console and no main
# window; the Console's Targets panel has to list the hosts, each with its
# lock and its +; and Host Settings in a host row's menu has to open
# the main window on that host's page, though the window is only built
# then (`host_to_show`). *Open here* in the Files window has to begin a
# task in the Console, and to open a Console for it where there is none
# (`open_dir`). And what its pages keep has to be its own, by
# the state directory (`config::page_store`): no tab of another copy's
# layout comes back, in the page or in the log.
#
# It builds the debug binary (which honours SHELLDER_PROBE), starts it
# isolated (its own state directory and ssh config, the keychain off)
# and serves it Tests/front-door/probe.js, which says what each page
# finds. The windows open on a display that is no screen
# (Tests/gui-bench/display.swift), placed there through the state
# directory's window-state.json, and the application that had the
# keyboard is put in front again; FRONT_DOOR_SCREEN=1 opens them on the
# real screen. Its work directory, /tmp/shjt-door.*, is left where it
# is. macOS, with swiftc, cargo and python3. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-door.XXXXXX)
PORT=$((9100 + $$ % 200))

cleanup() {
    for pid in ${APP:-} ${SERVER:-} ${DISPLAY_PID:-}; do
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    done
}
trap cleanup EXIT

(cd src-tauri && cargo build)
mkdir -p "$WORK/state" "$WORK/dirs/one" "$WORK/dirs/two" "$WORK/dirs/three"
echo note >"$WORK/dirs/note.txt"
echo other >"$WORK/dirs/other.txt"
# A plain shell: a kept one would be left on the user's own tmux server.
echo '{"terminal": {"keepShells": false}}' >"$WORK/state/prefs.json"
# Its shells start without the user's own startup files, which may stop
# to ask something (oh-my-zsh, whether to update) before the prompt.
mkdir "$WORK/zsh"
: >"$WORK/zsh/.zshrc"
# Never connected: nothing switches them on, and `ssh -G` reads no network.
printf 'Host fd-web\n  HostName 127.0.0.1\n  Port 1\n\nHost fd-db\n  HostName 127.0.0.1\n  Port 1\n' >"$WORK/config"

if [ -z "${FRONT_DOOR_SCREEN:-}" ]; then
    swiftc -O Tests/gui-bench/display.swift -o "$WORK/display" 2>/dev/null || {
        echo "no display of its own (display.swift did not compile); FRONT_DOOR_SCREEN=1 runs it on the screen" >&2
        exit 1
    }
    mkfifo "$WORK/hold"
    "$WORK/display" 1600 1000 <"$WORK/hold" >"$WORK/frame" 2>"$WORK/display.err" &
    DISPLAY_PID=$!
    exec 9>"$WORK/hold"
    n=0
    while [ ! -s "$WORK/frame" ] && kill -0 "$DISPLAY_PID" 2>/dev/null && [ "$n" -lt 80 ]; do
        n=$((n + 1))
        sleep 0.1
    done
    [ -s "$WORK/frame" ] || {
        echo "no display of its own ($(cat "$WORK/display.err")); FRONT_DOOR_SCREEN=1 runs it on the screen" >&2
        exit 1
    }
    read -r X Y W H <"$WORK/frame"
    place() { echo "\"$1\": {\"width\": $(($4 * 2)), \"height\": $(($5 * 2)), \"x\": $((($X + $2) * 2)), \"y\": $((($Y + $3) * 2)), \"prev_x\": 0, \"prev_y\": 0, \"maximized\": false, \"visible\": true, \"decorated\": true, \"fullscreen\": false}"; }
    echo "{$(place main 40 60 760 620), $(place console-this_machine 420 60 1080 800), $(place files-this_machine 60 80 1000 700)}" >"$WORK/state/window-state.json"
    echo "on a display of its own, ${W}x${H} at $X,$Y"
fi
FRONT=$(lsappinfo info -only bundleid "$(lsappinfo front 2>/dev/null)" 2>/dev/null | sed -n 's/.*="\(.*\)"/\1/p')
python3 Tests/front-door/serve.py "$PORT" 90 "$(cd "$WORK/dirs" && pwd -P)" &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/say?l="; do
    n=$((n + 1))
    [ "$n" -lt 100 ] || { echo "the probe's server did not come up" >&2; exit 1; }
    sleep 0.1
done
ZDOTDIR="$WORK/zsh" SHELLDER_STATE_DIR="$WORK/state" SHELLDER_SSH_CONFIG="$WORK/config" SHELLDER_NO_KEYCHAIN=1 \
    SHELLDER_UPDATE_API="http://127.0.0.1:$PORT/none" SHELLDER_PROBE="http://127.0.0.1:$PORT" \
    "${CARGO_TARGET_DIR:-src-tauri/target}/debug/shellder" >"$WORK/app.out" 2>&1 &
APP=$!
if [ -n "${DISPLAY_PID:-}" ] && [ -n "$FRONT" ]; then
    (sleep 2; open -b "$FRONT" 2>/dev/null || true) &
fi
status=0
wait "$SERVER" || status=$?
SERVER=
if grep -E '\] [^:]+: terminal opened' "$WORK/state/shellder.log" | grep -v '\] this machine: ' >&2; then
    echo "the Console opened terminals on hosts of another copy's layout" >&2
    status=1
fi
[ "$status" -eq 0 ] || { echo "the app's log:" >&2; tail -20 "$WORK/state/shellder.log" >&2 || true; }
exit "$status"
