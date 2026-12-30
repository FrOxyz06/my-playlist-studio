import { MBID } from './net.js';

/*
 * What someone agreed to. The first text said that artist names and what is typed in a search go to Wikidata. The second one, TERMS,
 * adds song names there, and artist names to Wikipedia. Every request passes here, so a new question cannot forget to ask.
 */

export const TERMS = 2;
/** Whether the page says that this text, or a later one, was agreed to. Anything unclear is a no. */
export const agreedTo = (terms) => /^\d{1,4}$/.test(terms || '') && Number(terms) >= TERMS;

/** The only texts in a question to Wikidata that are not about anyone. */
const OURS = new Set(['en', 'mul', 'None', 'spotify', 'photo', 'genre', 'name', 'website', 'youtube', 'instagram', 'bandcamp', 'wikipedia', 'band', 'works']);
/** A question about nothing but ids. Whatever else it holds may be a name, so then it is not. */
function onlyIds(query) {
  const texts = [...query.matchAll(/"([^"]*)"(@?)/g)], rest = query.replace(/"[^"]*"/g, '').replaceAll('<https://en.wikipedia.org/>', '');
  return texts.every(([, text, language]) => !language && (OURS.has(text) || MBID.test(text))) && !/["'#]|<\w+:/.test(rest);
}
/** Whether a request may only go out after a yes to the second text. `typed`: it holds what someone typed in a search, and no other name. */
export function needsYes(url, body, typed) {
  const { hostname: host, pathname, searchParams } = new URL(url), at = (name) => host === name || host.endsWith('.' + name);
  if (at('wikipedia.org')) return true;
  if (!at('wikidata.org') || typed) return false;
  const query = (body instanceof URLSearchParams ? body : searchParams).get('query');
  return pathname !== '/sparql' || !query || !onlyIds(query);
}
export const notAgreed = () => Object.assign(new Error('not agreed'), { notAgreed: true });
/** For a question that was left out: like "does not know". It is never kept, because it is not an answer. Failures stay failures. */
export const unasked = (error) => { if (error.notAgreed) return null; throw error; };
