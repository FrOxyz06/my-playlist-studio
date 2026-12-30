// Saving a playlist to a service, and changing it later. Spotify and YouTube share this; what differs is in their `service`.
const MINUTE = 60000, DELAYS = [1500, 3000, 6000];
/** An error the app has an answer to: 'saved', 'changed', 'gone', 'uncertain' or 'permission'. */
export const known = (what, message, more) => Object.assign(new Error(message), { known: what, ...more });

/**
 * The list a playlist should become. `list` is what the service holds, as entries { id, item }; entries that stay are the same objects.
 * Only songs this app `placed` are ever left out. A song someone added stays behind the song it follows, or at the end.
 * `out` are songs the person removed there, `loose` keeps their order, and `exact` ignores all of that.
 */
export function merge(list, { ids, placed = [], out = [], loose = false, exact = false }) {
  const wanted = exact ? ids : ids.filter((id) => !out.includes(id)), want = new Set(wanted), ours = new Set(placed), first = new Map();
  for (const e of list) if (!first.has(e.id) && (want.has(e.id) || ours.has(e.id))) first.set(e.id, e);
  const entry = (id) => first.get(id) || { id, item: null }, own = (e) => first.get(e.id) === e;
  if (exact) return wanted.map(entry);
  if (loose) {
    const result = list.filter((e) => !own(e) || want.has(e.id));
    let last = null;
    for (const id of wanted) {
      if (!first.has(id)) { first.set(id, entry(id)); result.splice(last ? result.indexOf(last) + 1 : 0, 0, first.get(id)); }
      last = first.get(id);
    }
    return result;
  }
  const start = [], end = [], behind = new Map(), lastOwn = list.findLastIndex((e) => own(e) && want.has(e.id));
  let place = start;
  list.forEach((e, i) => {
    if (own(e)) { if (want.has(e.id)) behind.set(e.id, place = []); } else (i > lastOwn ? end : place).push(e);
  });
  return [...start, ...wanted.flatMap((id) => [entry(id), ...(behind.get(id) || [])]), ...end];
}

/** The list after one step. Works on entries and on plain ids; `value` is what goes in. */
export function after(list, step, value) {
  const out = [...list];
  if (step.add) out.splice(step.at, 0, value ?? step.add);
  else if (step.move) out.splice(step.at, 0, ...out.splice(step.from, 1));
  else if (step.remove) out.splice(step.from, 1);
  else if (step.write) return [...out.slice(0, step.at), ...(value ?? step.write)];
  return out;
}

/** What was added, removed and moved between two lists of ids. */
export function changes(before, now) {
  const count = new Map(), added = [];
  for (const id of before) count.set(id, (count.get(id) || 0) + 1);
  for (const id of now) if (count.get(id)) count.set(id, count.get(id) - 1); else added.push(id);
  const removed = [...count].flatMap(([id, n]) => Array(n).fill(id));
  const without = (list, gone) => { const left = [...gone]; return list.filter((id) => { const i = left.indexOf(id); if (i >= 0) left.splice(i, 1); return i < 0; }); };
  const moved = without(before, removed).join() !== without(now, added).join();
  return { added, removed, moved, size: added.length + removed.length + (moved ? 1 : 0) };
}

/**
 * One record per playlist and account says everything there is to know:
 *   id      the playlist on the service, once it is certain
 *   seen    { name, privacy, ids } as the service last confirmed them
 *   step    the change that was asked for and not confirmed yet; written down before every request
 *   doubt   { name, privacy, at } of a creation that was never confirmed
 *   want    the plan being carried out, or null when nothing is unfinished
 *   asked   the plan that was finished last
 *   placed, refused, out, loose, exact   what the app added, what was refused, and what the person changed there and wants to keep
 *   before  the playlist an unconfirmed copy was made of
 */
const blank = (want, before = null) => ({ id: null, seen: null, step: null, doubt: null, want, asked: null, placed: [], refused: [], out: [],
  loose: false, exact: false, before, at: Date.now() });
const same = (a, b) => !!a && a.name === b.name && a.privacy === b.privacy && a.ids.join() === b.ids.join();

/** What to show of a record: { unfinished, saved }, each null when there is none. */
export function summary(record, address) {
  const unfinished = record?.want && { name: record.want.name, total: record.want.ids.length, uncertain: !!record.doubt, update: !!record.asked,
    done: record.want.ids.filter((id) => record.seen?.ids.includes(id)).length };
  const r = record?.id ? record : record?.before;
  return { unfinished: unfinished || null, saved: r ? { url: address(r.id), name: r.seen.name, privacy: r.seen.privacy, ids: r.asked?.ids || r.placed,
    appName: r.asked?.name ?? r.seen.name } : null };
}

/**
 * `service`: name, address(id), create(plan), find(doubt), read(id) → { name, privacy, list } or null, describe(id, changes),
 * next(list, target, record) → { step, value } or null, apply(id, step, value, record), fixed(id), and what its errors mean: `trouble(error)`
 * gives 'busy', 'missing', 'unordered', 'there', 'refused', 'unavailable' or null. `load(key)` and `store(key, record)` keep the records.
 */
