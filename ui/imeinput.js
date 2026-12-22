/// What an input method puts into a terminal straight away (a
/// full-width sign, a space) reaches the shell, and once. Two places in
/// xterm.js may send it, and between them it was lost or sent twice:
/// `_inputEvent`, which takes the text of an `input` event only while no
/// key is down (`_keyDownSeen`, xtermjs/xterm.js#6144), and a timer set
/// by a keydown of an input method (keyCode 229), which sends what the
/// textarea has more by then than it had.
///
/// * On macOS WebKit sends the text first and its keydown after it: with
///   a key still held (Shift, or 9 when 0 comes) the text was dropped,
///   and the timer, set after it, saw nothing new.
/// * On iOS the keydown comes first and the text some milliseconds
///   later, mostly after the timer: dropped the same way, every ， and
///   every space of the Pinyin keyboard. A space at the end is a no-break
///   one in the textarea until more follows, so a timer that did come
///   after it found the text changed all over and sent all of it again.
///
/// So the text of an `input` event is what is sent, whatever keys are
/// down, and the timer only sends what no such event told of (a
/// deletion). Left to xterm: a composition, whose end sends all the
/// textarea got, a sign that ended it included; and a key it sent at
/// its keypress, whose text iOS puts in all the same.
///
/// Private fields of xterm's, so guarded: a version without them is left
/// alone. Called once the terminal is open.
export function keepImeInput(term) {
  const core = term._core, ta = term.textarea, helper = core && core._compositionHelper;
  if (!ta || !helper || !('_keyDownSeen' in core) || !('_keyPressHandled' in core) || !('_isSendingComposition' in helper) || !helper._handleAnyTextareaChanges) return;
  const value = () => ta.value.replace(/\u00a0/g, ' ');
  let known = '', due = false;   // the textarea as far as it was sent, and a timer to compare it
  let pressed = null;            // the character sent at the last keypress
  helper._handleAnyTextareaChanges = () => {
    if (!due) known = value();
    due = true;
    setTimeout(() => {
      due = false;
      if (helper._isComposing) return;
      const now = value();
      if (now.length < known.length) term.input('\x7f');
      else if (now !== known) term.input(now.startsWith(known) ? now.slice(known.length) : now.replace(known, ''));
      known = now;
    }, 0);
  };
  ta.addEventListener('keydown', () => { pressed = null; }, true);
  ta.addEventListener('keypress', e => { pressed = core._keyPressHandled ? String.fromCharCode(e.charCode) : null; }, true);
  // On the element around the textarea: before xterm's own listener.
  term.element.addEventListener('input', e => {
    if (e.inputType !== 'insertText' || !e.data || e.isComposing) return;
    if (e.data === pressed) { pressed = null; known = value(); e.stopPropagation(); return; }
    core._keyPressHandled = false;
    core._keyDownSeen = helper._isSendingComposition;
    if (!helper._isSendingComposition) known = value();
  }, true);
}
