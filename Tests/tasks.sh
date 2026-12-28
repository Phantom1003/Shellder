#!/bin/sh
# A task without a page (ui/tasks.js): the names tasks get, in both
# languages, whether two copies say the same, and a layout changed by the
# phone. Needs node, nothing of the app. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
exec node --test Tests/tasks/test.mjs
