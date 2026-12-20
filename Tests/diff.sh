#!/bin/sh
# A unified diff read into files and hunks (ui/diffparse.js), as the
# Console's diff tab draws it: line numbers on either side, a rename, a
# file added and one taken out, a binary one, a name git quotes, a
# commit's message before its files, no newline at the end. The diffs
# are written here (Tests/diff/test.mjs); drawing them is diffview.js's,
# which needs a web view and is not run. Needs node, nothing of the app.
# See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
exec node --test Tests/diff/test.mjs
