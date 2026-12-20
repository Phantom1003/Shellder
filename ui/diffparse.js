// A unified diff, as git prints it, read into files and hunks: what the
// Console's diff tab draws (diffview.js). No DOM and nothing of the app
// here, so that Tests/diff.sh runs it in node.

/// A path of a `diff --git` line or a `---`/`+++` line: git's quotes
/// taken off (a name with a quote, a backslash or a control character
/// in it), and its a/ or b/ prefix.
export function unquote(s) {
  s = s.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    const body = s.slice(1, -1);
    const bytes = [];
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c !== '\\') { for (const b of new TextEncoder().encode(c)) bytes.push(b); continue; }
      const n = body[++i];
      const esc = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7, '"': 34, '\\': 92 };
      if (n in esc) bytes.push(esc[n]);
      else if (/[0-7]/.test(n)) { bytes.push(parseInt(body.substr(i, 3), 8)); i += 2; }
      else bytes.push(n.charCodeAt(0));
    }
    s = new TextDecoder().decode(new Uint8Array(bytes));
  }
  return s;
}

const strip = p => p === '/dev/null' ? null : p.replace(/^[ab]\//, '');

/// The two paths of `diff --git a/x b/y`. A name with a space in it
/// makes the line ambiguous; the `---`/`+++` lines settle it later,
/// and a rename's own lines before.
function gitPaths(rest) {
  if (rest.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")\s+(.*)$/.exec(rest);
    if (m) return [strip(unquote(m[1])), strip(unquote(m[2]))];
  }
  // a/x b/x with the same x: split at the middle.
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === ' ' && rest.slice(2, half) === rest.slice(half + 3)) {
    const p = rest.slice(2, half);
    return [p, p];
  }
  const i = rest.indexOf(' b/');
  return i < 0 ? [null, null] : [strip(rest.slice(0, i)), strip(rest.slice(i + 1))];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/// `text` read: `head`, the lines before the first file (a commit's
/// message, as `git show` prints it), and `files`, each with its path
/// (`path`, and `oldPath` where it was another), what became of it
/// (`status`: modified, added, deleted, renamed, copied, mode), whether
/// it is binary, its lines added and taken out, and its hunks: a header
/// (`@@ … @@` and what follows it, the function git found) and lines,
/// each `{kind, old, new, text}` with kind ' ', '+', '-' or '\\' (no
/// newline at the end), and the line numbers on either side.
export function parseDiff(text) {
  const lines = String(text || '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const head = [];
  const files = [];
  let file = null, hunk = null, oldNo = 0, newNo = 0;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const [a, b] = gitPaths(line.slice(11));
      file = { path: b || a, oldPath: a, status: 'modified', binary: false, added: 0, deleted: 0, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) { head.push(line); continue; }
    if (hunk) {
      const c = line[0];
      if (c === '+' || c === '-' || c === ' ' || line === '') {
        const kind = c === '+' || c === '-' ? c : ' ';
        const body = line.slice(1);
        if (kind === '+') { hunk.lines.push({ kind, old: null, new: newNo++, text: body }); file.added++; }
        else if (kind === '-') { hunk.lines.push({ kind, old: oldNo++, new: null, text: body }); file.deleted++; }
        else hunk.lines.push({ kind, old: oldNo++, new: newNo++, text: body });
        continue;
      }
      if (c === '\\') { hunk.lines.push({ kind: '\\', old: null, new: null, text: line.slice(2) }); continue; }
    }
    const m = HUNK.exec(line);
    if (m) {
      oldNo = Number(m[1]);
      newNo = Number(m[3]);
      hunk = { header: line, at: m[5].trim(), oldStart: oldNo, newStart: newNo, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    // The lines between `diff --git` and the first hunk.
    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename from ')) { file.status = 'renamed'; file.oldPath = unquote(line.slice(12)); }
    else if (line.startsWith('rename to ')) file.path = unquote(line.slice(10));
    else if (line.startsWith('copy from ')) { file.status = 'copied'; file.oldPath = unquote(line.slice(10)); }
    else if (line.startsWith('copy to ')) file.path = unquote(line.slice(8));
    else if (line.startsWith('old mode ') && file.status === 'modified' && !file.hunks.length) file.status = 'mode';
    else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
    else if (line.startsWith('--- ')) { const p = strip(unquote(line.slice(4))); if (p) file.oldPath = p; else file.status = 'added'; }
    else if (line.startsWith('+++ ')) { const p = strip(unquote(line.slice(4))); if (p) file.path = p; else file.status = 'deleted'; }
  }
  for (const f of files) {
    if (f.status === 'added') f.oldPath = null;
    if (f.status === 'mode' && f.hunks.length) f.status = 'modified';
  }
  return { head, files };
}
