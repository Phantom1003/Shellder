// The places the reader was at, back and forward among them, as a
// browser's history: a Console's tabs (console.js) and the places within
// a preview a link was followed from (preview.js). No DOM and nothing of
// the app in it (`Tests/trail.sh`).

/// `same` says whether two places are one, `alive` whether a place can
/// still be gone to; one that cannot is passed over and forgotten.
export function createTrail({ same = (a, b) => a === b, alive = () => true, most = 100 } = {}) {
  let list = [];
  let at = -1;
  /// The index `step` away that can be gone to, or -1.
  const next = step => {
    for (let i = at + step; i >= 0 && i < list.length; i += step) if (alive(list[i]) && !same(list[i], list[at])) return i;
    return -1;
  };
  return {
    /// The reader is at `place`: what lay ahead is forgotten, unless it
    /// is where they were already.
    visit(place) {
      if (at >= 0 && same(list[at], place)) { list[at] = place; return; }
      list = [...list.slice(0, at + 1), place].slice(-most);
      at = list.length - 1;
    },
    can: step => next(step) >= 0,
    /// A step back (-1) or forward (1): the place there, or null.
    go(step) {
      const i = next(step);
      if (i < 0) return null;
      const place = list[i];
      list = list.filter((p, j) => j === i || alive(p));
      at = list.indexOf(place);
      return place;
    },
    /// Where the reader is, said anew: scrolled on, or a tab opened again.
    here(place) { if (at >= 0) list[at] = place; },
    each(f) { list.forEach(f); },
    clear() { list = []; at = -1; },
  };
}
