// A file in a tab of the Console, beside the terminals: text as it is,
// coloured by its syntax when its language is known (highlight.js,
// ui/vendor), Markdown rendered (marked, ui/vendor), a web page in a sandboxed frame,
// a PDF drawn page by page (pdf.js, ui/vendor), an image, a video or a
// piece of music in the system's player; anything else is named for what
// it is. The bytes come the way a listing does, through the host's master
// or its session (`files_read`), up to a limit per kind of file.
import { createTrail } from './trail.js';
import { invoke, t, el, clear, append, icon, fmtBytes, realDpr, menuAt, clipboardWrite, barEdge, barMoved } from './shellder.js';
import { copied } from './pdfcopy.js';

const MB = 1000 * 1000; // as fmtBytes counts
/// How much of a file whose name does not say what it is is read first,
/// to tell text from the rest.
const SNIFF = 64 * 1000;
/// How much of a file comes over, by what it is shown as: a text cut
/// short is still readable, the rest is no use incomplete.
export const LIMITS = { text: 16 * MB, markdown: 16 * MB, html: 16 * MB, image: 32 * MB, pdf: 32 * MB, video: 64 * MB, audio: 64 * MB };

// The tables below are looked up by a file's name or a fence's word: a
// plain object would find `constructor` or `toString` in them, and
// highlight.js throws on what comes back.
const table = entries => Object.assign(Object.create(null), entries);

