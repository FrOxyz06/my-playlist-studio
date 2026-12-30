/* Which addresses may be opened in the browser. Some come from databases that anyone can edit, so each is read closely first. */

/** Services the app names itself. A name that starts with a dot stands for all its parts too. */
const KNOWN = ['.spotify.com', '.youtube.com', '.wikipedia.org', '.wikimedia.org', '.creativecommons.org', '.musicbrainz.org', '.instagram.com', '.bandcamp.com',
  'www.last.fm', 'console.cloud.google.com', 'listenbrainz.org', 'github.com'];
/** Names that only mean something inside a home, an office or one computer. */
const PRIVATE = /\.(local|localhost|localdomain|lan|home|corp|internal|intranet|private|arpa|test|invalid|example|onion)$/;

/** An https address without a user name or port, or null. */
function plain(address) {
  if (typeof address !== 'string' || address.length > 2000) return null;
  let url;
  try { url = new URL(address); } catch { return null; }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
}
/** The address of a service the app knows, ready to be opened, or null. */
export function knownLink(address) {
  const url = plain(address), fits = (name) => (name[0] === '.' ? url.hostname === name.slice(1) || url.hostname.endsWith(name) : url.hostname === name);
  return url && KNOWN.some(fits) ? url.href : null;
}
/** The website of an artist: { url, host }, or null. The host is for the eye: it says where the address leads, whatever it is called. */
export function website(address) {
  const url = plain(address), name = url?.hostname;
  // Numbers and names without a dot are machines nearby, not websites.
  if (!url || !/^([a-z0-9_-]+\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(name) || PRIVATE.test(name)) return null;
  return { url: url.href, host: name.replace(/^www\./, '') };
}
