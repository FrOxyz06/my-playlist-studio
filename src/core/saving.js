// Saving a playlist to a service, and changing it later. Spotify and YouTube share this; what differs is in their `service`.
//
// The rule everything here serves: a song is only ever taken out of a playlist when this app can show that it put it there itself, or
// when the person chose Replace in this very save. That choice is never written down. When in doubt, a song stays.
// test/saving-random.test.js checks it with thousands of random lives of a playlist.
const OPEN = ['private', 'unlisted', 'public']; // from few to many who can see it
const MINUTE = 60000, DELAYS = [1500, 3000, 6000];
/** An error the app has an answer to: 'saved', 'changed', 'gone', 'uncertain' or 'permission'. */
export const known = (what, message, more) => Object.assign(new Error(message), { known: what, ...more });

/**
 * The list a playlist should become. `list` is what the service holds, as entries { id, item }; entries that stay are the same objects.
 * Only songs this app `placed` are ever left out. A song someone added stays behind the song it follows, or at the end.
 * `out` are songs the person removed there, `loose` keeps their order, and `exact` (they chose Replace) ignores all of that.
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
  // Of two copies either may be the new one, so both are tried before this is called another order.
  const rests = (list, gone) => [minus(list, gone), minus([...list].reverse(), gone).reverse()].map((x) => x.join());
  const moved = !rests(before, removed).some((x) => rests(now, added).includes(x));
  return { added, removed, moved, size: added.length + removed.length + (moved ? 1 : 0) };
}

/** `list` without what is in `gone`, each as often as it is there. */
function minus(list, gone) {
  const left = new Map();
  for (const id of gone) left.set(id, (left.get(id) || 0) + 1);
  return list.filter((id) => { const n = left.get(id); if (n) left.set(id, n - 1); return !n; });
}

/**
 * One record per playlist and account says everything there is to know:
 *   id      the playlist on the service, once it is certain
 *   seen    { name, privacy, ids } as the service last confirmed them
 *   step    the change that was asked for and not confirmed yet; written down before every request
 *   doubt   { name, privacy, at } of a creation that was never confirmed
 *   want    the plan being carried out, or null when nothing is unfinished
 *   asked   the plan that was finished last
 *   placed  the songs this app can show it put there; only these are ever taken out again
 *   refused what the service would not take
 *   out, loose, given   what a person changed there: songs they took out, that the order is theirs, and { name, privacy, over } with the
 *           plan their name or visibility was given over
 *   rest    songs that were there and are missing only because a rewrite was cut off; they are owed to the playlist
 *   ask     { added, removed, moved, name, privacy }: changes a Replace had begun to undo when it was cut off, so they are asked about again
 *   before  the playlist an unconfirmed copy was made of
 */
const blank = (want, before = null) => ({ id: null, seen: null, step: null, doubt: null, want, asked: null, placed: [], refused: [], out: [],
  loose: false, given: null, rest: [], ask: null, before, at: Date.now() });
const same = (a, b) => !!a && a.name === b.name && a.privacy === b.privacy && a.ids.join() === b.ids.join();

/** What to show of a record: { unfinished, saved }, each null when there is none. */
export function summary(record, address) {
  const unfinished = record?.want && { name: record.want.name, total: record.want.ids.length, uncertain: !!record.doubt, update: !!record.asked,
    ...(record.rest?.length ? { owed: record.rest.length } : {}),
    done: record.want.ids.filter((id) => record.seen?.ids.includes(id)).length };
  const r = record?.id ? record : record?.before;
  return { unfinished: unfinished || null, saved: r ? { url: address(r.id), name: r.seen.name, privacy: r.seen.privacy, ids: r.asked?.ids || r.placed,
    appName: r.asked?.name ?? r.seen.name } : null };
}

/**
 * `service`: name, address(id), create(plan), find(doubt, known) → { id } when certain, { maybe } or {}, read(id) → { name, privacy, list, version } or null, version(id), describe(id, changes),
 * next(list, target, record) → { step, value } or null, apply(id, step, value, record), fixed(id), and what its errors mean: `trouble(error)`
 * gives 'busy', 'missing', 'unordered', 'there', 'refused', 'unavailable' or null. `load(key)` and `store(key, record)` keep the records.
 */
