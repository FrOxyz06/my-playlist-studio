import { state } from './state.js';

/* Where the listener is, and the way back. Pages are drawn by app.js, which hands its drawing over with `onRoute`. */

const STEPS = 30;
const main = document.getElementById('main'), past = [];
let draw = async () => {}, turn = 0;
export const onRoute = (run) => { draw = run; };

const nameOf = (node) => node.getAttribute('aria-label') || node.textContent;
const focusedIn = () => (main.contains(document.activeElement) && document.activeElement !== main ? nameOf(document.activeElement) : null);
const stillThere = ({ view, id }) => view !== 'playlist' || state.playlists.some((p) => p.id === id);

export function go(view = 'home', id = null) {
  if (state.summary.ready && (state.view !== view || state.openId !== id)) {
    past.push({ view: state.view, id: state.openId, top: main.scrollTop, focus: focusedIn() });
    if (past.length > STEPS) past.shift();
  }
  return show(view, id);
}
/** Back to the page before, at the place it was left. Playlists deleted since are passed over. */
export function back() {
  while (past.length && !stillThere(past.at(-1))) past.pop();
  const last = past.pop();
  if (last) show(last.view, last.id, last);
}
export const canGoBack = () => state.summary.ready && past.some(stillThere);
/** After an import or a deletion the pages before no longer mean anything. */
export function startOver(view) { past.length = 0; state.view = view; return show(view, null); }
/** Draw the same page again, for new answers, without moving it. */
export const refresh = () => show(state.view, state.openId, { top: main.scrollTop, focus: focusedIn() });

async function show(view, id, returning = null) {
  const mine = ++turn, inside = main.contains(document.activeElement);
  state.view = view; state.openId = id;
  if (!returning) main.scrollTop = 0;
  await draw(view, id, !!returning);
  if (mine !== turn) return;
  if (returning) main.scrollTop = returning.top;
  // Whoever uses the keyboard stays inside the page: at the control they left by, or at its beginning.
  const wanted = returning?.focus && [...main.querySelectorAll('button, a, input')].find((node) => nameOf(node) === returning.focus);
  if (wanted) wanted.focus({ preventScroll: true });
  else if (inside && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
}
