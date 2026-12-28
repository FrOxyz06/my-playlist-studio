import { day, h, number, still } from './kit.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attributes) => { const node = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attributes || {})) node.setAttribute(k, v); return node; };

/**
 * The listening timeline: one band per leading artist, thickness is hours played, everyone else in grey.
 * `others: false` leaves the grey out, for the compact view.
 * Drag across it, or use the two sliders, to choose a period.
 */
export function strata(data, { height = 150, period = null, onPeriod = () => {}, colorOf, animate = false, others = true, dates = true }) {
  const root = h('div', { class: 'strata', vars: { '--strata-height': height + 'px' } });
  if (!data?.weeks?.length) return root;
  const count = data.weeks.length, start = data.start, end = start + count * data.size;
  const svg = s('svg', { 'aria-hidden': 'true', preserveAspectRatio: 'none' }), labels = h('div', { class: 'strata-labels', 'aria-hidden': 'true' });
  const axis = h('div', { class: 'strata-axis', 'aria-hidden': 'true' }), tip = h('div', { class: 'strata-tip', hidden: true });
  const shade = [h('div', { class: 'strata-shade' }), h('div', { class: 'strata-shade' })], cursor = h('div', { class: 'strata-cursor', hidden: true });
  const plot = h('div', { class: 'strata-plot' }, svg, labels, shade, cursor, tip);

  // A light three-point average keeps one loud week from turning the shape into spikes.
  const smooth = (v) => v.map((x, i) => ((v[i - 1] ?? x) + 2 * x + (v[i + 1] ?? x)) / 4);
  const layers = data.layers.map((l) => ({ ...l, shape: smooth(l.values) })), rest = others ? smooth(data.rest) : data.rest.map(() => 0);
  const total = rest.map((r, i) => r + layers.reduce((sum, l) => sum + l.shape[i], 0)), top = Math.max(...total, 1e-9);

  const x = (time, width) => ((time - start) / (end - start)) * width;
  function draw() {
    const width = plot.clientWidth, height = plot.clientHeight;
    if (!width) return;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren(); labels.replaceChildren(); axis.replaceChildren();
    const scale = (height - 10) / top, px = (i) => (count === 1 ? width / 2 : (i / (count - 1)) * width);
    let edge = total.map((t) => height / 2 - (t * scale) / 2);
    const band = (values, attributes) => {
      const lower = edge.map((y, i) => y + values[i] * scale);
      svg.append(s('path', { d: curve(edge.map((y, i) => [px(i), y])) + ' L' + curve(lower.map((y, i) => [px(i), y]).reverse()).slice(1) + 'Z', ...attributes }));
      const upper = edge; edge = lower;
      return { upper, lower };
    };
    const half = rest.map((v) => v / 2);
    if (others) band(half, { class: 'strata-rest' });
    for (const layer of layers) {
      const { upper, lower } = band(layer.shape, { class: 'strata-band', fill: colorOf(layer.key) });
      label(layer, upper, lower, width, px);
    }
    if (others) band(half, { class: 'strata-rest' });
    if (dates) ticks(width);
    select(current, false);
  }
  /** Name a band only where it is truly thick enough to hold the name. */
  function label(layer, upper, lower, width, px) {
    const step = width / Math.max(1, count - 1), needed = layer.artist.length * 6.6 + 14, span = Math.ceil(needed / step / 2);
    let best = -1, room = 0;
    for (let i = span; i < count - span; i++) {
      let low = Infinity, top = -Infinity;
      for (let j = i - span; j <= i + span; j++) { low = Math.min(low, lower[j]); top = Math.max(top, upper[j]); }
      if (low - top > room) { room = low - top; best = i; }
    }
    if (room < 15) return;
    let low = Infinity, high = -Infinity;
    for (let j = best - span; j <= best + span; j++) { low = Math.min(low, lower[j]); high = Math.max(high, upper[j]); }
    labels.append(h('span', { vars: { '--x': px(best) + 'px', '--y': (low + high) / 2 + 'px' } }, layer.artist));
  }
  function ticks(width) {
    const months = (end - start) / (30.4 * 86400000), step = [1, 2, 3, 6, 12, 24].find((m) => (width / months) * m > 74) || 36, d = new Date(start);
    d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + 1);
    while (d.getMonth() % Math.min(step, 12)) d.setMonth(d.getMonth() + 1);
    for (; d.getTime() < end; d.setMonth(d.getMonth() + step)) {
      const left = x(d.getTime(), width);
      if (left > width - 40) break;
      axis.append(h('span', { vars: { '--x': left + 'px' } }, d.getMonth() === 0 || step >= 12 ? String(d.getFullYear()) : day(d, { month: 'short' })));
    }
  }

  let current = period;
  const from = slider('Period start', () => current?.from ?? start, (t) => pick({ from: Math.min(t, (current?.to ?? end) - data.size), to: current?.to ?? end }));
  const to = slider('Period end', () => current?.to ?? end, (t) => pick({ from: current?.from ?? start, to: Math.max(t, (current?.from ?? start) + data.size) }));
  function slider(name, get, set) {
    const node = h('div', { class: 'strata-handle', role: 'slider', tabIndex: 0, 'aria-label': name, 'aria-valuemin': 0, 'aria-valuemax': count });
    node.get = get;
    node.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 6, PageDown: -6 }[e.key];
      if (step) { e.preventDefault(); set(Math.max(start, Math.min(end, get() + step * data.size))); }
      if (e.key === 'Escape' && current) { e.stopPropagation(); pick(null); }
    });
    return node;
  }
  plot.append(from, to);
  const snap = (p) => (p && p.to - p.from >= (end - start) * 0.995 ? null : p);
  function pick(value) { select(snap(value)); onPeriod(current); }
  function select(value) {
    current = value;
    const width = plot.clientWidth, a = value ? Math.max(0, x(value.from, width)) : 0, b = value ? Math.min(width, x(value.to, width)) : width;
    root.classList.toggle('has-period', !!value);
    shade[0].style.width = a + 'px'; shade[1].style.left = b + 'px';
    for (const [node, at] of [[from, a], [to, b]]) { node.style.left = at + 'px'; node.setAttribute('aria-valuenow', Math.round((node.get() - start) / data.size)); node.setAttribute('aria-valuetext', day(node.get())); }
  }

  let anchor = null, moved = false;
  const timeAt = (e) => { const r = plot.getBoundingClientRect(); return start + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (end - start); };
  plot.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const time = timeAt(e), near = plot.clientWidth ? (8 / plot.clientWidth) * (end - start) : 0;
    // Grabbing an edge adjusts the period. Anywhere else starts a new one.
    anchor = current && Math.abs(time - current.from) < near ? current.to : current && Math.abs(time - current.to) < near ? current.from : time;
    moved = false;
    plot.setPointerCapture(e.pointerId);
  });
  plot.addEventListener('pointermove', (e) => {
    const time = timeAt(e);
    if (anchor !== null && (moved || Math.abs(time - anchor) > data.size * 0.6)) { moved = true; tip.hidden = true; select({ from: Math.min(anchor, time), to: Math.max(anchor, time) }); return; }
    const i = Math.min(count - 1, Math.floor((time - start) / data.size)), list = data.layers.map((l) => [l.artist, l.values[i], l.key]).filter((l) => l[1] > 0.05).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const hours = data.rest[i] + data.layers.reduce((sum, l) => sum + l.values[i], 0), r = plot.getBoundingClientRect(), left = e.clientX - r.left;
    tip.replaceChildren(h('strong', {}, (data.size > 8 * 86400000 ? '' : 'Week of ') + day(data.weeks[i])), h('span', {}, number(hours) + ' hours'), ...list.map(([name, v, key]) => h('span', { class: 'strata-key', vars: { '--c': colorOf(key) } }, name, h('b', {}, v < 1 ? Math.round(v * 60) + ' min' : v.toFixed(1) + ' hr'))));
    tip.hidden = cursor.hidden = false;
    cursor.style.left = left + 'px';
    tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, left + (left > r.width / 2 ? -tip.offsetWidth - 12 : 12))) + 'px';
  });
  const finish = (e) => {
    if (anchor === null) return;
    anchor = null;
    if (moved) pick({ from: current.from, to: current.to });
    else if (current && (timeAt(e) < current.from || timeAt(e) > current.to)) pick(null);
  };
  plot.addEventListener('pointerup', finish);
  plot.addEventListener('pointercancel', () => { anchor = null; });
  plot.addEventListener('pointerleave', () => { tip.hidden = cursor.hidden = true; });
  plot.addEventListener('dblclick', () => pick(null));

  root.append(plot, dates ? axis : '');
  select(period); // names the slider values before the first drawing
  new ResizeObserver(draw).observe(plot);
  if (animate && !still()) plot.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 900, easing: 'cubic-bezier(.3,.7,.2,1)' });
  root.setPeriod = select;
  return root;
}