const IMAGE = table({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif' });
const MEDIA = table({ mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', aiff: 'audio/aiff', aif: 'audio/aiff' });

const extOf = name => (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();

/// What a file is shown as, from its name: 'markdown', 'html', 'pdf',
/// 'image', 'video', 'audio', or null for the rest, which is text unless
/// its bytes say otherwise.
export function kindOf(name) {
  const ext = extOf(name);
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'pdf') return 'pdf';
  if (IMAGE[ext]) return 'image';
  if (MEDIA[ext]) return MEDIA[ext].startsWith('video/') ? 'video' : 'audio';
  return null;
}

/// Bytes that are text: no NUL in the first 8 KB, and UTF-8 that decodes
/// but for the odd character.
export function looksLikeText(bytes) {
  const head = bytes.subarray(0, 8192);
  if (head.includes(0)) return false;
  const s = new TextDecoder('utf-8').decode(head);
  let bad = 0;
  for (const c of s) if (c === '�') bad++;
  return bad <= s.length / 100;
}

const asText = bytes => new TextDecoder('utf-8').decode(bytes);

/// A web page's text as the frame's document. A srcdoc document has no
/// address of its own and takes the window's for its links: one to a
/// place in the page (`#name`) was a link to the Console's own page,
/// which the frame then loaded, without its scripts an empty one. With
/// `about:srcdoc`, the address the frame's document does have, as its
/// base such a link stays in the page and scrolls there, and a relative
/// one, to a file the frame could not follow to, goes nowhere. A page
/// that names a base of its own keeps it. What is put in goes after the
/// doctype, or the page would be laid out in quirks mode.
///
/// The page's own scroll bars are given no width (`FRAME_BARS`), as
/// every area's of the app (app.css), whatever the page's own rules say:
/// the window's page draws the thumbs (`webPage`). In the frame's own
/// document, since a rule of the window's page on the iframe element
/// leaves the frame with no bar but is not one the page's rules lose
/// to; the boxes that scroll inside the page keep the system's bars.
///
/// The marks of a search (`domFinder`) are the frame document's own
/// highlights, painted by the rules put in with the bars'.
const FRAME_BARS = '<style>html::-webkit-scrollbar,body::-webkit-scrollbar{width:0!important;height:0!important}'
  + '::highlight(preview-found){background-color:rgba(255,204,0,.4)}::highlight(preview-found-now){background-color:rgba(255,149,0,.75)}</style>';
export function framedPage(html) {
  const doctype = /^(?:\s|<!--[\s\S]*?-->|<\?[^>]*>)*<!doctype[^>]*>/i.exec(html);
  const at = doctype ? doctype[0].length : 0;
  const base = /<base\s[^>]*\bhref\b/i.test(html) ? '' : '<base href="about:srcdoc">';
  return `${html.slice(0, at)}${base}${FRAME_BARS}${html.slice(at)}`;
}

/// A web page shown: its frame, and over the frame's right and bottom
/// edges the elements that stand for its scroll bars (`barEdge`).
///
/// The frame has every restriction of the sandbox but one: no script, no
/// form, no plugin, no way out of the frame, so nothing in the file
/// runs, and nothing of it reaches this window or the app. Its document
/// is not given an origin of its own (`allow-same-origin`): this page
/// has to read how far it is scrolled to draw the scroll bars every
/// other area has, a thumb that comes out while the page scrolls or the
/// pointer is at the edge, and to scroll it when the thumb is dragged.
/// A document that runs no script can do nothing with the origin: it is
/// what an HTML mail is shown in. The file's own styles apply, images
/// from the web load, relative ones cannot.
///
/// No scroll of the frame is heard here (a listener of this page's on a
/// document that runs no script is not run either), so its place is
/// read: every frame while it moves, ten times a second at rest, twice
/// while the tab is not on screen, and no more once the frame is gone.
///
/// A link to the web or a mail address opens in the system's browser,
/// as a Markdown page's does. The frame may not open a window, and no
/// click in it is heard here, so such a link is given an address of the
/// frame's own document with a fragment that names it (`arm`), which a
/// click goes to without leaving the page or scrolling it, and the
/// fragment is read with the frame's place. The name holds a number
/// drawn here: a page cannot write a link that reads as one of these.
/// A link taken is named anew, so that a second click is one too. The
/// address it had is its tooltip.
///
/// Nor is a key heard once a click has put the keyboard in the frame,
/// where every key of the window's would be lost, ⌘F first. So the
/// keyboard is taken back to the box the page is in (`takeBack`), unless
/// a field or a control of the page has it, and what the frame did with
/// it is done here: the scrolling keys, ⌘A and a copy of what is
/// selected in the page (`heldKeys`). `framepress` on that box says that
/// the page was clicked, which no mouse event does. A phone's page is
/// left the focus: a touch selects there.
///
/// A link into the page is followed by the frame itself, and is known by
/// the fragment its address then has, which is taken off again, so that
/// the same link followed once more is seen too. `jumped` is told, with
/// where the page was; `box.place` and `box.goTo` read and set that.
export function webPage(html, title, jumped = () => {}) {
  const frame = el('iframe.webpage', { title });
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.srcdoc = framedPage(html);
  const scrolls = e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1;
  // What scrolls the page: its document, or the body of a page that has
  // made that its scrolling box. None for a page the frame went away to.
  const area = () => {
    try {
      const doc = frame.contentDocument;
      const root = doc && (doc.scrollingElement || doc.documentElement);
      if (!root) return null;
      const inner = doc.body;
      if (!scrolls(root) && inner && inner !== root && scrolls(inner) && /auto|scroll/.test(getComputedStyle(inner).overflowY + getComputedStyle(inner).overflowX)) return inner;
      return root;
    } catch { return null; }
  };
  const bottom = el('div.webedge.x.hidden'), right = el('div.webedge.y.hidden');
  barEdge(right, 'y', area);
  barEdge(bottom, 'x', area);
  // The wheel over an edge is the page's, as over the rest of it.
  for (const edge of [right, bottom]) {
    edge.addEventListener('wheel', e => {
      const a = area();
      if (!a || e.ctrlKey || e.metaKey) return;
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? a.clientHeight : 1;
      a.scrollLeft += e.deltaX * k;
      a.scrollTop += e.deltaY * k;
    }, { passive: true });
  }
  const links = new Map(), tag = `shellder-${crypto.randomUUID()}`;
  let named = 0, address = 'about:srcdoc';
  const arm = (a, url) => {
    const name = `${tag}-${named++}`;
    links.set(name, { a, url });
    a.setAttribute('href', `about:srcdoc#${name}`);
    a.setAttribute('target', '_self');
  };
  const armAll = () => {
    try {
      for (const a of frame.contentDocument.querySelectorAll('a[href], area[href]')) {
        const url = a.href;
        if (typeof url !== 'string' || !linkOk(url)) continue;
        if (!a.title) a.title = url;
        arm(a, url);
      }
    } catch { /* a page the frame went away to */ }
  };
  const taken = () => {
    try {
      const win = frame.contentWindow, href = win.location.href;
      if (href === address) return;
      address = href;
      if (!href.includes('#')) return;
      const name = win.location.hash.slice(1), link = links.get(name);
      win.history.replaceState(null, '', href.slice(0, href.indexOf('#')));
      address = win.location.href;
      if (!link) { if (!name.startsWith(tag)) jumped({ left, top }); return; }
      links.delete(name);
      arm(link.a, link.url);
      invoke('open_url', { url: link.url }).catch(() => {});
    } catch { /* as above */ }
  };
  const holder = () => box.closest('[tabindex]');
  const takeBack = () => {
    if (document.activeElement !== frame || document.body.classList.contains('phone')) return;
    try {
      const at = frame.contentDocument.activeElement;
      if (at && at.closest('input, textarea, select, button, summary, a[href], area[href], audio, video, [contenteditable]')) return;
    } catch { /* a page the frame went away to */ }
    const to = holder();
    if (!to) return;
    to.focus({ preventScroll: true });
    // What was selected in this page before stays selected through a
    // click in the frame, and a copy would be of that.
    document.getSelection().removeAllRanges();
    to.dispatchEvent(new CustomEvent('framepress', { bubbles: true }));
  };
  const heldKeys = () => {
    const to = holder();
    if (!to) return;
    // The box outlives this page when another is read into it.
    const mine = e => e.target === to && frame.isConnected;
    to.addEventListener('keydown', e => {
      if (!mine(e) || e.altKey || e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey, a = area();
      if (!a) return;
      const by = (x, y, behavior = 'auto') => a.scrollBy({ left: x, top: y, behavior });
      const paged = dir => by(0, dir * Math.max(a.clientHeight * 0.875, a.clientHeight - 40), e.repeat ? 'auto' : 'smooth');
      const end = dir => by(0, dir * a.scrollHeight);
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
        const doc = frame.contentDocument;
        doc.getSelection().selectAllChildren(doc.body);
      } else if (e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) end(e.key === 'ArrowUp' ? -1 : 1);
      else if (mod) return;
      else if (e.key === ' ') paged(e.shiftKey ? -1 : 1);
      else if (e.shiftKey) return;
      else if (e.key === 'ArrowUp') by(0, -40);
      else if (e.key === 'ArrowDown') by(0, 40);
      else if (e.key === 'ArrowLeft') by(-40, 0);
      else if (e.key === 'ArrowRight') by(40, 0);
      else if (e.key === 'PageUp') paged(-1);
      else if (e.key === 'PageDown') paged(1);
      else if (e.key === 'Home') end(-1);
      else if (e.key === 'End') end(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    // The system's Copy, the menu's and the key's: what is selected in
    // the page, with its elements, the ones around it that say what it is
    // (a program's `pre`, a list) included, and each link with the
    // address it had. A field's copy, the search's, is its own.
    to.addEventListener('copy', e => {
      if (!frame.isConnected || document.activeElement !== to || !document.getSelection().isCollapsed) return;
      try {
        const doc = frame.contentDocument, sel = doc.getSelection();
        if (!sel || sel.isCollapsed) return;
        const part = document.implementation.createHTMLDocument('').createElement('div');
        for (let i = 0; i < sel.rangeCount; i++) {
          const range = sel.getRangeAt(i);
          let piece = range.cloneContents(), n = range.commonAncestorContainer;
          if (n.nodeType !== Node.ELEMENT_NODE) n = n.parentElement;
          const rows = n && n.closest('table') && /^(table|thead|tbody|tfoot|tr)$/.test(n.localName);
          for (let first = true; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement, first = false) {
            if (!n.matches('pre, code, a, b, strong, i, em, u, s, sub, sup, h1, h2, h3, h4, h5, h6') && !(first && n.matches('ul, ol, dl')) && !(rows && n.matches('table, thead, tbody, tfoot, tr'))) continue;
            const around = n.cloneNode(false);
            around.append(piece);
            piece = around;
          }
          part.append(piece);
        }
        for (const x of part.querySelectorAll('script, style')) x.remove();
        for (const a of part.querySelectorAll('a[href], area[href]')) {
          const link = links.get(a.getAttribute('href').split('#')[1]);
          if (link) a.setAttribute('href', link.url);
        }
        e.clipboardData.setData('text/plain', sel.toString());
        e.clipboardData.setData('text/html', part.innerHTML);
        e.preventDefault();
      } catch { /* as above */ }
    });
  };
  let left = 0, top = 0, moved = -Infinity;
  // A search's: told when the page moved or was laid out anew, which no
  // listener of this page's on the frame's document hears.
  let moves = null, wide = 0, high = 0;
  const watch = () => {
    if (!frame.isConnected) return;
    let wait = 500;
    if (frame.getClientRects().length) {
      taken();
      takeBack();
      const a = area();
      if (moves && a && (a.scrollTop !== top || a.scrollLeft !== left || a.clientWidth !== wide || a.clientHeight !== high)) {
        wide = a.clientWidth; high = a.clientHeight;
        moves();
      }
      right.classList.toggle('hidden', !(a && a.scrollHeight > a.clientHeight + 1));
      bottom.classList.toggle('hidden', !(a && a.scrollWidth > a.clientWidth + 1));
      const now = performance.now();
      if (a && a.scrollTop !== top) { top = a.scrollTop; moved = now; barMoved(a, 'y'); }
      if (a && a.scrollLeft !== left) { left = a.scrollLeft; moved = now; barMoved(a, 'x'); }
      wait = now - moved < 1000 ? 0 : 100;
    }
    if (wait) setTimeout(watch, wait); else requestAnimationFrame(watch);
  };
  const loaded = new Promise(done => frame.addEventListener('load', () => { armAll(); heldKeys(); watch(); done(); }, { once: true }));
  const box = el('div.webframe', frame, bottom, right);
  box.place = () => { const a = area(); return a ? { left: a.scrollLeft, top: a.scrollTop } : { left: 0, top: 0 }; };
  box.goTo = at => { const a = area(); if (a) a.scrollTo({ ...at, behavior: 'instant' }); };
  /// The page's search, once it is loaded (`domFinder` in the frame's
  /// document); null for a page the frame went away to.
  box.finder = async changed => {
    await loaded;
    const doc = frame.contentDocument, win = frame.contentWindow, a = area();
    if (!doc || !doc.body || !a) return null;
    // The document's own scrolling box is the frame's whole view, where
    // its rectangle is the document's, which moves as it scrolls.
    const view = a !== (doc.scrollingElement || doc.documentElement) ? () => a.getBoundingClientRect() : () => ({ top: 0, bottom: a.clientHeight, left: 0, right: a.clientWidth });
    const f = domFinder(doc.body, a, changed, { win, view });
    moves = f.moved;
    const dispose = f.dispose;
    f.dispose = () => { moves = null; dispose(); };
    return f;
  };
  return box;
}

// MARK: syntax

// highlight.js colours a text whose language is known: from the file's
// name, or from its first line for a script without a suffix. The
// languages it is built with are the common ones; a few more that a
// server tends to have (nginx, Apache, a Dockerfile) are modules of
// their own, loaded when such a file is shown. Its HTML is rebuilt the
// way Markdown's is below: text and spans with its classes, nothing
// else. A text past HIGHLIGHT_LIMIT is left plain: the grammars read it
// many times over, and a file that big is a log, not a program.
export const HIGHLIGHT_LIMIT = 512 * 1000;
const LANG_BY_EXT = table({
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript',
  json: 'json', jsonc: 'json', json5: 'json', py: 'python', pyi: 'python', pyw: 'python', rb: 'ruby', gemspec: 'ruby', rs: 'rust', go: 'go',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', ino: 'cpp', cu: 'cpp', m: 'objectivec', mm: 'objectivec',
  java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift', cs: 'csharp', php: 'php', pl: 'perl', pm: 'perl', lua: 'lua', r: 'r', sql: 'sql',
  sh: 'bash', bash: 'bash', zsh: 'bash', ksh: 'bash', css: 'css', scss: 'scss', less: 'less', vue: 'xml', svelte: 'xml',
  xml: 'xml', svg: 'xml', plist: 'xml', xsl: 'xml', xsd: 'xml', rss: 'xml', atom: 'xml', xib: 'xml', storyboard: 'xml', csproj: 'xml', pom: 'xml',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', service: 'ini', timer: 'ini', socket: 'ini', mount: 'ini', desktop: 'ini',
  diff: 'diff', patch: 'diff', mk: 'makefile', make: 'makefile', graphql: 'graphql', gql: 'graphql', wat: 'wasm', vb: 'vbnet', dockerfile: 'dockerfile',
});
const LANG_BY_NAME = table({
  makefile: 'makefile', gnumakefile: 'makefile', dockerfile: 'dockerfile', containerfile: 'dockerfile', pkgbuild: 'bash',
  '.bashrc': 'bash', '.bash_profile': 'bash', '.bash_aliases': 'bash', '.bash_logout': 'bash', '.zshrc': 'bash', '.zshenv': 'bash', '.zprofile': 'bash', '.profile': 'bash',
  'cargo.lock': 'ini', '.gitconfig': 'ini', '.gitmodules': 'ini', '.editorconfig': 'ini', '.npmrc': 'ini', 'php.ini': 'ini',
  'nginx.conf': 'nginx', 'httpd.conf': 'apache', 'apache2.conf': 'apache', '.htaccess': 'apache',
});
const SHEBANG = [[/\b(ba|z|k|da|a)?sh\b/, 'bash'], [/\bpython/, 'python'], [/\bperl/, 'perl'], [/\bruby/, 'ruby'], [/\b(node|deno|bun)\b/, 'javascript'], [/\blua/, 'lua'], [/\bphp/, 'php'], [/\bRscript/, 'r']];
const EXTRA = table({ dockerfile: './vendor/highlight-dockerfile.min.js', nginx: './vendor/highlight-nginx.min.js', apache: './vendor/highlight-apache.min.js' });
// What a Markdown fence calls a language, where highlight.js's aliases do not.
const FENCE_ALIAS = table({ shell: 'bash', jsonc: 'json', json5: 'json', dockerfile: 'dockerfile', docker: 'dockerfile', conf: 'ini', text: null, plaintext: null, txt: null });

/// The highlight.js language of a file, or null when nothing says it.
export function languageOf(name, path, bytes) {
  const lower = name.toLowerCase();
  if (LANG_BY_NAME[lower]) return LANG_BY_NAME[lower];
  if (lower.startsWith('dockerfile.')) return 'dockerfile';
  const ext = extOf(name);
  if (ext === 'conf' || ext === 'inc') {
    if (/\/nginx\//.test(path)) return 'nginx';
    if (/\/(apache2?|httpd)\//.test(path)) return 'apache';
  }
  if (LANG_BY_EXT[ext]) return LANG_BY_EXT[ext];
  const first = asText(bytes.subarray(0, 256)).split('\n', 1)[0];
  if (first.startsWith('#!')) { for (const [re, lang] of SHEBANG) if (re.test(first)) return lang; }
  if (/^\s*<\?xml/.test(first)) return 'xml';
  if (/^<\?php/.test(first)) return 'php';
  return null;
}

let hljsLoading = null;
/// highlight.js with `language` registered, or null when it has no such language.
async function highlighter(language) {
  if (!hljsLoading) hljsLoading = import('./vendor/highlight.min.js').then(m => m.default);
  const hljs = await hljsLoading;
  if (!hljs.getLanguage(language) && EXTRA[language]) {
    const mod = await import(EXTRA[language]);
    if (!hljs.getLanguage(language)) hljs.registerLanguage(language, mod.default);
  }
  return hljs.getLanguage(language) ? hljs : null;
}

const HL_CLASS = /^(hljs-[\w-]+|[a-z]+_|language-[\w+-]+)$/;
/// `code` coloured as `language`: text and spans, from highlight.js's HTML.
export function highlighted(hljs, code, language) {
  // A template's content is inert, and keeps the leading whitespace a
  // document parsed from the string would drop before its body.
  const tpl = document.createElement('template');
  tpl.innerHTML = hljs.highlight(code, { language, ignoreIllegals: true }).value;
  const out = document.createDocumentFragment();
  const walk = (from, into) => {
    for (const n of Array.from(from.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) { into.append(document.createTextNode(n.data)); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (n.localName !== 'span') { walk(n, into); continue; }
      const span = document.createElement('span');
      const classes = [...n.classList].filter(c => HL_CLASS.test(c));
      if (classes.length) span.className = classes.join(' ');
      walk(n, span);
      into.append(span);
    }
  };
  walk(tpl.content, out);
  return out;
}

// MARK: lines

/// How many lines get an element of their own, and a number: past
/// this the text is unnumbered.
export const NUMBERED_LIMIT = 200 * 1000;

/// How many lines go into the page at a time: a long text comes in
/// pieces, the page answering in between. Bare text, past
/// NUMBERED_LIMIT, costs less a line and comes in bigger pieces.
const LINES_AT_ONCE = 2000;
const BARE_LINES_AT_ONCE = 20 * 1000;

/// `content` (text, or highlight.js's text and spans) cut into one
/// element per line, one line at a time, each carrying its number
/// (`data-n`), which CSS draws: a CSS counter did once, and WebKit took
/// minutes to let go of a long text, recounting the lines after each
/// one it removed. A span that runs over a line's end is closed
/// there and opened again on the next, so a line stays a block of its
/// own, which is what lets a wrapped line's rest sit under its first
/// row and not its number.
export function* linesOf(content) {
  let line = el('span.line');
  let made = 0;
  const stack = [];   // the spans open at this point, innermost last
  const into = () => stack.length ? stack[stack.length - 1].elem : line;
  // An empty line is a block with nothing in it: no height, and no
  // newline when the text is copied. A <br> gives it both.
  const done = () => { if (!line.textContent) line.append(el('br')); line.setAttribute('data-n', ++made); return line; };
  const reopen = () => {
    line = el('span.line');
    for (const entry of stack) { const span = el('span', { class: entry.cls }); (entry.parent ? entry.parent.elem : line).append(span); entry.elem = span; }
  };
  function* walk(from) {
    for (const n of Array.from(from.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) {
        const parts = n.data.split('\n');
        for (let i = 0; i < parts.length; i++) {
          if (i) { yield done(); reopen(); }
          if (parts[i]) into().append(document.createTextNode(parts[i]));
        }
      } else if (n.nodeType === Node.ELEMENT_NODE) {
        const span = el('span', { class: n.className });
        into().append(span);
        stack.push({ cls: n.className, elem: span, parent: stack[stack.length - 1] || null });
        yield* walk(n);
        stack.pop();
      }
    }
  }
  yield* walk(content);
  // A text ending in a newline has no line after it.
  if (line.childNodes.length || !made) yield done();
}

/// All the lines of `content` at once.
export function asLines(content) {
  return [...linesOf(content)];
}

/// A plain text's lines, as linesOf would cut it, read straight from
/// the string.
function* plainLines(code) {
  for (let from = 0, n = 1; ; n++) {
    const nl = code.indexOf('\n', from);
    const part = nl === -1 ? code.slice(from) : code.slice(from, nl);
    if (nl === -1 && !part && from) return;
    const line = document.createElement('span');
    line.className = 'line';
    line.setAttribute('data-n', n);
    line.append(part ? document.createTextNode(part) : document.createElement('br'));
    yield line;
    if (nl === -1) return;
    from = nl + 1;
  }
}

/// A text too long to number, in pieces of BARE_LINES_AT_ONCE lines.
function* plainSlices(code) {
  for (let from = 0; from < code.length;) {
    let to = from - 1;
    for (let n = 0; n < BARE_LINES_AT_ONCE; n++) { to = code.indexOf('\n', to + 1); if (to === -1) break; }
    const end = to === -1 ? code.length : to + 1;
    yield document.createTextNode(code.slice(from, end));
    from = end;
  }
}

// MARK: Markdown

// marked writes HTML; what goes into the page is built from it again,
// element by element, keeping these tags and attributes and nothing
// else: a file on a host is not to run anything in a window that can
// call the app. A link opens in the browser; an image loads from the web
// or from its own data, a relative one shows its alt text.
const MD_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'pre', 'code', 'em', 'strong', 'del', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'hr', 'br', 'input', 'sup', 'sub', 'kbd', 'details', 'summary']);
const MD_DROP = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'title']);
const MD_ATTRS = { a: ['href', 'title'], img: ['src', 'alt', 'title'], th: ['align'], td: ['align'], ol: ['start'], code: ['class'], input: ['type', 'checked', 'disabled'] };
const linkOk = href => /^(https?:|mailto:)/i.test(href);
const imageOk = src => /^(https?:|data:image\/)/i.test(src);

export function markdownToDom(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = document.createDocumentFragment();
  const walk = (from, into) => {
    for (const n of Array.from(from.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) { into.append(document.createTextNode(n.data)); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = n.localName;
      if (MD_DROP.has(tag)) continue;
      if (!MD_TAGS.has(tag)) { walk(n, into); continue; } // an unknown element is its content
      if (tag === 'img') {
        const src = n.getAttribute('src') || '';
        const alt = n.getAttribute('alt') || src;
        if (imageOk(src)) into.append(el('img', { src, alt, title: n.getAttribute('title') || alt }));
        else into.append(el('span.caption', `[${alt}]`));
        continue;
      }
      if (tag === 'input' && n.getAttribute('type') !== 'checkbox') continue;
      const e = document.createElement(tag);
      for (const a of MD_ATTRS[tag] || []) {
        if (!n.hasAttribute(a)) continue;
        const v = n.getAttribute(a);
        if (a === 'href' && !linkOk(v)) continue;
        if (a === 'class' && !/^language-[\w+-]*$/.test(v)) continue;
        e.setAttribute(a, v);
      }
      if (tag === 'input') e.disabled = true;
      if (tag === 'a') {
        const href = e.getAttribute('href');
        if (href) { e.title = href; e.onclick = ev => { ev.preventDefault(); invoke('open_url', { url: href }).catch(() => {}); }; }
      }
      walk(n, e);
      into.append(e);
    }
  };
  walk(doc.body, out);
  return out;
}

// MARK: finding

/// How many matches are marked at a time. A search keeps every match,
/// as a place in the text, a number: one letter looked for in a long
/// text is a million of them. A mark is a range, which the engine
/// keeps up to date at every change of the content, so only the
/// matches in view are marked, these many at most (a line without an
/// end has more in view than that: the ones about the match reached).
const MARK_MAX = 2000;

/// The matches' marks: the page's two highlights (app.css paints
/// `::highlight(preview-found)` and the one reached,
/// `preview-found-now`), which every preview puts its own ranges into;
/// ranges change nothing in the content. A WebKit without the Highlight
/// API (before Safari 17.2) marks nothing: the count and the scroll to
/// the match are what is left there.
const HL = typeof Highlight === 'function' && typeof CSS !== 'undefined' && CSS.highlights ? { all: new Highlight(), now: new Highlight() } : null;
if (HL) { HL.now.priority = 1; CSS.highlights.set('preview-found', HL.all); CSS.highlights.set('preview-found-now', HL.now); }

/// The two highlights of a web page's frame, made the first time it is
/// searched; null where its WebKit has no such API.
function frameHighlights(win) {
  if (win === window) return HL;
  try {
    if (typeof win.Highlight !== 'function' || !win.CSS || !win.CSS.highlights) return null;
    let hl = win.CSS.highlights.get('preview-found') && { all: win.CSS.highlights.get('preview-found'), now: win.CSS.highlights.get('preview-found-now') };
    if (!hl) {
      hl = { all: new win.Highlight(), now: new win.Highlight() };
      hl.now.priority = 1;
      win.CSS.highlights.set('preview-found', hl.all);
      win.CSS.highlights.set('preview-found-now', hl.now);
    }
    return hl;
  } catch { return null; }
}

/// One preview's ranges among the highlights of `win` (the window's own,
/// or a web page's frame's).
function marker(win = window) {
  const HL = frameHighlights(win);
  const all = new Set();
  let now = null;
  const self = {
    shown: !!HL,
    add(r) { all.add(r); if (HL) HL.all.add(r); },
    drop(r) { all.delete(r); if (HL) HL.all.delete(r); },
    now(r) { if (now && HL) HL.now.delete(now); now = r || null; if (now && HL) HL.now.add(now); },
    /// Every match's mark gone, the reached one's left.
    reset() { if (HL) for (const r of all) HL.all.delete(r); all.clear(); },
    clear() { self.reset(); self.now(null); },
  };
  return self;
}

/// The text to find as a pattern: as written; a capital in it makes the
/// search mind the case, as in the terminal.
export function findPattern(q) {
  return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), q !== q.toLowerCase() ? 'g' : 'gi');
}

/// The first of `n` for which `past` holds, which it does from one on;
/// `n` when for none.
function firstThat(n, past) {
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (past(mid)) hi = mid; else lo = mid + 1; }
  return lo;
}

/// The last of `starts` (ascending) that is not past `pos`.
function lastAt(starts, pos) {
  let lo = 0, hi = starts.length - 1, i = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (starts[mid] <= pos) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  return i;
}

/// Whether a rectangle inside an element with a CSS `zoom` is given as
/// it is on screen (the standard, today's engines) or in the element's
/// own unzoomed pixels (WebKit and Blink before it): asked of the
/// engine once.
let rectsZoomed = null;
function rectsAreZoomed() {
  if (rectsZoomed === null) {
    const outer = document.createElement('div');
    outer.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;zoom:2';
    const inner = document.createElement('div');
    inner.style.cssText = 'width:10px;height:10px';
    outer.append(inner);
    document.body.append(outer);
    rectsZoomed = inner.getBoundingClientRect().width > 15;
    outer.remove();
  }
  return rectsZoomed;
}

// What a match does not run across: a line, a paragraph, a cell.
const FIND_BLOCKS = 'span.line, p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, summary, div, section, article, header, footer, nav, aside, main, dt, dd, caption, figcaption, button, label';
// What has text that is not shown as such (a web page's).
const FIND_SKIP = 'script, style, noscript, template, textarea, select';

/// The search of a text drawn as elements (the lines of a text, a
/// Markdown page): the text nodes under `root` read as one string, a
/// match found in it a range from node to node (the syntax colours cut
/// a word into spans). `at` is where each match begins in that string,
/// in reading order. When the content changes (a text comes in pieces,
/// its colours later) `changed` is told once it rests, to search again,
/// and the string is read again then: until then the matches found
/// stay, in the nodes that are still there (a text still coming keeps
/// all it has). `box` is what scrolls: the matches in view are the
/// ones marked, looked for again as it scrolls and as the text is laid
/// out anew (a zoom, the lines wrapped).
///
/// A web page's search is the same in its frame's document: `win` is
/// that frame's window, whose highlights mark the matches, and `view`
/// the part of it in sight. The frame's scrolls and resizes are not
/// heard here: its page tells them (`moved`).
function domFinder(root, box, changed, { win = window, view = () => box.getBoundingClientRect() } = {}) {
  const doc = root.ownerDocument;
  const marks = marker(win);
  let index = null;
  let stale = false;   // the content is not what was read any more
  let length = 0;      // a match's: the text looked for
  let reached = -1;
  let asked = false;   // a search is up: a change is worth telling
  let timer = 0;
  let frame = 0;
  const self = { at: [] };
  const watch = new MutationObserver(() => {
    stale = true;
    if (!asked) return;
    clearTimeout(timer);
    timer = setTimeout(changed, 200);
  });
  watch.observe(root, { childList: true, subtree: true, characterData: true });
  const read = () => {
    const nodes = [], starts = [], parts = [];
    let len = 0, parent = null, block = null, skip = false;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      if (!n.data) continue;
      if (n.parentNode !== parent) {
        skip = !!n.parentNode.closest(FIND_SKIP);
        if (skip) { parent = n.parentNode; continue; }
        const b = n.parentNode.closest(FIND_BLOCKS);
        if (parent && b !== block) { parts.push('\n'); len++; }
        block = b;
        parent = n.parentNode;
      } else if (skip) continue;
      nodes.push(n);
      starts.push(len);
      parts.push(n.data);
      len += n.data.length;
    }
    return { nodes, starts, text: parts.join('') };
  };
  const rangeOf = i => {
    const { nodes, starts } = index;
    const pos = self.at[i], end = pos + length;
    const a = lastAt(starts, pos), b = lastAt(starts, end - 1);
    const r = doc.createRange();
    r.setStart(nodes[a], pos - starts[a]);
    r.setEnd(nodes[b], end - starts[b]);
    return r;
  };
  /// A match's first box as it is on screen. One with none (in a
  /// folded part of a Markdown page) is taken to be where the next one
  /// with a box is, so that the matches still go down the page one
  /// after the other, which is how the ones in view are looked for.
  const rectOf = i => {
    let q = null;
    for (const n = Math.min(self.at.length, i + 64); i < n && !(q = rangeOf(i).getClientRects()[0]); i++);
    if (!q) q = { top: 0, bottom: 0, left: 0, right: 0 };
    const z = rectsAreZoomed() ? 1 : parseFloat(root.style.zoom) || 1;
    return { top: q.top * z, bottom: q.bottom * z, left: q.left * z, right: q.right * z };
  };
  /// Mark the matches in view, and a screen's margin above and below.
  const remark = () => {
    frame = 0;
    marks.reset();
    const n = self.at.length;
    if (!marks.shown || !index || !n || !box.clientHeight) return;
    const b = view();
    let from = firstThat(n, i => rectOf(i).bottom > b.top - 300);
    let to = firstThat(n, i => rectOf(i).top > b.bottom + 300);
    if (to - from > MARK_MAX) {
      if (reached >= from && reached < to) from = Math.max(from, Math.min(reached - MARK_MAX / 2, to - MARK_MAX));
      to = from + MARK_MAX;
    }
    for (let i = from; i < to; i++) marks.add(rangeOf(i));
  };
  const later = () => { if (asked && !frame) frame = requestAnimationFrame(remark); };
  box.addEventListener('scroll', later, { passive: true });
  const sizer = new ResizeObserver(later);
  sizer.observe(root);
  sizer.observe(box);
  self.find = async q => {
    if (!index || stale) { index = read(); stale = false; }
    asked = true;
    marks.clear();
    reached = -1;
    // Without the `u` flag a letter matches in either case one code
    // unit for one: a match is as long as the text looked for.
    const re = findPattern(q);
    const at = [];
    for (let m; (m = re.exec(index.text));) at.push(m.index);
    length = q.length;
    self.at = at;
    remark();
    return true;
  };
  /// The first match at the tab's top or below it.
  self.nearest = () => {
    const top = view().top;
    const i = firstThat(self.at.length, k => rectOf(k).bottom > top);
    return i < self.at.length ? i : 0;
  };
  /// The match reached: marked, and brought into view (out from under
  /// the strip, past the line numbers) when `move` says so; a folded
  /// part of a Markdown page it lies in is opened.
  self.mark = (i, move) => {
    if (!index || !(i in self.at)) return;
    reached = i;
    const r = rangeOf(i);
    marks.now(r);
    if (move) {
      for (let d = r.startContainer.parentElement.closest('details:not([open])'); d; d = d.parentElement.closest('details:not([open])')) d.open = true;
      const q = r.getClientRects()[0] || r.getBoundingClientRect();
      const z = rectsAreZoomed() ? 1 : parseFloat(root.style.zoom) || 1;
      const at = { top: q.top * z, bottom: q.bottom * z, left: q.left * z, right: q.right * z }, b = view();
      if (at.top < b.top + 48 || at.bottom > b.bottom - 24) box.scrollTop += at.top - b.top - box.clientHeight / 3;
      if (at.left < b.left + 80 || at.right > b.right - 32) box.scrollLeft += at.left - b.left - box.clientWidth / 3;
    }
    remark();
  };
  self.moved = later;
  self.clear = () => { asked = false; clearTimeout(timer); cancelAnimationFrame(frame); frame = 0; marks.clear(); self.at = []; reached = -1; };
  self.dispose = () => { self.clear(); watch.disconnect(); sizer.disconnect(); box.removeEventListener('scroll', later); index = null; };
  return self;
}

// MARK: the preview

const ZOOM_STEP = 1.25;
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 64;        // a small picture fitted to the tab is well past 8×
const PAGE_WIDTH_MAX = 2400; // a PDF page is a bitmap: this wide at most, whatever the scale
const WHEEL_STEP = 1.1;     // ⌘ and the wheel: a notch, or the first event after a pause
const WHEEL_PAUSE = 50;     // ms between events that makes the next one a notch
const WHEEL_RATE = 0.003;   // the zoom (its logarithm) per pixel of a trackpad's stream
const SETTLE = 120;         // ms a zoom pauses before the pages are drawn at the new size

/// A PDF link's areas on its page, in the page's own coordinates: one
/// for each quadrilateral it names (a link over two lines), or its
/// rectangle.
function linkRects(a) {
  const q = a.quadPoints;
  if (!q || q.length < 8) return [a.rect];
  const out = [];
  for (let i = 0; i + 8 <= q.length; i += 8) {
    const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]], ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]];
    out.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  return out;
}

