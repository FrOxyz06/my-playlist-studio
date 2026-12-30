/** What to choose when a history holds too few songs. Only advice that can still help with this recipe. */
export function widen({ period, moment, flavor, seeds }, capped) {
  const other = !period && !moment && !seeds.length && flavor !== 'favorites';
  const ways = [period && 'a longer time', moment && 'any time of day', capped && 'more songs by one artist', other && 'Favorites'].filter(Boolean);
  return ways.length ? ' For more, choose ' + ways.join(' or ') + '.' : ' That is everything.';
}
