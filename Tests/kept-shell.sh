#!/bin/sh
# A kept shell in the app itself (core/term/kept.rs, and the Console's
# side of it): with *Keep shells in tmux* on, a new shell tab on this
# machine is a tmux session's client in control mode; what the shell
# writes comes, a question to the terminal is answered once, *Detach*
# lists the shell in the Activity panel, its row brings it back whole,
# and the tab closed ends it.
#
# It builds the debug binary (which honours SHELLDER_PROBE), starts it
# isolated (its own state directory and ssh config, the keychain off,
# and a tmux server of its own, SHELLDER_TMUX_SOCKET, killed at the
# end) and serves it Tests/kept-shell/probe.js, which says what the
# page finds. The window opens on a display that is no screen
# (Tests/gui-bench/display.swift), placed there through the state
# directory's window-state.json, and the application that had the
# keyboard is put in front again; KEPT_SHELL_SCREEN=1 opens it on the
# real screen. Its work directory, /tmp/shjt-kept.*, is left where it
# is. macOS, with swiftc, cargo, python3 and a tmux of 3.2 or later.
# See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
command -v tmux >/dev/null || { echo "skipped: no tmux here"; exit 0; }
WORK=$(mktemp -d /tmp/shjt-kept.XXXXXX)
PORT=$((9300 + $$ % 200))
SOCK="shellder-test-gui-$$"

cleanup() {
    for pid in ${APP:-} ${SERVER:-} ${DISPLAY_PID:-}; do
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    done
    path=$(tmux -L "$SOCK" -f /dev/null display-message -p '#{socket_path}' 2>/dev/null || true)
    tmux -L "$SOCK" -f /dev/null kill-server 2>/dev/null || true
    case "$path" in */"$SOCK") rm -f "$path" ;; esac
    # A server that ended by itself (its last session did) said no path.
    rm -f "${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)/$SOCK"
}
trap cleanup EXIT

(cd src-tauri && cargo build)
mkdir "$WORK/state" "$WORK/zdot"
# The shells start with no startup files of the user's.
echo "PS1='%% '" >"$WORK/zdot/.zshrc"
sessions() { tmux -L "$SOCK" -f /dev/null list-sessions -F '#{session_name}' 2>/dev/null | sort | tr '\n' ' '; }
# A shell of another Shellder's, at work, its client gone.
ZDOTDIR="$WORK/zdot" tmux -L "$SOCK" -f /dev/null new-session -d -s elsewhere \
    "printf '\\033]7;file://h/tmp#shellder=run\\007'; sleep 987" \; set @shellder-seen 1 \; \
    set @shellder-cmd "$(($(date +%s) - 60)) sleep 987"
: >"$WORK/config"

if [ -z "${KEPT_SHELL_SCREEN:-}" ]; then
    swiftc -O Tests/gui-bench/display.swift -o "$WORK/display" 2>/dev/null || {
        echo "no display of its own (display.swift did not compile); KEPT_SHELL_SCREEN=1 runs it on the screen" >&2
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
        echo "no display of its own ($(cat "$WORK/display.err")); KEPT_SHELL_SCREEN=1 runs it on the screen" >&2
        exit 1
    }
    read -r X Y W H <"$WORK/frame"
    echo "{\"console-this_machine\": {\"width\": 2160, \"height\": 1600, \"x\": $((($X + 200) * 2)), \"y\": $((($Y + 60) * 2)), \"prev_x\": 0, \"prev_y\": 0, \"maximized\": false, \"visible\": true, \"decorated\": true, \"fullscreen\": false}}" >"$WORK/state/window-state.json"
    echo "on a display of its own, ${W}x${H} at $X,$Y"
fi
FRONT=$(lsappinfo info -only bundleid "$(lsappinfo front 2>/dev/null)" 2>/dev/null | sed -n 's/.*="\(.*\)"/\1/p')
python3 Tests/kept-shell/serve.py "$PORT" 120 >"$WORK/said" &
SERVER=$!
n=0
until curl -s -o /dev/null "http://127.0.0.1:$PORT/say?l="; do
    n=$((n + 1))
    [ "$n" -lt 100 ] || { echo "the probe's server did not come up" >&2; exit 1; }
    sleep 0.1
done
SHELLDER_STATE_DIR="$WORK/state" SHELLDER_SSH_CONFIG="$WORK/config" SHELLDER_NO_KEYCHAIN=1 \
    SHELLDER_TMUX_SOCKET="$SOCK" ZDOTDIR="$WORK/zdot" SHELL=/bin/zsh \
    SHELLDER_UPDATE_API="http://127.0.0.1:$PORT/none" SHELLDER_PROBE="http://127.0.0.1:$PORT" \
    "${CARGO_TARGET_DIR:-src-tauri/target}/debug/shellder" >"$WORK/app.out" 2>&1 &
APP=$!
if [ -n "${DISPLAY_PID:-}" ] && [ -n "$FRONT" ]; then
    (sleep 2; open -b "$FRONT" 2>/dev/null || true) &
fi
status=0
wait "$SERVER" || status=$?
SERVER=
cat "$WORK/said"
if [ "$status" -eq 0 ]; then
    # Quit as the Dock's Quit does: the shells at rest end, the one at
    # work stays and so does the one whose long command nobody answered.
    before=$(sessions)
    kill "$APP"
    wait "$APP" 2>/dev/null || true
    APP=
    left=$(sessions)
    long=$(sed -n 's/.*"long":"\([^"]*\)".*/\1/p' "$WORK/said")
    want=$(printf 'elsewhere\n%s\n' "$long" | sort | tr '\n' ' ')
    if [ -z "$long" ] || [ "$left" != "$want" ]; then
        echo "after the quit there is: $left(before it: $before), not $want" >&2
        status=1
    else
        echo "the quit ended the shells at rest and left the two others"
    fi
fi
[ "$status" -eq 0 ] || { echo "the app's log:" >&2; tail -30 "$WORK/state/shellder.log" >&2 || true; }
exit "$status"
