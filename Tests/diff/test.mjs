// ui/diffparse.js on diffs written here: see Tests/diff.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff, unquote } from '../../ui/diffparse.js';

const modified = `diff --git a/src/main.rs b/src/main.rs
index 1111111..2222222 100644
--- a/src/main.rs
+++ b/src/main.rs
@@ -40,4 +40,5 @@ fn main() {
     let cfg = Config::load()?;
-    let pool = connect(&cfg.url);
+    let pool = connect(&cfg.url)
+        .with_retry(3)?;
     serve(pool).await

@@ -90 +91 @@ impl Pool {
-old
+new
\\ No newline at end of file
`;

test('a file changed: its hunks, the line numbers on either side, the counts', () => {
  const { head, files } = parseDiff(modified);
  assert.deepEqual(head, []);
  assert.equal(files.length, 1);
  const f = files[0];
  assert.equal(f.path, 'src/main.rs');
  assert.equal(f.oldPath, 'src/main.rs');
  assert.equal(f.status, 'modified');
  assert.equal(f.added, 3);
  assert.equal(f.deleted, 2);
  assert.equal(f.hunks.length, 2);
  const h = f.hunks[0];
  assert.equal(h.at, 'fn main() {');
  assert.deepEqual(h.lines.map(l => [l.kind, l.old, l.new]), [[' ', 40, 40], ['-', 41, null], ['+', null, 41], ['+', null, 42], [' ', 42, 43], [' ', 43, 44]]);
  // An empty line of context is a line, not the hunk's end.
  assert.equal(h.lines[5].text, '');
  assert.deepEqual(f.hunks[1].lines.map(l => [l.kind, l.old, l.new]), [['-', 90, null], ['+', null, 91], ['\\', null, null]]);
});

test('added, deleted, renamed, binary, mode', () => {
  const text = `diff --git a/notes.md b/notes.md
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/notes.md
@@ -0,0 +1,2 @@
+one
+two
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 4444444..0000000
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/old name.rs b/new name.rs
similarity index 90%
rename from old name.rs
rename to new name.rs
index 5555555..6666666 100644
--- a/old name.rs
+++ b/new name.rs
@@ -1 +1 @@
-a
+b
diff --git a/pic.png b/pic.png
index 7777777..8888888 100644
Binary files a/pic.png and b/pic.png differ
diff --git a/run.sh b/run.sh
old mode 100644
new mode 100755
`;
  const { files } = parseDiff(text);
  assert.deepEqual(files.map(f => [f.status, f.oldPath, f.path, f.binary, f.added, f.deleted]), [
    ['added', null, 'notes.md', false, 2, 0],
    ['deleted', 'gone.txt', 'gone.txt', false, 0, 1],
    ['renamed', 'old name.rs', 'new name.rs', false, 1, 1],
    ['modified', 'pic.png', 'pic.png', true, 0, 0],
    ['mode', 'run.sh', 'run.sh', false, 0, 0],
  ]);
});

test('a commit: its message before its files', () => {
  const text = `commit 0123456789abcdef
Author: T <t@example.invalid>
Date:   Mon Dec 1 10:00:00 2026 +0100

    Fix the pool

    It retries now.

${modified}`;
  const { head, files } = parseDiff(text);
  assert.equal(head[0], 'commit 0123456789abcdef');
  assert.ok(head.includes('    It retries now.'));
  assert.equal(files.length, 1);
});

test('a name git quotes', () => {
  assert.equal(unquote('"a\\"b\\\\c\\tz"'), 'a"b\\c\tz');
  assert.equal(unquote('"\\346\\226\\207.txt"'), '文.txt');
  const { files } = parseDiff('diff --git "a/x\\ty" "b/x\\ty"\n--- "a/x\\ty"\n+++ "b/x\\ty"\n@@ -1 +1 @@\n-a\n+b\n');
  assert.equal(files[0].path, 'x\ty');
});

test('nothing is no file', () => {
  assert.deepEqual(parseDiff(''), { head: [], files: [] });
});
