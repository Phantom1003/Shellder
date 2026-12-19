#!/bin/sh
# What a tab is doing, as the Console's Activity list says it
# (ui/activity.js): waiting for the user, at work, ended unseen, worked
# out of what the page knows of the tab; the order of the list; and a
# program's own word on its state, OSC 7501, read and kept. The facts are
# made here (Tests/activity/test.mjs); gathering them from a terminal
# and drawing the list is console.js's, which needs a web view and is not
# run. Needs node, nothing of the app. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
exec node --test Tests/activity/test.mjs
