// The Settings window (⌘, in any window, the gear in a Console's bar),
// in pages picked from the bar at its top: the app's own (General,
// Connections: settings.js), then the terminals' look, their manners,
// the quick terminal, the theme (the palettes, colour by colour) and the
// keys. The terminal pages are termprefs.js's, the keys keys.js's (kept
// on this machine, shared by every window). The page shown is drawn
// again with every change of the state, except while a field is being
// typed in or a slider dragged (it is drawn once that is over), and
// remembered for the next time the window opens; whoever opens the
// window for one page says which (`settings-page`, and `settings_page`
// for a window whose page was not there yet to hear it).
import { invoke, startPage, pageReady, t, el, clear, watchState, commonKeys, currentState, listen, setTitle } from './shellder.js';
import { setThemeFiles } from './themes.js';
import { generalPage, connectionsPage } from './settings.js';
import { lookSection, mannersSection, quickTerminalSection, themePage, lastThemeWrite, isSliding, sparingFields } from './termprefs.js';
import * as keys from './keys.js';

const STORE = 'consoleprefs-page';
const PAGES = [
  { id: 'general', title: () => t('General'), draw: s => generalPage(s) },
  { id: 'connections', title: () => t('Connections'), draw: s => connectionsPage(s) },
  { id: 'look', title: () => t('Terminal'), draw: s => lookSection(s) },
  { id: 'manners', title: () => t('Manners'), draw: s => mannersSection(s) },
  { id: 'quick', title: () => t('Quick terminal'), draw: s => quickTerminalSection(s) },
  { id: 'themes', title: () => t('Theme'), draw: s => themePage(s, files) },
  { id: 'keys', title: () => t('Keys'), draw: () => { keysEl = keys.keysView(); return el('div', el('div.card.keyscard', keysEl)); } },
];
const bar = document.getElementById('pages');
const form = document.getElementById('form');
let files = [];
let keysEl = null;
let page = (() => { try { return localStorage.getItem(STORE); } catch { return null; } })();
if (!PAGES.some(p => p.id === page)) page = PAGES[0].id;

function show(id) {
  if (!PAGES.some(p => p.id === id)) return;
  page = id;
  try { localStorage.setItem(STORE, id); } catch {}
  for (const b of bar.children) b.classList.toggle('active', b.dataset.page === id);
  form.scrollTop = 0;
  render(currentState(), true);
}

const render = sparingFields(form, s => {
  if (keysEl) { keysEl.dispose(); keysEl = null; }
  clear(form);
  form.append(PAGES.find(p => p.id === page).draw(s));
}, isSliding);

async function init() {
  await startPage();
  setTitle(t('Shellder Settings'));
  // Opened for one page: that one, whatever was shown last.
  const asked = await invoke('settings_page').catch(() => null);
  if (PAGES.some(p => p.id === asked)) page = asked;
  for (const p of PAGES) bar.append(el('button', { class: p.id === page ? 'active' : '', 'data-page': p.id, onclick: () => show(p.id) }, p.title()));
  try { files = await invoke('terminal_themes'); setThemeFiles(files); } catch {}
  watchState(render);
  document.addEventListener('slider-done', () => render(currentState()));
  pageReady();
  commonKeys();
  // The theme files are read again when they change (the Theme page
  // wrote one, or an editor did) and when the window comes back. The
  // page's own write is already on the page: a change right after it
  // that reads differently is looked at again a moment later.
  await listen('themes-changed', () => rereadThemes());
  await listen('settings-page', id => show(id));
  window.addEventListener('focus', () => rereadThemes(true));
}

async function rereadThemes(force = false) {
  let f;
  try { f = await invoke('terminal_themes'); } catch { return; }
  if (JSON.stringify(f) === JSON.stringify(files)) return;
  if (!force && Date.now() - lastThemeWrite() < 1500) { setTimeout(() => rereadThemes(true), 1500); return; }
  files = f; setThemeFiles(files); render(currentState());
}
init();
