/** What to choose when a history holds too few songs. Only advice that can still help with this recipe. */
export function widen({ period, moment, flavor, seeds }, capped) {
  const other = !period && !moment && !seeds.length && flavor !== 'favorites';
  const ways = [period && 'a longer time', moment && 'any time of day', capped && 'more songs by one artist', other && 'Favorites'].filter(Boolean);
  return ways.length ? ' For more, choose ' + ways.join(' or ') + '.' : ' That is everything.';
}

/**
 * Why a playlist from artists holds so few songs by them. `artists` are those who fall short, [{ name, got }]. `from` says where songs were
 * looked for: 'history', 'new' or 'both'.
 */
export function fewOwn({ artists, from }) {
  const some = artists.filter((a) => a.got), none = artists.filter((a) => !a.got).map((a) => a.name), held = from === 'history';
  const list = (parts, type = 'conjunction') => new Intl.ListFormat('en-GB', { type }).format(parts), rest = ', so others fill the rest.';
  if (!some.length) return (held ? `Your history holds no songs by ${list(none, 'disjunction')}` : `No songs by ${list(none, 'disjunction')} were found`) + rest;
  const parts = some.map(({ name, got }, i) => (got === 1 ? 'one' : got) + (i ? '' : got === 1 ? ' song' : ' songs') + ' by ' + name);
  const what = 'only ' + list([...parts, ...(none.length ? ['none by ' + list(none, 'disjunction')] : [])]);
  return (held ? 'Your history holds ' + what : `${what.replace('only', 'Only')} ${artists.length === 1 && some[0].got === 1 ? 'was' : 'were'} found`) + rest;
}
