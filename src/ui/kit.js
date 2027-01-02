// Shared building blocks. Every screen uses these, so controls look and behave the same everywhere.
/** What someone pressed never fails in silence. A place that can say more about a failure catches it itself. */
const heard = (run) => (event) => { run(event)?.catch?.((error) => toast(error?.message || 'That did not work. Try again.')); };
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), heard(value));
    else if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'vars') for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else if (key in node && !['list', 'form', 'role', 'popover'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** Replace a node's contents, skipping empty parts, so `condition && element` is always safe. */
export const fill = (node, ...children) => node.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));

const PATHS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', back: 'M15 5l-7 7 7 7', edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  make: 'M4 6h10M18 6h2M4 12h3M11 12h9M4 18h8M16 18h4M16 4v4M9 10v4M14 16v4',
  listening: 'M3 17c3 0 3-9 6-9s3 6 6 6 3-8 6-8',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19.4 14.5l1.3 1-1.8 3.1-1.6-.6a7.6 7.6 0 0 1-2 1.2l-.3 1.7h-3.6l-.3-1.7a7.6 7.6 0 0 1-2-1.2l-1.6.6-1.8-3.1 1.3-1a7.4 7.4 0 0 1 0-2.4l-1.3-1 1.8-3.1 1.6.6a7.6 7.6 0 0 1 2-1.2l.3-1.7h3.6l.3 1.7a7.6 7.6 0 0 1 2 1.2l1.6-.6 1.8 3.1-1.3 1a7.4 7.4 0 0 1 0 2.4Z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4.5 4.5',
  play: 'M8 5.500v13l10.500-6.500z', image: 'M4 5h16v14H4zM4 16.500l5-5 4 4 2.500-2.500 4.500 4M15 9h.01', close: 'M6 6l12 12M18 6 6 18', plus: 'M12 5v14M5 12h14', less: 'M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', more: 'M5 12h.01M12 12h.01M19 12h.01',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z', unlock: 'M7 11V8a5 5 0 0 1 9.6-2M5.5 11h13v9h-13z',
  swap: 'M4 8h14l-3.5-3.5M20 16H6l3.5 3.5', again: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6', send: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6',
  upload: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6', down: 'M7 10l5 5 5-5', song: 'M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  artist: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5', tag: 'M4 4h7l9 9-7 7-9-9zM8 8h.01', open: 'M14 5h5v5M19 5l-8 8M10 5H5v14h14v-5',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400', moon: 'M20 13.500A8.500 8.500 0 0 1 10.500 4a8.500 8.500 0 1 0 9.500 9.500Z',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4', keep: 'M7 4h10v16l-5-4-5 4z', alert: 'M12 8v5M12 16.5h.01M12 3 2.5 20h19z', friend: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 19c.6-3 3-4.5 6-4.5s5.4 1.5 6 4.5M16 4.5a3.5 3.5 0 0 1 0 6.500M18 14.8c1.7.7 2.7 2.2 3 4.2',
};
export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 2.6 : 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

export const button = (label, onClick, { kind = 'plain', glyph, ...rest } = {}) => h('button', { type: 'button', class: 'button ' + kind, onClick, ...rest }, glyph && icon(glyph, 16), h('span', {}, label));
export const iconButton = (label, glyph, onClick, rest = {}) => h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onClick, ...rest }, icon(glyph));

