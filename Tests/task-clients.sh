#!/bin/bash
# One task on two clients, in the app itself: a Console and the phone's
# page (SHELLDER_PHONE, with ssh in the process), two copies of the app
# whose ssh configs name one host, the box of Tests/hops/containers.sh. A
# task the Console begins there is kept there, opens on the phone with
# its shells, one of them on a host behind the box, and goes back and
# forth (Tests/task-clients/probe.js says what is looked at).
#
# It builds the debug binary (which honours SHELLDER_PROBE) and starts
# both copies isolated (a state directory and ssh config each, the
# keychain off, a tmux server of their own in the containers). The
# windows open on a display that is no screen (Tests/gui-bench/display.swift),
# and the application that had the keyboard is put in front again;
# TASK_CLIENTS_SCREEN=1 opens them on the real screen. Its work directory,
# /tmp/shjt-clients.*, is left where it is. macOS, with Docker, swiftc,
# cargo and python3. A minute. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
WORK=$(mktemp -d /tmp/shjt-clients.XXXXXX)
PORT=$((9500 + $$ % 200))
work=$WORK/shared net=shjt-clients-$$ port=$((23000 + $$ % 1000))
mkdir "$work" "$WORK/desk" "$WORK/phone"

cleanup() {
    for pid in ${APP:-} ${PHONE:-} ${SERVER:-} ${DISPLAY_PID:-}; do
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    done
    containers_down
}
trap cleanup EXIT

(cd src-tauri && cargo build)
. Tests/hops/containers.sh
for c in box in; do docker exec -u t "$net-$c" mkdir -p /home/t/work; done
box_config "$WORK/desk/config"
box_config "$WORK/phone/config"
# TASK_CLIENTS_MASTER=1: the Console's box has a ControlPath, and so a master.
[ -z "${TASK_CLIENTS_MASTER:-}" ] || printf '  ControlMaster auto\n  ControlPath %s\n' "$WORK/desk/cm-%C" >>"$WORK/desk/config"

if [ -z "${TASK_CLIENTS_SCREEN:-}" ]; then
    swiftc -O Tests/gui-bench/display.swift -o "$WORK/display" 2>/dev/null || {
        echo "no display of its own (display.swift did not compile); TASK_CLIENTS_SCREEN=1 runs it on the screen" >&2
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
        echo "no display of its own ($(cat "$WORK/display.err")); TASK_CLIENTS_SCREEN=1 runs it on the screen" >&2
        exit 1
    }
    read -r X Y W H <"$WORK/frame"
    echo "{\"phone\": {\"width\": 780, \"height\": 1600, \"x\": $((($X + 20) * 2)), \"y\": $((($Y + 60) * 2)), \"prev_x\": 0, \"prev_y\": 0, \"maximized\": false, \"visible\": true, \"decorated\": true, \"fullscreen\": false}}" >"$WORK/phone/window-state.json"
    echo "{\"console-this_machine\": {\"width\": 2160, \"height\": 1600, \"x\": $((($X + 200) * 2)), \"y\": $((($Y + 60) * 2)), \"prev_x\": 0, \"prev_y\": 0, \"maximized\": false, \"visible\": true, \"decorated\": true, \"fullscreen\": false}}" >"$WORK/desk/window-state.json"
    echo "on a display of its own, ${W}x${H} at $X,$Y"
fi
FRONT=$(lsappinfo info -only bundleid "$(lsappinfo front 2>/dev/null)" 2>/dev/null | sed -n 's/.*="\(.*\)"/\1/p')
python3 Tests/task-clients/serve.py "$PORT" 100 &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/say?l="; do
    n=$((n + 1))
    [ "$n" -lt 100 ] || { echo "the probe's server did not come up" >&2; exit 1; }
    sleep 0.1
done
start() {
    SHELLDER_STATE_DIR="$WORK/$1" SHELLDER_SSH_CONFIG="$WORK/$1/config" SHELLDER_NO_KEYCHAIN=1 \
        SHELLDER_TMUX_SOCKET=shellder-test SHELLDER_UPDATE_API="http://127.0.0.1:$PORT/none" SHELLDER_PROBE="http://127.0.0.1:$PORT" \
        exec "${CARGO_TARGET_DIR:-src-tauri/target}/debug/shellder" >"$WORK/$1/app.out" 2>&1
}
start desk &
APP=$!
(export SHELLDER_PHONE=1 SHELLDER_EMBEDDED_SSH=1; start phone) &
PHONE=$!
if [ -n "${DISPLAY_PID:-}" ] && [ -n "$FRONT" ]; then
    (sleep 2; open -b "$FRONT" 2>/dev/null || true) &
fi
status=0
wait "$SERVER" || status=$?
SERVER=
[ "$status" -eq 0 ] || for n in desk phone; do echo "the log of $n:" >&2; tail -25 "$WORK/$n/shellder.log" >&2 || true; done
exit "$status"
