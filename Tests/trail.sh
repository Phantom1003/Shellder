#!/bin/sh
# The places gone back and forward among (ui/trail.js): a Console's tabs
# and a preview's links. The places are made here (Tests/trail/test.mjs);
# what they stand for is console.js's and preview.js's. Needs node,
# nothing of the app. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
exec node --test Tests/trail/test.mjs
