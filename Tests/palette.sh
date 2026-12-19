#!/bin/sh
# The command palette's list (ui/palette.js): which of the things a
# Console can do match what was typed, and in which order: a word at a
# word's start before one inside it, that before letters in their
# order, every word typed to be found, the title before the further
# words, what was used last first. The lists are made here
# (Tests/palette/test.mjs); gathering the items and drawing the palette
# is console.js's, which needs a web view and is not run. Needs node,
# nothing of the app. See AGENTS.md.
set -eu
cd "$(dirname "$0")/.."
exec node --test Tests/palette/test.mjs
