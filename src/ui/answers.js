import { arrange } from '../core/search.js';

const CLOSE = 'Close to what you typed';
/**
 * The order of answers in every search. Enter takes the first one, so the best guess of what someone means comes first:
 * 1. what they play themselves and typed exactly,
 * 2. all music, but only when it holds a well-known name (`famous`) spelled exactly as typed,
 * 3. what they play themselves and nearly typed (`near`), because a slip is likelier than a stranger with that name,
 * 4. all music otherwise.
 * Takes and returns groups, [heading, items]. Items have a title and a detail.
 */
export function inOrder(query, [heading, mine], outside = ['', []]) {
  const exact = [heading, mine.filter((x) => !x.near)], close = [CLOSE, mine.filter((x) => x.near)];
  // `arrange` puts a third group in between when one of the names fits as typed.
  const named = arrange(query, close, ['', outside[1].filter((x) => x.famous)]).length > 2;
  return named ? [exact, outside, close] : [exact, close, outside];
}
