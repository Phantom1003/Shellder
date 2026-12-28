#!/bin/bash
# Hosts reached through another machine, against the two containers of
# Tests/hops/containers.sh: `box`, whose port is published here, and one
# behind it, which only the box has keys for. Runs
# src-tauri/tests/hops.rs twice at the same time, with the ssh binary and
# with ssh in the process (as on a phone). Needs Docker. Half a minute.
set -e
cd "$(dirname "$0")/.."
work=$(mktemp -d /tmp/shjt-hops.XXXXXX)
net=shjt-hops-$$
port=$((22000 + $$ % 1000))
trap 'containers_down' EXIT

(cd src-tauri && cargo test --test hops --no-run --message-format=json 2>/dev/null) |
  python3 -c 'import json,sys
for l in sys.stdin:
    try: m = json.loads(l)
    except ValueError: continue
    if m.get("executable") and m["target"]["name"] == "hops": print(m["executable"])' > "$work/bin"
bin=$(cat "$work/bin")
[ -n "$bin" ] || { echo "the test does not build" >&2; exit 1; }

. Tests/hops/containers.sh

one() {
  mkdir -p "$work/$1"
  box_config "$work/$1/config"
  env SHELLDER_SSH_CONFIG="$work/$1/config" SHELLDER_STATE_DIR="$work/$1" SHELLDER_NO_KEYCHAIN=1 $2 \
    "$bin" --ignored --nocapture > "$work/$1.out" 2>&1
}
one binary "" & a=$!
one inside SHELLDER_EMBEDDED_SSH=1 & b=$!
ok=0
wait $a || ok=1
wait $b || ok=1
for n in binary inside; do echo "== $n"; tail -n 25 "$work/$n.out"; done
[ $ok = 0 ] && echo "passed (its files: $work)"
exit $ok