export function createSaving({ service, load, store, wait, onProgress = () => {} }) {
  const { name: where, address } = service;

  /** Was a playlist made although the answer was lost? Returns true when it was found. */
  async function settle(key, r) {
    const { id, maybe } = await service.find(r.doubt, r.before?.id);
    if (maybe) throw known('uncertain', `A playlist called “${r.doubt.name}” is on ${where}, but the app cannot tell whether it made it. `
      + 'If you want another one, choose “Save as a new playlist”.', { url: address(maybe) });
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
  /** What differs from the last confirmed state. A step whose answer was lost may or may not have happened. */
  function compare(r, now) {
    const ids = now.list.map((e) => e.id), { step } = r, ours = step && !step.details;
    const happened = ours && changes(after(r.seen.ids, step), ids), not = changes(r.seen.ids, ids);
    const block = step?.write || (step?.add ? [step.add] : null);
    const whole = !!block && not.size > 0 && block.every((id, i) => ids[step.at + i] === id); // what was sent is there, where it was sent
    const done = !!ours && (happened.size < not.size || (whole && happened.size === not.size)), songs = done ? happened : not;
    const asked = step?.details || {};
    const differs = (field) => now[field] !== null && r.seen[field] !== null && now[field] !== r.seen[field] && now[field] !== asked[field];
    const name = differs('name') ? now.name : null, privacy = differs('privacy') ? now.privacy : null;
    return { ...songs, name, privacy, done, sure: done && (whole || !block), any: !!(songs.size || name !== null || privacy !== null),
      open: !!ours && !done };
  }
  /** Changes found now, together with those a cut-off Replace left undecided. */
  function undecided(found, ask, now) {
    if (!ask) return found;
    const ids = now.list.map((e) => e.id), still = minus(ask.added, minus(ask.added, ids));
    return { added: [...minus(still, found.added), ...found.added], removed: [...minus(minus(ask.removed, ids), found.removed), ...found.removed],
      moved: ask.moved || found.moved, name: found.name ?? (ask.name === now.name ? ask.name : null),
      privacy: found.privacy ?? (ask.privacy === now.privacy ? ask.privacy : null) };
  }
  /** The question. `changes` also says how many songs Replace would `lose`, and whether nothing would be left with Keep. */
  function ask(now, r, plan, found, c = found) {
    const kept = structuredClone(r), ours = new Set([...r.placed, ...(found.sure ? r.step?.fresh || [r.step?.add] : []), ...plan.ids]), first = new Set();
    accept(kept, now, found);
    const left = merge([...now.list, ...kept.rest.map((id) => ({ id }))], { ...kept, ids: plan.ids.filter((id) => !kept.refused.includes(id)) });
    const loses = [...now.list, ...kept.rest.map((id) => ({ id }))].filter(({ id }) => { const own = ours.has(id) && !first.has(id); first.add(id); return !own; }).length;
    return known('changed', `“${now.name}” was changed on ${where}.`, { url: address(r.id), shown: print(now),
      changes: { added: c.added.length, removed: c.removed.length, moved: c.moved, name: c.name, privacy: c.privacy, loses, empty: !left.length,
        fixed: now.list.filter((e) => service.fixed?.(e.id)).length } });
  }
  const print = ({ name, privacy, list }) => JSON.stringify([name, privacy, list.map((e) => e.id)]);

  /**
   * Read the playlist as it is now. Servers can be a few seconds behind, so what is missing or different is looked at again before it is
   * believed. Changes made by a person are theirs to decide about: `theirs` is 'keep' or 'replace', given for the state they were `shown`.
   * Without a fitting answer this asks. Returns the list, and the songs that are still owed to it. `during` a save only new changes count.
   */
  async function look(key, r, plan, { theirs = null, shown, during = false, quiet = false } = {}) {
    let now, found;
    const answered = () => !!theirs && (shown === undefined || shown === print(now));
    for (let i = 0; ; i++) {
      now = await service.read(r.id);
      now?.list.forEach((e, at) => { if (e.id === null && now.list.length === r.seen.ids.length) e.id = r.seen.ids[at]; }); // unavailable today
      found = now && compare(r, now);
      if (now && ((!found.any && !found.open) || (theirs && answered() && !found.open) || i >= (during && !found.any ? 1 : 2))) break;
      if (i >= DELAYS.length) return missing(key, r);
      await wait(DELAYS[i]);
    }
    const c = undecided(found, during ? null : r.ask, now);
    const any = !!(c.added.length || c.removed.length || c.moved || c.name !== null || c.privacy !== null);
    if (any && !quiet && !(answered() && (theirs === 'replace' || !now.list.some((e) => service.fixed?.(e.id))))) {
      const question = ask(now, r, plan, found, c);
      if (found.sure) { confirm(r); await store(key, r); } // known from now on, whatever happens until the answer
      throw question;
    }
    accept(r, now, found);
    if (any && theirs === 'replace') r.ask = { added: c.added, removed: c.removed, moved: c.moved, name: c.name, privacy: c.privacy };
    else if (!during) {
      r.ask = null; r.loose ||= c.moved;
      if (c.name !== null || c.privacy !== null) r.given = { name: c.name, privacy: c.privacy, over: { name: plan.name, privacy: plan.privacy } };
    }
    if (!quiet) r.want = plan;
    await store(key, r);
    const list = now.list, owed = r.rest.map((id) => ({ id, item: null }));
    return { list, owed, now };
  }
  /** The step in the record happened: what it put in is ours, what it took out no longer is, and what it cut off is owed. */
  function confirm(r) {
    const { step } = r, gone = [step.remove, ...(step.gone || [])];
    r.seen.ids = after(r.seen.ids, step);
    r.placed = [...new Set([...r.placed, ...(step.add ? [step.add] : step.fresh || [])])].filter((id) => !gone.includes(id));
    if (step.write) r.rest = step.rest || [];
    r.step = null;
  }
  /** Write down what is there now, whose it is as far as that can be shown, and what is owed. */
  function accept(r, now, found) {
    if (found.sure) confirm(r);
    const ids = now.list.map((e) => e.id), { step } = r, lost = found.any && !found.sure;
    if (step?.write) {
      // Songs from before the rewrite. If it cannot be shown how far that came, whatever is missing of them is put back.
      const old = minus(step.write, step.fresh || []).concat(step.rest || []);
      if (found.done || lost) r.rest = minus(step.at ? r.rest : [...old, ...minus(r.rest, old)], step.at ? minus(ids, r.seen.ids) : ids);
    } else if (r.rest.length) r.rest = minus(r.rest, found.added);
    const all = [...ids, ...r.rest], there = new Set(all), times = (list, id) => list.reduce((n, x) => n + (x === id), 0);
    // When a song is there more than once and it cannot be told which one is left, it is not ours.
    const unclear = new Set([...(found.done || lost ? [step?.remove, ...(step?.gone || [])] : []),
      ...found.added.filter((id) => times(all, id) <= times(found.added, id)), ...found.removed]);
    r.placed = [...new Set(r.placed)].filter((id) => there.has(id) && !unclear.has(id));
    r.out = [...new Set([...r.out, ...found.removed])].filter((id) => !there.has(id));
    r.seen = { name: now.name, privacy: now.privacy ?? r.seen.privacy, ids };
    r.step = null;
  }

  async function run(key, r, plan, { theirs = null, shown, continued = false, putBack = false, retry = false } = {}) {
    let list = [], owed = [], now = null, wrote = !r.id, worked = false, tries = 0, misses = 0, looks = 0, target, old;
    const exact = theirs === 'replace', refusals = [], there = new Set(), put = () => store(key, r);
    const skip = new Set(retry ? [] : r.refused); // what is not even tried
    if (!r.id) { r.want = plan; await create(key, r, plan); }
    else ({ list, owed, now } = await look(key, r, plan, { theirs, shown, quiet: putBack }));
    const has = (field) => {
      if (putBack) return r.seen[field] ?? plan[field];
      return !exact && r.given?.[field] != null && r.given.over[field] === plan[field] ? r.given[field] : plan[field];
    };
    const name = has('name'), privacy = has('privacy');
    const aim = () => {
      const before = [...list, ...owed];
      old = new Set(before);
      target = putBack ? before : merge(before, { ...r, ids: plan.ids, exact })
        .filter((e) => old.has(e) || !(skip.has(e.id) || there.has(e.id)));
    };
    const held = () => { const got = new Set([...r.seen.ids, ...there]); return plan.ids.filter((id) => got.has(id)).length; };
    aim();
    if (!target.length && !putBack && now && (list.length || r.out.length)) throw ask(now, r, plan, compare(r, now), { added: [], removed: r.out, moved: false, name: null, privacy: null });
    const describe = async (details) => {
      r.step = { details };
      await put();
      const is = await service.describe(r.id, { ...details, privacyChanged: details.privacy !== r.seen.privacy });
      r.seen = { ...r.seen, name: is?.name ?? details.name, privacy: is?.privacy ?? null };
      r.step = null; wrote = true;
    };
    // Fewer people are to see it: that comes before the songs, so that new ones are never open to more people than wanted.
    if (OPEN.indexOf(privacy) < OPEN.indexOf(r.seen.privacy) && service.next(list, target, r)) await describe({ name: r.seen.name, privacy });
    for (let next; (next = service.next(list, target, r));) {
      const { step, value } = next;
      if (step.over) {
        if (!exact && list.some((e) => service.fixed?.(e.id))) throw ask(now, r, plan, compare(r, now));
        // The list is about to be replaced as a whole. If anything happened to it since the look, look again instead.
        if (now?.version && (await service.version(r.id)) !== now.version) {
          if (++looks > 3) throw new Error(`The playlist keeps changing on ${where}. Try again in a moment.`);
          ({ list, owed, now } = await look(key, r, plan, { during: true, quiet: putBack }));
          aim();
          continue;
        }
      }
      if (step.write) {
        const left = target.slice(step.at + value.length).filter((e) => old.has(e));
        Object.assign(step, { fresh: value.filter((e) => !old.has(e)).map((e) => e.id), rest: left.map((e) => e.id) });
        const stays = new Set(target);
        step.gone = r.placed.filter((id) => [...old].some((e) => e.id === id && !stays.has(e)));
      }
      onProgress({ done: held(), total: plan.ids.length });
      r.step = step;
      await put();
      try {
        const made = await service.apply(r.id, step, value, r);
        if (step.add) { value.item = made ?? null; r.refused = r.refused.filter((id) => id !== step.add); }
        list = after(list, step, value);
        confirm(r);
        if (step.write) for (const e of value) old.add(e);
        wrote = true; tries = misses = 0; worked ||= !!(step.add || step.write);
      } catch (error) {
        const what = service.trouble?.(error);
        if (!error.ambiguous) r.step = null; // it certainly did not happen
        await put();
        if (what === 'unordered' && !r.unordered) r.unordered = true;
        else if (what === 'there') { there.add(step.add); aim(); }
        else if (['refused', 'unavailable'].includes(what) && step.add) {
          // Leave this one out and carry on. If the service takes nothing at all, the songs are not the problem.
          // A video that was refused before says nothing about the service today.
          if (what === 'refused' && !r.refused.includes(step.add)) refusals.push(step.add);
          skip.add(step.add);
          r.refused = [...new Set([...r.refused, step.add])];
          const none = plan.ids.every((id) => skip.has(id));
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
          ({ list, owed, now } = await look(key, r, plan, { during: true }));
          aim();
        } else throw error;
      }
    }
    // Last, because the time between the look and the first write should be short.
    if (name !== r.seen.name || (r.seen.privacy !== null && privacy !== r.seen.privacy)) await describe({ name, privacy });
    if (putBack) return null;
    const count = held(), left = plan.ids.filter((id) => !r.seen.ids.includes(id) && !there.has(id));
    onProgress({ done: count, total: plan.ids.length });
    const result = { url: address(r.id), name: r.seen.name, privacy: r.seen.privacy, wantedPrivacy: privacy, ids: plan.ids, count,
      refused: left.filter((id) => !r.out.includes(id)), out: left.filter((id) => r.out.includes(id)), already: !wrote, updated: !!r.asked, continued,
      stay: (r.asked?.ids || []).filter((id) => !plan.ids.includes(id) && r.seen.ids.includes(id)).length };
    Object.assign(r, { asked: plan, want: null, step: null, rest: [], ask: null, at: Date.now() },
      exact ? { out: [], loose: false, given: null } : {});
    await put();
    return result;
  }

  /** Before the app turns to a new playlist, the old one gets back what a cut-off rewrite still owes it. */
  async function settleDebt(key, r) {
    if (!r?.id || !(r.rest?.length || r.step?.rest?.length)) return;
    try { await run(key, r, { name: r.seen.name, privacy: r.seen.privacy, ids: [] }, { theirs: 'keep', putBack: true }); }
    catch (error) { if (error.known !== 'gone') throw error; }
  }
  /**
   * Save `plan`, or carry on with the unfinished one when there is none. A playlist that is already there is only changed with `mode`
   * 'update' and only copied with 'new'. `theirs` answers a 'changed' error for the state it had `shown`, and only for this one save.
   */
  async function save(key, plan, { mode = null, theirs = null, shown } = {}) {
    let r = structuredClone(load(key)), found = false, retry = false;
    if (r) for (const at of [r, r.before]) if (at) Object.assign(at, { rest: at.rest || [], ask: at.ask || null, given: at.given || null });
    if (r?.doubt && mode === 'update' && r.before) r = r.before;
    else if (r?.doubt) found = await settle(key, r).catch((error) => {
      if (mode === 'new' && ['uncertain', 'permission'].includes(error.known)) return false; // they said yes to another one
      throw error;
    });
    const open = found || !!r?.want;
    plan ??= r?.want;
    if (!plan) throw new Error('There is no unfinished save.');
    if (!r || (mode === 'new' && !found)) {
      await settleDebt(key, r);
      r = blank(plan, r?.id ? { ...r, want: null } : r?.before ?? null);
    } else if (r.id && !same(r.asked, plan)) {
      if (!open && mode !== 'update') throw known('saved', 'This playlist is already on ' + where + '.');
      retry = !same(r.want, plan);
    } else if (mode === 'update') retry = true; // asked for by hand, so refused songs get another chance
    return run(key, r, plan, { theirs, shown, continued: open && !!r.id, retry });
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