/** Monotone cubic (Fritsch–Carlson): smooth, and never swings past the data. */
function curve(points) {
  const n = points.length, slope = [], tangent = [];
  for (let i = 0; i < n - 1; i++) slope.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
  for (let i = 0; i < n; i++) { const a = slope[i - 1] ?? slope[i] ?? 0, b = slope[i] ?? a; tangent.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b)); }
  let d = 'M' + points[0].map((v) => v.toFixed(1)).join();
  for (let i = 1; i < n; i++) { const [x0, y0] = points[i - 1], [x1, y1] = points[i], third = (x1 - x0) / 3; d += `C${(x0 + third).toFixed(1)},${(y0 + tangent[i - 1] * third).toFixed(1)} ${(x1 - third).toFixed(1)},${(y1 - tangent[i] * third).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`; }
  return d;
}

/** A playlist's cover is its own track list: one stripe per song, coloured by artist, in playing order. */
export function stripes(tracks, colorOf, label) {
  const svg = s('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', class: 'stripes', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) });
  const list = tracks.slice(0, 40), width = 100 / Math.max(1, list.length);
  svg.append(s('rect', { width: 100, height: 100, class: 'stripes-back' }));
  list.forEach((t, i) => svg.append(s('rect', { x: (i * width).toFixed(2), width: (width + 0.15).toFixed(2), y: 0, height: 100, fill: colorOf(t) })));
  return svg;
}