/** Exclusive choice. Real radio inputs, so arrow keys and screen readers work without extra code. */
export function segmented(name, label, options, value, onChange) {
  const id = name + '-' + Math.random().toString(36).slice(2, 7);
  return h('fieldset', { class: 'segmented' }, h('legend', { class: 'hidden' }, label), options.map(([key, text, hint]) =>
    h('label', { title: hint }, h('input', { type: 'radio', name: id, value: key, checked: key === value, onChange: () => onChange(key) }), h('span', {}, text))));
}
export const field = (label, control, hint) => { control.id ||= 'f-' + Math.random().toString(36).slice(2, 8); return h('div', { class: 'field' }, h('label', { htmlFor: control.id }, label), control, hint && h('p', { class: 'hint' }, hint)); };
export const select = (options, value, onChange) => { const s = h('select', { onChange: () => onChange(s.value) }, options.map(([key, text]) => h('option', { value: key, selected: String(key) === String(value) }, text))); return s; };
export function toggle(label, hint, value, onChange) { return h('label', { class: 'toggle' }, h('span', {}, h('span', { class: 'toggle-label' }, label), hint && h('span', { class: 'hint' }, hint)), h('input', { type: 'checkbox', role: 'switch', dataset: { name: label }, checked: value, onChange: (e) => onChange(e.target.checked) })); }

let toastTimer;
const ROOM = 380; // pixels a message wants
/** One message at a time, with at most one action. */
/** A message in the title bar, with up to two things to do about it: { label, run }. */
export function toast(message, ...actions) {
  const box = document.getElementById('toasts');
  clearTimeout(toastTimer);
  const line = h('div', { class: 'toast' }, h('span', {}, message),
    actions.filter(Boolean).map(({ label, run }) => button(label, () => { box.replaceChildren(); run(); }, { kind: 'quiet' })));
  // In the title bar, after Search, where it covers no song. Without enough room there it stands over the search.
  const find = document.querySelector('.titlebar .find')?.getBoundingClientRect(), end = document.querySelector('.titlebar-end')?.getBoundingClientRect().left;
  if (find) {
    const beside = end - find.right - 24 >= ROOM, left = beside ? find.right + 12 : find.left;
    box.style.left = left + 'px'; box.style.maxWidth = Math.max(300, end - left - 12) + 'px';
  }
  box.replaceChildren(line);
  toastTimer = setTimeout(() => box.replaceChildren(), actions.some(Boolean) ? 9000 : 4500);
  return () => line.remove(); // for a message that no longer holds
}

/** Floating panel anchored to a control. Light dismiss and Escape come from the platform. */
export function popover(anchor, content, { align = 'start', label, home = null } = {}) {
  document.querySelectorAll('.popover').forEach((p) => p.remove());
  const panel = h('div', { class: 'popover', popover: 'auto', role: 'dialog', 'aria-label': label }, content);
  // Inside a modal dialog the panel must join that dialog, or it would be inert.
  (anchor.closest('dialog') || document.body).append(panel);
  panel.addEventListener('toggle', (e) => { if (e.newState === 'closed') { panel.remove(); anchor.setAttribute('aria-expanded', 'false'); if (panel.contains(document.activeElement) || document.activeElement === document.body) (anchor.isConnected ? anchor : home?.())?.focus({ preventScroll: true }); } });
  panel.showPopover();
  anchor.setAttribute('aria-expanded', 'true');
  const a = anchor.getBoundingClientRect(), p = panel.getBoundingClientRect();
  const left = align === 'end' ? a.right - p.width : a.left, below = a.bottom + 6 + p.height < innerHeight - 8;
  panel.style.left = Math.max(8, Math.min(innerWidth - p.width - 8, left)) + 'px';
  panel.style.top = Math.max(8, below ? a.bottom + 6 : a.top - p.height - 6) + 'px';
  return panel;
}
/** Redraw part of the page without dropping the keyboard user: focus goes to the control with the same name. */
export function keepFocus(container, draw) {
  const name = (node) => node.dataset.name || (node.type === 'radio' ? node.name.split('-')[0] + node.value : node.getAttribute('aria-label') || node.textContent);
  const active = container().contains(document.activeElement) ? name(document.activeElement) : null;
  draw();
  if (active === null || container().contains(document.activeElement)) return;
  const options = [...container().querySelectorAll('button:not(:disabled), input, select, textarea')];
  (options.find((n) => name(n) === active) || options.find((n) => n.matches('input:checked')) || options[0])?.focus({ preventScroll: true });
}
export function menu(anchor, items, options) {
  const list = h('div', { class: 'menu', role: 'menu' }, items.filter(Boolean).map((item) => item === '-' ? h('hr', {}) : h('button', { type: 'button', role: 'menuitem', class: item.danger ? 'danger' : '', disabled: item.disabled, onClick: () => { panel.hidePopover(); item.run(); } }, item.glyph && icon(item.glyph, 16), h('span', {}, item.label), item.hint && h('kbd', {}, item.hint))));
  const panel = popover(anchor, list, options);
  const buttons = [...list.querySelectorAll('button:not(:disabled)')];
  buttons[0]?.focus();
  list.addEventListener('keydown', (e) => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (step) { e.preventDefault(); buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus(); } });
  return panel;
}