export function createSaving({ service, load, store, wait, onProgress = () => {} }) {
  const { name: where, address } = service;

  /** Was a playlist made although the answer was lost? Returns true when it was found. */
  async function settle(key, r) {
    const id = await service.find(r.doubt);
    if (!id && Date.now() - r.doubt.at < 2 * MINUTE) throw known('uncertain',
      `${where} did not confirm whether it created “${r.doubt.name}”, and does not list it yet. Wait two minutes, then try again.`);
    if (id) Object.assign(r, { id, seen: { name: r.doubt.name, privacy: r.doubt.privacy, ids: [] }, before: null });
    r.doubt = null;
    await store(key, r);
    return !!id;
  }
  async function create(key, r, plan) {
    r.doubt = { name: plan.name, privacy: plan.privacy, at: Date.now() };
    await store(key, r); // written before the request, so a crash cannot lead to a second playlist
    try {
      const made = await service.create(plan);
      Object.assign(r, { id: made.id, seen: { name: made.name ?? plan.name, privacy: made.privacy ?? null, ids: [] }, doubt: null, before: null });
    } catch (error) {
      if (!error.ambiguous) { await store(key, r.before); throw error; }
      throw known('uncertain', `${where} did not confirm whether it created “${plan.name}”. Your list is safe. Try again, and the app looks for it before making anything.`);
    }
    await store(key, r);
    if (service.pause) await wait(service.pause);
  }

  async function missing(key, r) {
    if (!r.asked) throw known('gone', `${where} cannot find the playlist it just created. Look for it on ${where}, then try again. No second playlist was made.`);
    r.want = null; // it stays known: this may pass
    await store(key, r);
    throw known('gone', `“${r.seen.name}” cannot be found on ${where}. It was probably deleted there.`);
  }
  /** What differs from the last confirmed state, or null. A step whose answer was lost may or may not have happened. */
  function compare(r, now) {
    const ids = now.list.map((e) => e.id), happened = r.step && changes(after(r.seen.ids, r.step), ids), not = changes(r.seen.ids, ids);
    const visible = r.step?.add && ids.includes(r.step.add);
    const done = !!happened && (happened.size < not.size || (visible && happened.size === not.size)), songs = done ? happened : not, asked = r.step?.details || {};
    const differs = (field) => now[field] !== null && r.seen[field] !== null && now[field] !== r.seen[field] && now[field] !== asked[field];
    const name = differs('name') ? now.name : null, privacy = differs('privacy') ? now.privacy : null;
    return { done, removed: songs.removed, any: !!(songs.size || name !== null || privacy !== null),
      changes: { added: songs.added.length, removed: songs.removed.length, moved: songs.moved, name, privacy,
        fixed: ids.filter((id) => service.fixed?.(id)).length } };
  }
  /**
   * Read the playlist as it is now. Servers can be a few seconds behind, so what is missing or different is looked at again before it is
   * believed. Changes made by a person are theirs to decide about: `theirs` is 'keep' or 'replace', and without it this asks.
   */
  async function look(key, r, plan, theirs) {
    let now, found;
    for (let i = 0; ; i++) {
      now = await service.read(r.id);
      now?.list.forEach((e, at) => { if (e.id === null && now.list.length === r.seen.ids.length) e.id = r.seen.ids[at]; }); // unavailable today
      found = now && compare(r, now);
      if (now && (!found.any || theirs || i >= 2)) break;
      if (i >= DELAYS.length) return missing(key, r);
      await wait(DELAYS[i]);
    }
    if (found.any && (!theirs || (theirs === 'keep' && found.changes.fixed))) throw known('changed',
      `“${now.name}” was changed on ${where}.`, { changes: found.changes, url: address(r.id) });
    const ids = now.list.map((e) => e.id), there = new Set(ids), { step } = r;
    if (found.done) r.placed.push(...[step.add, ...(step.write || [])].filter((id) => id && !r.placed.includes(id)));
    if (found.any && theirs === 'keep') {
      r.out.push(...found.removed.filter((id) => !r.out.includes(id)));
      r.loose ||= found.changes.moved;
      plan = { ...plan, name: found.changes.name ?? plan.name, privacy: found.changes.privacy ?? plan.privacy };
    } else if (found.any) Object.assign(r, { out: [], loose: false, exact: true });
    Object.assign(r, { want: plan, step: null, out: r.out.filter((id) => !there.has(id)), placed: r.placed.filter((id) => there.has(id)),
      seen: { name: now.name, privacy: now.privacy ?? r.seen.privacy, ids } });
    await store(key, r);
    return { list: now.list, plan };
  }

  async function run(key, r, plan, theirs, continued) {
    let list = [], wrote = !r.id, worked = false, tries = 0, misses = 0, target;
    const refusals = [], there = new Set(), put = () => store(key, r);
    if (!r.id) { r.want = plan; await create(key, r, plan); } else ({ list, plan } = await look(key, r, plan, theirs));
    if (plan.name !== r.seen.name || (r.seen.privacy !== null && plan.privacy !== r.seen.privacy)) {
      const details = { name: plan.name, privacy: plan.privacy };
      r.step = { details };
      await put();
      const now = await service.describe(r.id, { ...details, privacyChanged: plan.privacy !== r.seen.privacy });
      r.seen = { ...r.seen, name: now?.name ?? plan.name, privacy: now?.privacy ?? null };
      r.step = null; wrote = true;
    }
    const aim = () => { target = merge(list, { ...r, ids: plan.ids }).filter((e) => list.includes(e) || !(r.refused.includes(e.id) || there.has(e.id))); };
    const held = () => { const has = new Set([...r.seen.ids, ...there]); return plan.ids.filter((id) => has.has(id)).length; };
    aim();
    if (!target.length && list.length) throw new Error('No songs would be left in that playlist, so nothing was changed.');
    for (let next; (next = service.next(list, target, r));) {
      const { step, value } = next;
      onProgress({ done: held(), total: plan.ids.length });
      r.step = step;
      await put();
      try {
        const made = await service.apply(r.id, step, value, r);
        if (step.add) value.item = made ?? null;
        list = after(list, step, value);
        r.seen.ids = list.map((e) => e.id);
        r.placed = [...new Set([...r.placed, ...(step.add ? [step.add] : step.write || [])])].filter((id) => id !== step.remove);
        r.step = null; wrote = true; tries = misses = 0; worked ||= !!(step.add || step.write);
      } catch (error) {
        const what = service.trouble?.(error);
        if (!error.ambiguous) r.step = null; // it certainly did not happen
        await put();
        if (what === 'unordered' && !r.unordered) r.unordered = true;
        else if (what === 'there') { there.add(step.add); aim(); }
        else if (['refused', 'unavailable'].includes(what) && step.add) {
          // Leave this one out and carry on. If the service takes nothing at all, the songs are not the problem.
          r.refused.push(step.add);
          if (what === 'refused') refusals.push(step.add);
          const none = plan.ids.every((id) => r.refused.includes(id));
          if (refusals.length && !worked && (none || refusals.length >= 10)) {
            r.refused = r.refused.filter((id) => !refusals.includes(id));
            await put(); throw error;
          }
          if (none) { await setAside(key); throw new Error('None of these videos are available on ' + where + ' any more.'); }
          aim();
        } else if (what === 'missing') {
          if (misses >= DELAYS.length) return missing(key, r);
          await wait(DELAYS[misses++]);
        } else if (what === 'busy' && tries < 3) {
          await wait(2000 * 2 ** tries++); // a temporary refusal: wait, look at what arrived, then carry on from there
          ({ list, plan } = await look(key, r, plan));
          aim();
        } else throw error;
      }
    }
    const count = held(), left = plan.ids.filter((id) => !r.seen.ids.includes(id) && !there.has(id));
    onProgress({ done: count, total: plan.ids.length });
    const result = { url: address(r.id), name: r.seen.name, privacy: r.seen.privacy, wantedPrivacy: plan.privacy, ids: plan.ids, count,
      refused: left.filter((id) => !r.out.includes(id)), out: left.filter((id) => r.out.includes(id)), already: !wrote, updated: !!r.asked, continued };
    Object.assign(r, { asked: plan, want: null, step: null, exact: false, at: Date.now() });
    await put();
    return result;
  }

  /**
   * Save `plan`, or carry on with the unfinished one when there is none. A playlist that is already there is only changed with `mode`
   * 'update' and only copied with 'new'.
   */
  async function save(key, plan, { mode = null, theirs = null } = {}) {
    let r = structuredClone(load(key)), found = false;
    if (r?.doubt && mode === 'update' && r.before) r = r.before;
    else if (r?.doubt) found = await settle(key, r);
    const open = found || !!r?.want;
    plan ??= r?.want;
    if (!plan) throw new Error('There is no unfinished save.');
    if (!r || (mode === 'new' && !found)) r = blank(plan, r?.id ? { ...r, want: null } : r?.before ?? null);
    else if (r.id && !same(r.asked, plan)) {
      if (!open && mode !== 'update') throw known('saved', 'This playlist is already on ' + where + '.');
      if (!same(r.want, plan)) r.refused = [];
    } else if (mode === 'update') r.refused = []; // asked for by hand, so refused songs get another chance
    return run(key, r, plan, theirs, open && !!r.id);
  }
  /** Stop working on an unfinished save. What was made, or may have been made, stays known. */
  async function setAside(key) {
    const r = structuredClone(load(key));
    if (!r?.want) return;
    r.want = null;
    await store(key, r.id || r.doubt ? r : r.before);
  }
  return { save, setAside };
}