/// Draw the file into `root`: a header with the path, the content under
/// it. Returns what the tab needs: focus the content, read it again,
/// and let go of it when the tab closes. While the tab is on screen the
/// file is followed: changed, it is read again and drawn where the
/// reader was (`follow`). `onDownload`, for a file on a host: the
/// header's last button, the whole file copied to a folder here (not
/// the bytes shown, which may be cut short).
export function createPreview(root, { source, path, name, size, onDownload = null }) {
  // The content's box. A file read again for a change is drawn into a
  // new one, laid over this one unseen, which takes its place once it
  // is at the reader's place (`follow`).
  const makeBody = () => {
    const b = el('div.body', { tabIndex: 0 });
    // ⌘ and the wheel, or a pinch, zooms about the point under the
    // pointer. A mouse's notch is a step. A trackpad sends a stream of
    // small deltas, each a step as it was, which threw the size about:
    // an event after a pause is still a step at once (a slow notch is
    // as small as a trackpad's delta, 4 pixels in WebKit), the stream
    // after it goes as far as the fingers do.
    b.addEventListener('wheel', e => {
      if (!(e.metaKey || e.ctrlKey) || percent.classList.contains('hidden')) return;
      e.preventDefault();
      if (pinchFrom != null) return;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * b.clientHeight : e.deltaY;
      if (!dy) return;
      const now = performance.now();
      const fresh = now - wheelAt > WHEEL_PAUSE;
      wheelAt = now;
      const k = fresh ? Math.log(WHEEL_STEP) : Math.min(Math.log(WHEEL_STEP), Math.abs(dy) * WHEEL_RATE);
      zoomTo(scaleNow() * Math.exp(dy < 0 ? k : -k), { x: e.clientX, y: e.clientY });
    }, { passive: false });
    // WebKit's pinch: the scale since the fingers came down.
    b.addEventListener('pointermove', e => { pointerAt = { x: e.clientX, y: e.clientY }; }, { passive: true });
    const pinchAt = e => Number.isFinite(e.clientX) && (e.clientX || e.clientY) ? { x: e.clientX, y: e.clientY } : pointerAt;
    b.addEventListener('gesturestart', e => { if (percent.classList.contains('hidden')) return; e.preventDefault(); pinchFrom = scaleNow(); });
    b.addEventListener('gesturechange', e => { if (pinchFrom == null) return; e.preventDefault(); zoomTo(pinchFrom * e.scale, pinchAt(e)); });
    b.addEventListener('gestureend', e => { if (pinchFrom == null) return; e.preventDefault(); pinchFrom = null; });
    return b;
  };
  let wheelAt = 0;
  let pinchFrom = null;  // the scale a pinch under way began at
  let pointerAt = null;
  const status = el('span.caption');
  let wrap = false;
  let colour = (() => { try { return localStorage.getItem('preview-plain') !== '1'; } catch { return true; } })();
  let showSource = false;
  // How big the content is drawn: fitted to the tab's width or height
  // (a picture, a video, a PDF's pages), or a scale of its own size
  // (anything; for a text its letters). `relayout` is what the content
  // on screen does about it.
  let zoom = { mode: 'width', scale: 1 };
  let relayout = null;
  const button = (title, name, run) => el('button.hidden', { title, onclick: run }, icon(name));
  const wrapButton = button(t('Wrap long lines'), 'wrap', () => { wrap = !wrap; wrapButton.classList.toggle('active', wrap); const pre = body.querySelector('pre.text'); if (pre) pre.classList.toggle('wrap', wrap); });
  const colourButton = button(t('Colour the syntax'), 'highlighter', () => { colour = !colour; colourButton.classList.toggle('active', colour); try { localStorage.setItem('preview-plain', colour ? '0' : '1'); } catch {} if (got) show(); });
  colourButton.classList.toggle('active', colour);
  const sourceButton = button(t('The file as written, instead of the page it makes'), 'code', () => { showSource = !showSource; sourceButton.classList.toggle('active', showSource); if (got) show(); });
  const fitWidth = button(t('As wide as the tab (⌘0)'), 'fitwidth', () => setZoom('width'));
  const fitHeight = button(t('As tall as the tab'), 'fitheight', () => setZoom('height'));
  // A PDF's pages two by two, side by side, or one under the other:
  // the reader's choice, kept for every preview.
  let spread = (() => { try { return localStorage.getItem('preview-two-pages') === '1'; } catch { return false; } })();
  const twoPages = button(t('Two pages side by side'), 'twopages', () => {
    spread = !spread;
    twoPages.classList.toggle('active', spread);
    try { localStorage.setItem('preview-two-pages', spread ? '1' : '0'); } catch {}
    if (relayout) relayout();
  });
  twoPages.classList.toggle('active', spread);
  const zoomOut = button(t('Smaller (⌘−, ⌘ and the wheel)'), 'zoomout', () => zoomBy(1 / ZOOM_STEP));
  const zoomIn = button(t('Bigger (⌘+, ⌘ and the wheel)'), 'zoomin', () => zoomBy(ZOOM_STEP));
  const percent = el('button.percent.hidden', { title: t('The size now; click for the file\'s own size'), onclick: () => setZoom('scale', 1) }, '100%');
  // Where a PDF or a web page was when each link into it was followed,
  // and `web`, the web page shown (`webPage`), whose place is its own.
  const trail = createTrail();
  let web = null;
  const backButton = button(t('Back to where the link was (⌘←)'), 'arrowleft', () => go(-1));
  const forwardButton = button(t('Forward again (⌘→)'), 'arrowright', () => go(1));
  const findButton = button(t('Find in the file (⌘F)'), 'search', () => openFind());
  // A right click on the path copies it, as the tab's menu does.
  const pathMenu = e => { e.preventDefault(); menuAt(e.clientX, e.clientY, [{ title: t('Copy path'), icon: 'copy', run: () => clipboardWrite(path).catch(() => {}) }]); };
  const head = el('div.top', icon('doc'), el('span.path.selectable', { title: path, oncontextmenu: pathMenu }, path), el('div.spacer'), status, backButton, forwardButton, findButton, wrapButton, colourButton, sourceButton,
    fitWidth, fitHeight, twoPages, zoomOut, percent, zoomIn,
    el('button', { title: t('Read it again'), onclick: () => load() }, icon('refresh')),
    onDownload ? el('button', { title: t('Download to a folder on this machine…'), onclick: () => onDownload() }, icon('download')) : null);
  let body = makeBody();
  root.append(head, body);
  let token = 0;         // which load the content on screen belongs to
  let release = null;    // what the content holds: a PDF document, a blob URL
  let got = null;        // the bytes on screen, what they are, whether they were cut

  const letGo = () => { setFinder(null); if (release) release(); release = null; relayout = null; web = null; trail.clear(); showTrail(); };
  function showTrail() {
    backButton.classList.toggle('hidden', !trail.can(-1));
    forwardButton.classList.toggle('hidden', !trail.can(1));
  }
  const placeNow = () => web ? web.place() : { top: body.scrollTop, left: body.scrollLeft };
  /// A link into the content is followed from `from`.
  function followed(from) {
    if (trail.can(-1) || trail.can(1)) trail.here(from); else { trail.clear(); trail.visit(from); }
    trail.visit({});   // where the link led: read when it is left
    showTrail();
  }
  /// Back (-1) to where a link was followed, or forward (1) again; false
  /// with nowhere to go.
  function go(step) {
    if (!trail.can(step)) return false;
    trail.here(placeNow());
    const at = trail.go(step);
    if (web) web.goTo(at); else body.scrollTo(at);
    showTrail();
    return true;
  }
  const message = (text, isError) => { clear(body).append(el('div.message', icon(isError ? 'warning' : 'info', isError ? 'orange' : ''), el('span.selectable', text))); };
  const tooBig = limit => message(t('{name} is {size}, more than the {limit} a preview can show.', { name, size: fmtBytes(size), limit: fmtBytes(limit) }), true);
  const blobUrl = (bytes, type) => { const url = URL.createObjectURL(new Blob([bytes], { type })); release = () => URL.revokeObjectURL(url); return url; };

  // MARK: zoom

  /// The buttons that make sense for what is shown: fitting a picture or
  /// pages, scaling anything but a web page.
  function zoomControls(kind) {
    const fits = kind === 'image' || kind === 'video' || kind === 'pdf';
    const scales = fits || kind === 'text' || kind === 'markdown';
    for (const b of [fitWidth, fitHeight]) b.classList.toggle('hidden', !fits);
    twoPages.classList.toggle('hidden', kind !== 'pdf');
    for (const b of [zoomOut, zoomIn, percent]) b.classList.toggle('hidden', !scales);
    if (!fits && zoom.mode !== 'scale') zoom = { mode: 'scale', scale: 1 };
  }

  /// `at`: the point (client coordinates) that stays where it is, for
  /// what can keep one; the top of the tab otherwise.
  function setZoom(mode, scale = zoom.scale, at = null) {
    zoom = { mode, scale: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale)) };
    fitWidth.classList.toggle('active', mode === 'width');
    fitHeight.classList.toggle('active', mode === 'height');
    if (relayout) relayout(at);
  }

  /// A step from the size on screen, whatever fitted it.
  function zoomBy(factor) {
    setZoom('scale', scaleNow() * factor);
  }

  /// The wheel's and a pinch's zoom, laid out once a frame however many
  /// events came in it.
  let wanted = null;
  let wantedAt = null;
  let wantedFrame = 0;
  const scaleNow = () => wanted ?? (relayout ? relayout.scale() : zoom.scale);
  function zoomTo(scale, at) {
    wanted = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
    wantedAt = at;
    if (!wantedFrame) wantedFrame = requestAnimationFrame(() => { wantedFrame = 0; const s = wanted; wanted = null; setZoom('scale', s, wantedAt); });
  }

  /// The percent button says what the content is at; `scale` 1 is the
  /// file's own size (a PDF's points as pixels).
  function showScale(scale) { percent.textContent = `${Math.round(scale * 100)}%`; }

  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && strip && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); closeFind(); return; }
    if (e.key === 'ArrowLeft' && (e.metaKey || e.altKey) && !e.shiftKey && !e.ctrlKey && go(-1)) { e.preventDefault(); return; }
    if (e.key === 'ArrowRight' && (e.metaKey || e.altKey) && !e.shiftKey && !e.ctrlKey && go(1)) { e.preventDefault(); return; }
    if (!(e.metaKey || e.ctrlKey) || percent.classList.contains('hidden')) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(ZOOM_STEP); }
    else if (e.key === '-') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); }
    else if (e.key === '0') { e.preventDefault(); setZoom(fitWidth.classList.contains('hidden') ? 'scale' : 'width', 1); }
  });
  // MARK: finding

  /// The search strip over the content's top right (⌘F, the header's
  /// button), as the terminal's: the text, the count, the previous and
  /// the next match (⇧↩ and ↩), Esc closes it. Every match is marked,
  /// the one reached brighter; a capital in the text makes the search
  /// mind the case. What searches is the content's own `finder`: a
  /// text's, a Markdown page's and a web page's elements (the last in
  /// its frame's document, once it is loaded), a PDF's pages (all of
  /// them, drawn or not). A picture and a recording have none, and no
  /// strip.
  let finder = null;
  let strip = null;      // the strip up: its box, field and count
  let reached = -1;      // the match reached, among the finder's
  let anchor = null;     // its place in the content: where a longer text is looked for from
  let finding = 0;       // which search the answer on its way belongs to

  /// The content on screen is another: what was found in the old one
  /// is let go, and a strip that is up searches the new one, the reader
  /// left where they are.
  function setFinder(f) {
    if (finder) finder.dispose();
    finder = f;
    reached = -1;
    findButton.classList.toggle('hidden', !f);
    if (strip) search(false);
  }

  function showCount() {
    if (!strip) return;
    const n = finder ? finder.at.length : 0;
    strip.count.textContent = n ? `${reached + 1}/${n}` : strip.input.value ? t('No match') : '';
  }

  /// Search for the strip's text. The match reached is the first at or
  /// after the one before (a text typed on stays at its match), or the
  /// first from the tab's top down; `move` brings it into view.
  async function search(move) {
    const mine = ++finding;
    const q = strip ? strip.input.value : '';
    const f = finder;
    if (!f || !q) { if (f) f.clear(); reached = -1; showCount(); return; }
    // A PDF's pages are read first, which takes a while for many.
    const slow = setTimeout(() => { if (mine === finding && strip) strip.count.textContent = '…'; }, 250);
    let latest = false;
    try { latest = await f.find(q); } catch { latest = true; }
    clearTimeout(slow);
    if (mine !== finding || f !== finder || !strip || !latest) return;
    const n = f.at.length;
    if (!n) { reached = -1; showCount(); return; }
    if (anchor === null) reached = f.nearest();
    else { reached = firstThat(n, i => f.at[i] >= anchor); if (reached === n) reached = 0; }
    anchor = f.at[reached];
    f.mark(reached, move);
    showCount();
  }

  /// The next match (`dir` 1) or the previous, round the ends.
  function step(dir) {
    const n = finder ? finder.at.length : 0;
    if (!n) return;
    reached = (reached + dir + n) % n;
    anchor = finder.at[reached];
    finder.mark(reached, true);
    showCount();
  }

  function openFind() {
    if (strip) { strip.input.focus(); strip.input.select(); return; }
    if (!finder) return;
    const input = el('input.text', { type: 'text', placeholder: t('Find'), spellcheck: false, autocomplete: 'off' });
    const count = el('span.count');
    input.oninput = () => search(true);
    input.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? -1 : 1); }
    };
    const box = el('div.search', { onmousedown: e => { if (e.target !== input) e.preventDefault(); } },
      icon('search'), input, count,
      el('button.borderless', { title: t('The previous match (⇧↩)'), onclick: () => step(-1) }, icon('chevronup')),
      el('button.borderless', { title: t('The next match (↩)'), onclick: () => step(1) }, icon('chevrondown')),
      el('button.borderless', { title: t('Close (Esc)'), onclick: () => closeFind() }, icon('close')));
    strip = { box, input, count };
    anchor = null;
    root.append(box);
    input.focus();
  }

  /// `quiet`: the tab is going, the keyboard is not the content's to take.
  function closeFind(quiet = false) {
    if (!strip) return;
    finding++;
    strip.box.remove();
    strip = null;
    reached = -1;
    if (finder) finder.clear();
    if (!quiet) body.focus({ preventScroll: true });
  }

  // MARK: loading

  /// Read the file and show it. `again`: read for a change, the
  /// content on screen staying there until the new one is drawn where
  /// the reader was.
  async function load(again = false) {
    const mine = ++token;
    land();
    const at = again && got ? where() : null;
    if (!at) {
      letGo();
      got = null;
      for (const b of [wrapButton, colourButton, sourceButton, fitWidth, fitHeight, twoPages, zoomOut, zoomIn, percent]) b.classList.add('hidden');
      status.textContent = fmtBytes(size);
      message(t('Reading {name}…', { name }));
    }
    // The version read, asked for before the bytes are: one written
    // while they come over is another change, read again. Read for a
    // change, the bytes wait for it, so the size shown is the new one.
    const stamped = invoke('files_stamp', { source, path }).catch(() => null);
    const stamp = now => { if (mine !== token) return; seen = now && now.stamp; if (now) size = now.size; };
    reading = mine;
    if (!at) stamped.then(stamp);
    try { await readAfter(mine, at, stamped, stamp); } finally { if (reading === mine) reading = 0; }
  }

  async function readAfter(mine, at, stamped, stamp) {
    if (at) {
      stamp(await stamped);
      if (mine !== token) return;
      const old = body;
      body = makeBody();
      body.classList.add('next');
      body.style.top = `${old.offsetTop}px`;
      root.append(body);
      swap = { old, focused: document.activeElement === old };
    }
    await readAndShow(mine);
    if (!at) return;
    // Whatever came of it (the new content, or why there is none) takes
    // the old one's place.
    if (mine !== token) return;
    if (got && got.mine === mine) await goTo(at, mine);
    if (mine === token) land();
  }

  async function readAndShow(mine) {
    let kind = kindOf(name);
    const limit = LIMITS[kind || 'text'];
    // A PDF, a picture or a recording cut short is no use: refuse it before it comes.
    // (A file opened from a terminal's text comes without a size.)
    if (kind && kind !== 'markdown' && kind !== 'html' && size != null && size > limit) { tooBig(limit); return; }
    const read = async n => {
      try { const b = await invoke('files_read', { source, path, limit: n }); return mine === token ? new Uint8Array(b) : null; }
      catch (e) { if (mine === token) message(String(e), true); return null; }
    };
    // A file whose name says nothing is looked at first: one that is not
    // text (an archive, a disk image) is not read to the text's limit
    // only to say so, which a click through the rows did for each.
    if (kind === null && (size == null || size > SNIFF)) {
      const head = await read(SNIFF);
      if (!head) return;
      const pdf = head.length > 5 && String.fromCharCode(...head.subarray(0, 5)) === '%PDF-';
      if (!pdf && !looksLikeText(head.subarray(0, SNIFF))) {
        got = { bytes: head.subarray(0, SNIFF), kind: 'binary', truncated: false, limit, mine };
        await show();
        return;
      }
    }
    let bytes = await read(limit);
    if (!bytes) return;
    const truncated = bytes.length > limit;
    if (truncated) bytes = bytes.subarray(0, limit);
    if (bytes.length > 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-') kind = 'pdf';
    if (kind === null) kind = looksLikeText(bytes) ? 'text' : 'binary';
    got = { bytes, kind, truncated, limit, mine };
    await show();
  }

  // MARK: following the file

  /// How often the file is asked about while the tab is on screen: here
  /// a look at its inode, a host a command through its master or session.
  const FOLLOW_EVERY = source.kind === 'local' ? 1000 : 2500;
  let seen = null;      // the version on screen
  let changed = null;   // a newer one, seen once
  let swap = null;      // the box being replaced, while its successor is drawn
  let reading = 0;      // the load under way, which a change waits for
  let disposed = false;
  let followTimer = null;

  /// The reader's place in `box`: its scroll, a recording's time.
  function where(box = body) {
    const player = box.querySelector('video, audio');
    return { top: box.scrollTop, left: box.scrollLeft, time: player ? player.currentTime : 0 };
  }

  /// Scroll the new box to where the old one is, as far as its content
  /// allows: text comes in pieces and a PDF's pages draw once in view,
  /// so it is tried each frame until it holds and what is in view is
  /// drawn, for a second and a half at most. The old box is read each
  /// time: the reader may scroll it while the new one is drawn.
  async function goTo(at, mine) {
    const until = performance.now() + 1500;
    let held = 0;
    for (;;) {
      if (swap) at = where(swap.old);
      body.scrollTop = at.top;
      body.scrollLeft = at.left;
      held = Math.abs(body.scrollTop - at.top) < 2 && Math.abs(body.scrollLeft - at.left) < 2 ? held + 1 : 0;
      // Two frames for the pages' watcher to say which are in view.
      if (held > 2 && (!got.drawn || got.drawn())) break;
      if (mine !== token || performance.now() > until) break;
      await new Promise(r => requestAnimationFrame(r));
    }
    const player = body.querySelector('video, audio');
    if (player && at.time) {
      if (player.readyState >= 1) player.currentTime = at.time;
      else player.addEventListener('loadedmetadata', () => { player.currentTime = at.time; }, { once: true });
    }
  }

  /// The new box takes the old one's place.
  function land() {
    if (!swap) return;
    swap.old.remove();
    body.classList.remove('next');
    body.style.top = '';
    if (swap.focused) body.focus({ preventScroll: true });
    swap = null;
  }

  /// A change is read once it is seen twice the same: a file being
  /// written (a PDF out of LaTeX) is not read half done. A file gone
  /// for a moment (replaced by a rename) is no change.
  async function follow() {
    followTimer = null;
    if (disposed) return;
    if (!document.hidden && root.isConnected && body.offsetParent && !swap && !reading) {
      const mine = token;
      const now = await invoke('files_stamp', { source, path }).catch(() => null);
      if (disposed) return;
      if (mine === token && now && now.stamp !== seen) {
        if (changed === now.stamp) { changed = null; await load(true); }
        else changed = now.stamp;
      } else changed = null;
    }
    if (!disposed) followTimer = setTimeout(follow, FOLLOW_EVERY);
  }

  /// What `got` is, on screen.
  async function show() {
    const { bytes, kind, truncated, limit, mine } = got;
    letGo();
    const cut = truncated ? el('div.note', icon('info'), size == null ? t('Only the first {limit} are shown.', { limit: fmtBytes(limit) }) : t('Only the first {limit} of {size} are shown.', { limit: fmtBytes(limit), size: fmtBytes(size) })) : null;
    clear(body);
    // The text's buttons: shown again by what has a use for them.
    for (const b of [wrapButton, colourButton]) b.classList.add('hidden');
    const asSource = showSource && (kind === 'markdown' || kind === 'html');
    zoomControls(asSource ? 'text' : kind);
    try {
      if (asSource) { await text(bytes, cut, kind === 'markdown' ? 'markdown' : 'xml', mine); return; }
      switch (kind) {
        case 'text':
          if (!bytes.length) { message(t('{name} is empty.', { name })); break; }
          await text(bytes, cut, languageOf(name, path, bytes), mine);
          break;
        case 'markdown': {
          sourceButton.classList.remove('hidden');
          const { marked } = await import('./vendor/marked.esm.js');
          if (mine !== token) return;
          const html = marked.parse(asText(bytes), { gfm: true, async: false });
          const md = el('div.md', markdownToDom(html));
          append(body, [cut, md]);
          scaled(md);
          setFinder(domFinder(md, body, () => search(false)));
          await colourFences(md, mine);
          break;
        }
        case 'html': {
          // In a frame that runs nothing of the file (`webPage`); a
          // link to a place in the page goes there (`framedPage`).
          sourceButton.classList.remove('hidden');
          const page = webPage(asText(bytes), name, from => { if (web === page) followed(from); });
          web = page;
          append(body, [cut, page]);
          page.finder(() => search(false)).then(f => {
            // Another content may be on screen by the time it is loaded.
            if (f && page.isConnected && !finder) setFinder(f); else if (f) f.dispose();
          });
          break;
        }
        case 'image': {
          const img = el('img', { src: blobUrl(bytes, IMAGE[extOf(name)]), alt: name, onload: () => { status.textContent = `${fmtBytes(size)} · ${img.naturalWidth}×${img.naturalHeight}`; fitted(img, img.naturalWidth, img.naturalHeight); } });
          body.append(el('div.picture', img));
          break;
        }
        case 'video':
        case 'audio': {
          const player = el(kind, { controls: true, playsInline: true, preload: 'metadata', src: blobUrl(bytes, MEDIA[extOf(name)]),
            onerror: () => { if (mine === token) message(t('{name} cannot be played here: the system has no decoder for it.', { name }), true); },
            onloadedmetadata: () => {
              const d = player.duration;
              status.textContent = `${fmtBytes(size)} · ${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, '0')}${kind === 'video' ? ` · ${player.videoWidth}×${player.videoHeight}` : ''}`;
              if (kind === 'video') fitted(player, player.videoWidth, player.videoHeight);
            } });
          body.append(el('div.picture', player));
          break;
        }
        case 'pdf':
          await showPdf(bytes, mine);
          break;
        default:
          message(t('{name} is not a text file ({size}); there is no preview for it.', { name, size: fmtBytes(size) }));
      }
    } catch (e) {
      if (mine === token) message(t('Could not show {name}: {why}', { name, why: String(e && e.message || e) }), true);
    }
  }

  /// The text as it is, then coloured as `language` when it has one
  /// and is not too long for that: the words come first, the colours
  /// when the grammar has read them.
  async function text(bytes, cut, language, mine) {
    wrapButton.classList.remove('hidden');
    const code = asText(bytes);
    const pre = el('pre.text', { class: wrap ? 'wrap' : '' });
    // Numbered when the lines are not too many for an element each.
    let lines = 1;
    for (let i = code.indexOf('\n'); i !== -1 && lines <= NUMBERED_LIMIT; i = code.indexOf('\n', i + 1)) lines++;
    const numbered = lines <= NUMBERED_LIMIT;
    if (numbered) { pre.classList.add('numbered'); pre.style.setProperty('--digits', String(lines).length); }
    append(body, [cut, pre]);
    scaled(pre);
    if (numbered) fill(pre, plainLines(code), LINES_AT_ONCE, mine);
    else fill(pre, plainSlices(code), 1, mine);
    setFinder(domFinder(pre, body, () => search(false)));
    if (!language || bytes.length > HIGHLIGHT_LIMIT) return;
    colourButton.classList.remove('hidden');
    if (!colour) return;
    const hljs = await highlighter(language);
    if (mine !== token || !hljs || !pre.isConnected) return;
    const coloured = highlighted(hljs, code, language);
    if (numbered) fill(pre, linesOf(coloured), LINES_AT_ONCE, mine);
    else { filling++; pre.replaceChildren(coloured); }
  }

  /// Put `pieces` (lines, or slices of a text too long to number) into
  /// `pre`, `each` at a time, between which the page goes on answering.
  /// They take the place of what is there already, one for one: the
  /// coloured lines come over the plain ones, so nothing moves under the
  /// reader. A newer fill, or another file, stops this one.
  let filling = 0;
  function fill(pre, pieces, each, mine) {
    const id = ++filling;
    let at = 0;
    const step = () => {
      if (id !== filling || mine !== token) return;
      const more = document.createDocumentFragment();
      for (let n = 0; n < each; n++) {
        const { value, done } = pieces.next();
        if (done) {
          pre.append(more);
          while (pre.childNodes.length > at) pre.lastChild.remove();
          return;
        }
        const old = pre.childNodes[at];
        if (old) old.replaceWith(value); else more.append(value);
        at++;
      }
      pre.append(more);
      setTimeout(step, 0);
    };
    step();
  }

  /// A Markdown page's fenced code, coloured as the fence says.
  async function colourFences(md, mine) {
    const blocks = [...md.querySelectorAll('pre > code[class^="language-"]')]
      .map(code => { const fence = code.className.slice('language-'.length).toLowerCase(); return { code, language: fence in FENCE_ALIAS ? FENCE_ALIAS[fence] : fence }; })
      .filter(b => b.language && b.code.textContent.length <= HIGHLIGHT_LIMIT);
    if (!blocks.length) return;
    colourButton.classList.remove('hidden');
    if (!colour) return;
    for (const { code, language } of blocks) {
      const source = code.textContent;
      const hljs = await highlighter(language);
      if (mine !== token) return;
      if (hljs) clear(code).append(highlighted(hljs, source, language));
    }
  }

  /// Text and Markdown: the scale is the letters' size.
  function scaled(node) {
    relayout = () => { node.style.zoom = zoom.scale; showScale(zoom.scale); };
    relayout.scale = () => zoom.scale;
    relayout();
  }

  /// A picture or a video of `w`×`h`: as wide or as tall as the tab (the
  /// padding left out), or at a scale of its own size.
  function fitted(media, w, h) {
    const picture = media.parentElement;
    relayout = () => {
      picture.classList.toggle('tall', zoom.mode === 'height');
      media.style.width = zoom.mode === 'width' ? '100%' : zoom.mode === 'height' ? 'auto' : `${Math.round(w * zoom.scale)}px`;
      media.style.height = zoom.mode === 'height' ? '100%' : 'auto';
      showScale(relayout.scale());
    };
    relayout.scale = () => media.getBoundingClientRect().width / w || 1;
    relayout();
    new ResizeObserver(() => { if (zoom.mode !== 'scale') showScale(relayout.scale()); }).observe(media);
  }

  /// The pages in reading order, one under the other or two by two side
  /// by side (`spread`), each as wide as the tab (half of it, two by
  /// two), or as tall as it, or at a scale of its own size; fitted to the
  /// height, they are still one or two to a row, not as many as fit
  /// across. Each is drawn when it scrolls into view and drawn
  /// again at a new size; one scrolled far away lets its picture go.
  /// Over the picture lie the page's words (pdf.js's text layer), see-
  /// through, where it draws them and as big: what a selection takes.
  async function showPdf(bytes, mine) {
    const pdfjs = await import('./vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
    // A copy: pdf.js hands the buffer to its worker, and `got` keeps the bytes for a second look.
    // The document is let go through its loading task: this pdf.js has no
    // `destroy` on the document, and the TypeError that calling it threw
    // when the tab closed left the tab's button behind.
    const loading = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const doc = await loading.promise;
    if (mine !== token) { loading.destroy(); return; }
    const first = await doc.getPage(1);
    if (mine !== token) { loading.destroy(); return; }
    const vp = first.getViewport({ scale: 1 });
    const pages = [];
    const sheet = el('div.sheet');
    for (let i = 1; i <= doc.numPages; i++) {
      const p = { index: i, page: i === 1 ? first : null, w: vp.width, h: vp.height, box: el('div.page'), drawnAt: 0, ratio: 0, visible: false, task: null, canvas: null, words: null, worded: false, found: [] };
      pages.push(p);
      sheet.append(p.box);
    }
    // The page at the tab's top, in the bar: a title on each page put
    // the system's tooltip over the text wherever the pointer rested.
    const sized = `${fmtBytes(size)} · `;
    let counting = 0;
    // The page at a point (client coordinates), by its index: the first
    // whose foot is below it, or the one beside it two by two when the
    // point is past its right edge.
    const under = (x, y) => {
      let i = pages.length - 1;
      for (let lo = 0, hi = pages.length - 1; lo <= hi;) {
        const mid = (lo + hi) >> 1;
        if (pages[mid].box.getBoundingClientRect().bottom > y) { i = mid; hi = mid - 1; } else lo = mid + 1;
      }
      if (spread && i % 2 === 0 && pages[i + 1] && x > pages[i].box.getBoundingClientRect().right) i++;
      return i;
    };
    // The page at the tab's top.
    const atTop = () => under(-Infinity, body.getBoundingClientRect().top + 8);
    const count = () => {
      counting = 0;
      if (mine !== token) return;
      const n = atTop() + 1;
      status.textContent = sized + (doc.numPages === 1 ? t('1 page') : t('Page {n} of {total}', { n, total: doc.numPages }));
    };
    const counter = body;
    const recount = () => { if (!counting) counting = requestAnimationFrame(count); };
    counter.addEventListener('scroll', recount, { passive: true });
    status.textContent = sized + (doc.numPages === 1 ? t('1 page') : t('{n} pages', { n: doc.numPages }));
    body.append(sheet);
    // A page's width on screen; the sheet's padding and the gap between
    // pages are what fitting leaves out.
    const widthOf = p => {
      if (zoom.mode === 'width') return Math.max(50, spread ? Math.floor((body.clientWidth - 52) / 2) : body.clientWidth - 40);
      if (zoom.mode === 'height') return Math.max(50, Math.round((body.clientHeight - 40) * p.w / p.h));
      return Math.min(PAGE_WIDTH_MAX, Math.round(p.w * zoom.scale));
    };
    const heightOf = (p, w) => Math.round(w * p.h / p.w);
    // The words follow the page's size through `--total-scale-factor`
    // (CSS pixels to a point), so they are laid out once; the picture is
    // as big as the box (app.css), so a zoom stretches the one there
    // until the new one is drawn.
    const place = p => { const w = widthOf(p); p.box.style.width = `${w}px`; p.box.style.height = `${heightOf(p, w)}px`; p.box.style.setProperty('--total-scale-factor', w / p.w); return w; };
    let laidFor = ''; // the tab's size the pages were laid out for
    const layout = () => { laidFor = `${body.clientWidth}x${body.clientHeight}`; sheet.classList.toggle('two', spread); for (const p of pages) place(p); showScale(widthOf(pages[0]) / pages[0].w); };
    // A page read for the first time may be of another size than the first.
    const pageOf = async p => {
      if (!p.page) {
        p.page = await doc.getPage(p.index);
        const v = p.page.getViewport({ scale: 1 });
        if (v.width !== p.w || v.height !== p.h) { p.w = v.width; p.h = v.height; place(p); }
      }
      return p.page;
    };
    // The picture has the box's size in the display's own pixels, to the
    // pixel: one a pixel narrower (the viewport's width rounded down, as
    // it was at most sizes) was stretched to the box, every letter
    // smeared across its neighbours, and the text read grainy. The ratio
    // is the display's, not the two the Console tells its terminals on a
    // one-to-one display: twice the pixels to draw, for the compositor to
    // scale back down.
    const draw = async p => {
      if (p.drawnAt === widthOf(p) && p.ratio === realDpr()) return;
      if (p.task) { p.task.cancel(); p.task = null; }
      await pageOf(p);
      if (mine !== token || !p.visible) return;
      const w = widthOf(p), ratio = realDpr();
      const width = Math.round(w * ratio), height = Math.round(heightOf(p, w) * ratio);
      const viewport = p.page.getViewport({ scale: width / p.w });
      const canvas = el('canvas', { width, height });
      const task = p.page.render({ canvasContext: canvas.getContext('2d'), viewport });
      p.task = task;
      try { await task.promise; } catch { return; } // cancelled: another draw is on its way
      if (p.task !== task) return;
      p.task = null;
      if (p.canvas) p.canvas.replaceWith(canvas); else p.box.prepend(canvas);
      p.canvas = canvas;
      p.drawnAt = w;
      p.ratio = ratio;
      if (!p.words) { words(p); links(p); }
    };
    // While the reader zooms (the wheel, a pinch, a window being sized)
    // the pages are laid out at once, their pictures stretched, and
    // drawn at the new size once it pauses: drawn at every step, each
    // drawing given up for the next, the pages lagged and jumped.
    let settling = 0;
    const settle = () => { clearTimeout(settling); settling = setTimeout(() => { settling = 0; for (const p of pages) if (p.visible) draw(p); }, SETTLE); };
    // Moved to a display of another pixel ratio, the pages are drawn for it.
    let ratioQuery = null;
    const watchRatio = () => {
      if (ratioQuery) ratioQuery.removeEventListener('change', ratioChanged);
      ratioQuery = matchMedia(`(resolution: ${realDpr()}dppx)`);
      ratioQuery.addEventListener('change', ratioChanged);
    };
    function ratioChanged() { watchRatio(); for (const p of pages) if (p.visible) draw(p); }
    watchRatio();
    // The text a page draws, as pdf.js's viewer lays it out: a span per
    // run of letters at its place, in a font of its height stretched to
    // its width, the colour transparent. The end, an empty block after
    // the words, is what a drag over the gaps between them lands on (see
    // `selecting`).
    const ends = new Map(); // a page's words → their end
    const words = p => {
      const layer = el('div.textLayer');
      const end = el('div.endOfContent');
      p.words = new pdfjs.TextLayer({ textContentSource: p.page.streamTextContent(), container: layer, viewport: p.page.getViewport({ scale: widthOf(p) / p.w }) });
      p.box.append(layer);
      const made = p.words;
      made.render().then(() => { if (!layer.isConnected || p.words !== made) return; layer.append(end); ends.set(layer, end); p.worded = true; markPage(p); }, () => {});
    };
    // The page's links (its Link annotations), over the words: one to the
    // web opens in the browser, as a Markdown page's does; one into the
    // document takes the tab to the place it names, and the back button
    // (⌘←) takes it back to the link. Nothing else a PDF can ask for on
    // a click (a script, a form, a file) is done.
    // The link under the pointer is marked, every piece of it (a link
    // over two lines is two boxes), and says where it goes in a tip of
    // the page's own, both from the pointer's moves: WebKit's :hover and
    // the system's tooltip for a title lagged, the mark and the tip
    // staying on a link the pointer had left for the next.
    // The tip is the document's, over every tab, so it is taken away by
    // whatever the document hears, not by the sheet alone: a move
    // anywhere off a link, a press, a key, the pointer out of the window
    // or the window let go of. Heard by the sheet alone it stayed on
    // screen, over the other tabs too, when the pointer went where the
    // sheet heard nothing: the window put away from over a link, the tab
    // changed with a key, and the pages of a file read again for a
    // change, which stay on screen until the new ones are drawn, a tip
    // shown from them nobody took away. Pages let go of (`gone`) or put
    // away show none.
    let labels = null;
    const labelOf = i => { if (!labels) labels = doc.getPageLabels().catch(() => null); return labels.then(l => l && l[i - 1] && l[i - 1] !== String(i) ? l[i - 1] : null); };
    const tip = el('div.linktip');
    let hot = null;
    let gone = false;
    const hover = (link, e) => {
      if (link && (gone || !sheet.offsetParent)) link = null;
      if (link !== hot) {
        if (hot) for (const a of hot.boxes) a.classList.remove('hot');
        hot = link;
        if (!link) { tip.remove(); return; }
        for (const a of link.boxes) a.classList.add('hot');
        tip.textContent = link.tip;
        document.body.append(tip);
      }
      if (!link) return;
      tip.style.left = `${Math.max(4, Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 4))}px`;
      tip.style.top = `${e.clientY + 20 + tip.offsetHeight > window.innerHeight ? e.clientY - tip.offsetHeight - 8 : e.clientY + 20}px`;
    };
    const unhover = () => hover(null);
    const tipWatch = new AbortController();
    const watched = { signal: tipWatch.signal, passive: true };
    document.addEventListener('pointermove', e => {
      const a = !e.buttons && e.target.closest ? e.target.closest('.links a') : null;
      hover(a && sheet.contains(a) ? a.link : null, e);
    }, watched);
    document.addEventListener('pointerout', e => { if (!e.relatedTarget) unhover(); }, watched);
    document.addEventListener('pointerdown', unhover, { ...watched, capture: true });
    document.addEventListener('keydown', unhover, { ...watched, capture: true });
    document.addEventListener('visibilitychange', unhover, watched);
    window.addEventListener('blur', unhover, watched);
    const scroller = body;
    scroller.addEventListener('scroll', unhover, watched);
    const links = async p => {
      const layer = el('div.links');
      p.box.append(layer);
      let found;
      try { found = await p.page.getAnnotations({ intent: 'display' }); } catch { return; }
      const made = await Promise.all(found.filter(a => a.subtype === 'Link').map(async a => {
        if (a.url && linkOk(a.url)) return { a, title: a.url, go: () => invoke('open_url', { url: a.url }).catch(() => {}) };
        if (a.action === 'GoBack') return { a, title: backButton.title, go: () => go(-1) };
        const at = a.dest ? await target(a.dest) : named(a.action, p);
        if (!at) return null;
        const label = await labelOf(at.p.index);
        const title = label ? t('Go to page {label} ({n} of {total})', { label, n: at.p.index, total: doc.numPages }) : t('Go to page {n} of {total}', { n: at.p.index, total: doc.numPages });
        return { a, title, go: () => jump(at) };
      }));
      if (!layer.isConnected) return;
      const vp = p.page.getViewport({ scale: 1 });
      for (const { a, title, go } of made.filter(Boolean)) {
        const link = { tip: title, boxes: [] };
        for (const r of linkRects(a)) {
          const [x1, y1] = vp.convertToViewportPoint(r[0], r[1]);
          const [x2, y2] = vp.convertToViewportPoint(r[2], r[3]);
          const box = [Math.min(x1, x2) / vp.width, Math.min(y1, y2) / vp.height, Math.abs(x2 - x1) / vp.width, Math.abs(y2 - y1) / vp.height].map(v => `${(v * 100).toFixed(3)}%`);
          const b = el('a', { style: `left:${box[0]};top:${box[1]};width:${box[2]};height:${box[3]}`, onclick: e => { e.preventDefault(); unhover(); go(); } });
          b.setAttribute('aria-label', title);
          b.link = link;
          link.boxes.push(b);
          layer.append(b);
        }
      }
    };
    /// Where a link into the document goes: its page, and the point on it
    /// the destination names (null for the page's top or left), or null.
    const target = async dest => {
      try {
        const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
        if (!Array.isArray(explicit)) return null;
        const [ref, kind, ...args] = explicit;
        const index = Number.isInteger(ref) ? ref : ref && typeof ref === 'object' ? await doc.getPageIndex(ref) : -1;
        if (!pages[index]) return null;
        let x = null, y = null;
        switch (kind && kind.name) {
          case 'XYZ': [x, y] = args; break;
          case 'FitH': case 'FitBH': [y] = args; break;
          case 'FitV': case 'FitBV': [x] = args; break;
          case 'FitR': x = args[0]; y = args[3]; break;
        }
        return { p: pages[index], x: x ?? null, y: y ?? null };
      } catch { return null; }
    };
    /// The page a named action goes to, from the link's page.
    const named = (action, from) => {
      const i = { FirstPage: 0, LastPage: pages.length - 1, NextPage: from.index, PrevPage: from.index - 2 }[action];
      return i !== undefined && pages[i] ? { p: pages[i], x: null, y: null } : null;
    };
    /// Scroll the page's point to the tab's top left (a coordinate left
    /// out stays where it is: the page's top, the scroll across), and
    /// remember where the tab was.
    const jump = async ({ p, x, y }) => {
      const page = await pageOf(p);
      if (mine !== token) return;
      const vp = page.getViewport({ scale: 1 });
      const [vx, vy] = vp.convertToViewportPoint(x ?? vp.viewBox[0], y ?? vp.viewBox[3]);
      const scale = widthOf(p) / p.w;
      const b = body.getBoundingClientRect(), r = p.box.getBoundingClientRect();
      followed(placeNow());
      body.scrollTo({
        top: body.scrollTop + r.top - b.top + (y == null ? 0 : vy * scale) - 12,
        left: x == null ? body.scrollLeft : body.scrollLeft + r.left - b.left + vx * scale - 12,
      });
    };
    const unlay = p => {
      if (hot && p.box.contains(hot.boxes[0])) unhover();
      if (p.words) p.words.cancel();
      const layer = p.box.querySelector('.textLayer');
      if (layer) ends.delete(layer);
      clear(p.box);
      p.words = null;
      p.worded = false;
      markPage(p);
      p.canvas = null;
      p.drawnAt = 0;
      p.ratio = 0;
    };
    selecting(sheet, ends);
    // The search (see `openFind`). Every page's text is asked of pdf.js
    // once, drawn or not: the runs of letters as the page's words are
    // laid out from (the same list, so a match's run is the words'
    // span of that number), a line's end read as a space, so words over
    // two lines are found. A match is marked on a page whose words are
    // laid out, and marked again when they come back into view; the
    // one reached is scrolled to by where its run is on the page, laid
    // out or not.
    const marks = marker();
    const PAGE = 2 ** 32; // a match's place: its page's number times this, and where it begins in the page's text
    let hits = [];        // the places, in reading order
    let length = 0;       // a match's: the text looked for
    let hit = -1;         // the one reached
    let looking = 0;
    const textOf = p => p.text || (p.text = (async () => {
      const out = { text: '', starts: [], items: [] };
      try {
        const page = await pageOf(p);
        const content = await page.getTextContent();
        const parts = [];
        let len = 0;
        for (const item of content.items) {
          if (item.str === undefined) continue;
          out.starts.push(len);
          out.items.push(item);
          parts.push(item.str);
          len += item.str.length;
          if (item.hasEOL && !/\s$/.test(item.str)) { parts.push(' '); len++; }
        }
        out.text = parts.join('');
      } catch { /* a page that cannot be read has no text */ }
      p.read = out;
      return out;
    })());
    const pageOfHit = i => pages[Math.floor(hits[i] / PAGE)];
    /// A match's range in its page's words, when they are laid out as
    /// the text was read.
    const rangeOn = (p, i) => {
      const from = hits[i] % PAGE, to = from + length;
      const { starts, items } = p.read;
      const divs = p.words.textDivs, strs = p.words.textContentItemsStr;
      const end = (pos, k) => {
        const node = divs[k] && divs[k].firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE || strs[k] !== items[k].str) return null;
        return [node, Math.min(pos - starts[k], node.data.length)];
      };
      const a = end(from, lastAt(starts, from)), b = end(to, lastAt(starts, to - 1));
      if (!a || !b) return null;
      const r = document.createRange();
      r.setStart(...a);
      r.setEnd(...b);
      return r;
    };
    /// A page's matches marked, when its words are laid out (the first
    /// MARK_MAX of a page with more), and taken away when they are not.
    function markPage(p) {
      for (const r of p.found) marks.drop(r);
      p.found = [];
      const here = hit >= 0 && pageOfHit(hit) === p;
      if (here) marks.now(null);
      if (!p.worded || !p.read || !HL || !hits.length) return;
      const from = firstThat(hits.length, i => hits[i] >= (p.index - 1) * PAGE);
      const to = Math.min(firstThat(hits.length, i => hits[i] >= p.index * PAGE), from + MARK_MAX);
      for (let i = from; i < to; i++) {
        const r = rangeOn(p, i);
        if (r) { p.found.push(r); marks.add(r); }
      }
      if (here) marks.now(rangeOn(p, hit));
    }
    const pdfFinder = { at: hits };
    pdfFinder.find = async q => {
      const me = ++looking;
      const re = findPattern(q);
      const out = [];
      for (const p of pages) {
        const { text } = await textOf(p);
        if (me !== looking || mine !== token) return false;
        re.lastIndex = 0;
        for (let m; (m = re.exec(text));) out.push((p.index - 1) * PAGE + m.index);
      }
      hits = out;
      length = q.length;
      hit = -1;
      marks.now(null);
      pdfFinder.at = out;
      for (const p of pages) if (p.worded || p.found.length) markPage(p);
      return true;
    };
    /// The first match on the page at the tab's top or after it.
    pdfFinder.nearest = () => { const i = firstThat(hits.length, k => hits[k] >= atTop() * PAGE); return i < hits.length ? i : 0; };
    pdfFinder.mark = (i, move) => {
      if (!(i in hits)) return;
      hit = i;
      const p = pageOfHit(i), from = hits[i] % PAGE;
      marks.now(HL && p.worded ? rangeOn(p, i) : null);
      if (!move || !p.page) return;
      // Where the run begins on its page, and how far along it the match is.
      const { starts, items } = p.read;
      const k = lastAt(starts, from), item = items[k];
      const vp = p.page.getViewport({ scale: 1 });
      const tr = item.transform;
      const along = item.str.length && !tr[1] ? item.width * (from - starts[k]) / item.str.length : 0;
      const [vx, vy] = vp.convertToViewportPoint(tr[4] + along, tr[5] + (item.height || 0));
      const r = p.box.getBoundingClientRect(), b = body.getBoundingClientRect();
      const x = r.left + vx / vp.width * r.width, y = r.top + vy / vp.height * r.height;
      if (y < b.top + 48 || y > b.bottom - 48) body.scrollTop += y - b.top - body.clientHeight / 3;
      if (x < b.left + 16 || x > b.right - 80) body.scrollLeft += x - b.left - body.clientWidth / 3;
    };
    pdfFinder.clear = () => { looking++; hits = []; hit = -1; pdfFinder.at = hits; marks.clear(); for (const p of pages) p.found = []; };
    pdfFinder.dispose = pdfFinder.clear;
    // A tab put away (display: none) has no size: its pages keep the
    // size and the pictures they had, rather than being laid out 50
    // pixels wide (8%) and let go, and drawn that way for a moment when
    // the tab came back. Back, or first shown when it was opened behind
    // another tab, it is laid out at once, before the pages in view are
    // drawn, and the watcher looks at every page afresh.
    const away = () => !body.clientWidth;
    let wasAway = false;
    const watcher = new IntersectionObserver(entries => {
      if (away()) return;
      for (const e of entries) {
        const p = pages.find(x => x.box === e.target);
        if (!p) continue;
        p.visible = e.isIntersecting;
        if (p.visible) { if (!settling) draw(p); }
        else if (p.drawnAt) unlay(p);
      }
    }, { root: body, rootMargin: '400px 0px' });
    const sizer = new ResizeObserver(() => {
      if (away()) { wasAway = true; unhover(); return; }
      if (wasAway) {
        wasAway = false;
        layout();
        for (const p of pages) { watcher.unobserve(p.box); watcher.observe(p.box); }
        return;
      }
      if (zoom.mode !== 'scale' && `${body.clientWidth}x${body.clientHeight}` !== laidFor) relayout();
    });
    // Laid out anew (a zoom, the pages two by two or one under the
    // other, the tab sized), the point `at` stays where it is on its
    // page: the one under the pointer for the wheel and a pinch, the
    // tab's top otherwise, as far down its page as it was (the scroll
    // left as it was put the reader pages away, at the end once the
    // sheet was half as long). A zoom that goes on at the same point,
    // nothing scrolled in between, keeps the place it took first: taken
    // again each frame, the scroll's rounding to a whole pixel carried
    // the page away from under the pointer as the fingers went on.
    let anchor = null;
    relayout = at => {
      for (const p of pages) if (p.task) { p.task.cancel(); p.task = null; }
      const b = body.getBoundingClientRect();
      const x = at ? at.x : b.left, y = at ? at.y : b.top;
      let i, fx, fy;
      if (at && anchor && anchor.x === x && anchor.y === y && anchor.top === body.scrollTop && anchor.left === body.scrollLeft) ({ i, fx, fy } = anchor);
      else {
        i = at ? under(x, y) : atTop();
        const before = pages[i].box.getBoundingClientRect();
        fx = before.width ? (x - before.left) / before.width : 0;
        fy = before.height ? (y - before.top) / before.height : 0;
      }
      layout();
      const after = pages[i].box.getBoundingClientRect();
      body.scrollTop += after.top + fy * after.height - y;
      if (at) body.scrollLeft += after.left + fx * after.width - x;
      anchor = at ? { x, y, i, fx, fy, top: body.scrollTop, left: body.scrollLeft } : null;
      settle();
    };
    relayout.scale = () => widthOf(pages[0]) / pages[0].w;
    got.drawn = () => pages.some(p => p.visible) && pages.every(p => !p.visible || p.drawnAt);
    layout();
    wasAway = away();
    sizer.observe(body);
    for (const p of pages) watcher.observe(p.box);
    setFinder(pdfFinder);
    release = () => { gone = true; unhover(); tipWatch.abort(); counter.removeEventListener('scroll', recount); cancelAnimationFrame(counting); watcher.disconnect(); sizer.disconnect(); clearTimeout(settling); ratioQuery.removeEventListener('change', ratioChanged); selectionWatch.abort(); for (const p of pages) { if (p.task) p.task.cancel(); if (p.words) p.words.cancel(); } loading.destroy(); };
  }

  /// A selection in a PDF's words. WebKit takes the text between where
  /// the selection began and the element under the mouse, and in the
  /// gaps between the words that is the page itself, whose last word
  /// is far away: the selection jumped to the end of the page and back.
  /// So while the mouse is down, or a selection is in a page, its end
  /// covers the page under the words, and sits right after the word the
  /// selection reached (before it when the selection grows backwards):
  /// a gap then takes no more than that word. pdf.js's viewer does the
  /// same (TextLayerBuilder). A copy gives the text alone, without the
  /// transparent colour that would paste as invisible letters, and a
  /// paragraph's lines as one (pdfcopy.js).
  let selectionWatch = new AbortController();
  function selecting(sheet, ends) {
    selectionWatch.abort();
    selectionWatch = new AbortController();
    const signal = selectionWatch.signal;
    const reset = (end, layer) => { if (layer.lastChild !== end) layer.append(end); end.classList.remove('reached'); layer.classList.remove('selecting'); };
    let down = false;
    let before = null;
    // `dragging`: the links let the pointer through while a selection is drawn over them.
    const settle = () => { down = false; sheet.classList.remove('dragging'); ends.forEach(reset); };
    sheet.addEventListener('mousedown', e => { const layer = e.target.closest('.textLayer'); if (layer) { layer.classList.add('selecting'); sheet.classList.add('dragging'); } }, { signal });
    sheet.addEventListener('copy', e => {
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      const layers = [...ends.keys()].filter(layer => layer.isConnected && range.intersectsNode(layer))
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      e.clipboardData.setData('text/plain', copied(range, layers) || sel.toString().replaceAll('\0', ''));
      e.preventDefault();
    }, { signal });
    document.addEventListener('pointerdown', () => { down = true; }, { signal });
    document.addEventListener('pointerup', settle, { signal });
    window.addEventListener('blur', settle, { signal });
    document.addEventListener('keyup', () => { if (!down) ends.forEach(reset); }, { signal });
    document.addEventListener('selectionchange', () => {
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount) { ends.forEach(reset); return; }
      const range = sel.getRangeAt(0);
      for (const [layer, end] of ends) {
        if (range.intersectsNode(layer)) layer.classList.add('selecting');
        else reset(end, layer);
      }
      const back = before && (range.compareBoundaryPoints(Range.END_TO_END, before) === 0 || range.compareBoundaryPoints(Range.START_TO_END, before) === 0);
      before = range.cloneRange();
      let at = back ? range.startContainer : range.endContainer;
      if (at.nodeType === Node.TEXT_NODE) at = at.parentNode;
      const layer = at.parentElement && at.parentElement.closest('.textLayer');
      const end = ends.get(layer);
      if (!end || at === end) return;
      // A selection that ends before a span's first letter has reached
      // the span before it (a line's <br> has nothing to select).
      if (!back && range.endOffset === 0) {
        let prev = at.previousSibling;
        while (prev && !prev.childNodes.length) prev = prev.previousSibling;
        if (prev) at = prev;
      }
      end.classList.add('reached');
      at.parentElement.insertBefore(end, back ? at : at.nextSibling);
    }, { signal });
  }

  load();
  followTimer = setTimeout(follow, FOLLOW_EVERY);
  return {
    focus: () => { if (strip) strip.input.focus(); else body.focus({ preventScroll: true }); },
    reload: () => load(),
    find: () => openFind(),
    go,
    dispose: () => { disposed = true; clearTimeout(followTimer); token++; closeFind(true); land(); letGo(); },
  };
}