/** What a page says when it has nothing to show: what is missing in one sentence, and one way on. */
export const empty = (title, text, action) => h('div', { class: 'empty' }, title && h('h2', {}, title), h('p', {}, text), action);
/** A part of a page with its name, and one quiet way to more of it. */
export const shelf = (title, body, action, run) => h('section', {},
  h('div', { class: 'shelf-head' }, h('h2', {}, title), action && button(action, run, { kind: 'quiet' })), body);

/** Modal sheet. Closes on Escape and backdrop click unless `busy()` says work is in progress. */
export function sheet(title, body, { wide = false, busy = () => false, onClose, glyph } = {}) {
  const dialog = h('dialog', { class: 'sheet' + (wide ? ' wide' : ''), 'aria-labelledby': 'sheet-title' },
    h('div', { class: 'sheet-head' }, glyph && icon(glyph), h('h2', { id: 'sheet-title' }, title), iconButton('Close', 'close', () => close())), h('div', { class: 'sheet-body' }, body));
  const close = () => { if (!busy()) dialog.close(); };
  dialog.addEventListener('cancel', (e) => { if (busy()) e.preventDefault(); });
  dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } });
  dialog.addEventListener('close', () => { dialog.remove(); onClose?.(); });
  document.body.append(dialog);
  dialog.showModal();
  // The keyboard starts on the first choice, not on the cross. Some sheets are filled only after they open.
  const inside = dialog.lastChild;
  const begin = () => {
    const first = inside.querySelector('button:not(:disabled), input, select, summary, a[href]');
    if (first && !inside.contains(document.activeElement)) first.focus();
    return !!first;
  };
  queueMicrotask(() => {
    if (begin()) return;
    const filled = new MutationObserver(() => { if (begin()) filled.disconnect(); });
    filled.observe(inside, { childList: true, subtree: true });
  });
  return { dialog, close };
}
export function confirmSheet(title, text, action, run) {
  const s = sheet(title, [h('p', {}, text), h('div', { class: 'sheet-actions' }, button('Cancel', () => s.close()), button(action, () => { s.dialog.close(); run(); }, { kind: 'danger' }))]);
}

export const number = (n) => Math.round(n).toLocaleString('en');
export const plural = (n, one, many = one + 's') => number(n) + ' ' + (Math.round(n) === 1 ? one : many);
export const clock = (ms) => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
export const duration = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
export const day = (t, options = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(t).toLocaleDateString('en', options);

/** The extension is always ours: a playlist name from someone else's file must not be able to choose it. */
export const fileName = (name, extension) => (name.replace(/[<>:"/\\|?*\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').slice(0, 80).replace(/^[. ]+|[. ]+$/g, '') || 'Playlist') + extension;
export function download(name, extension, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type })), link = h('a', { href: url, download: fileName(name, extension) });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function pickFile(accept, { multiple = false } = {}) {
  return new Promise((resolve) => { const input = h('input', { type: 'file', accept, multiple, onChange: () => resolve([...input.files]) }); input.addEventListener('cancel', () => resolve([])); input.click(); });
}
export const link = (label, url) => h('a', { class: 'link', href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
