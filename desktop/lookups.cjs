'use strict';
/** What a connection that broke off is called here. Refused redirects, time limits and certificates are not among them. */
const DROPPED = new RegExp('^net::ERR_(' + [
  'CONNECTION_(RESET|CLOSED|REFUSED|ABORTED|FAILED)', 'EMPTY_RESPONSE', 'CONTENT_LENGTH_MISMATCH', 'INCOMPLETE_CHUNKED_ENCODING',
  'SOCKET_NOT_CONNECTED', 'NETWORK_CHANGED', 'NAME_NOT_RESOLVED', 'HTTP2_\\w+', 'QUIC_PROTOCOL_ERROR',
].join('|') + ')$');
/** Node's fetch reports a dropped connection as a TypeError, and server/sources/net.js tries those once more. */
const likeNode = (error) => (DROPPED.test(error?.message) ? new TypeError('fetch failed', { cause: error }) : error);
async function* parts(body) { try { yield* body; } catch (error) { throw likeNode(error); } }

/**
 * The way out for lookups: a browser session of their own, only in memory, without cache or cookies and apart from the window.
 * Node's fetch waits for the IPv6 name of every new host, which some networks leave unanswered for many seconds. This one does not.
 */
exports.createLookups = (sessions) => {
  const own = sessions.fromPartition('lookups', { cache: false });
  return {
    async fetch(url, options = {}) {
      const headers = new Headers(options.headers);
      if (!headers.has('Accept-Language')) headers.set('Accept-Language', '*'); // otherwise it tells the language of this computer
      try {
        const response = await own.fetch(url, { ...options, headers, credentials: 'omit' });
        return response.body ? new Response(ReadableStream.from(parts(response.body)), response) : response;
      } catch (error) { throw likeNode(error); }
    },
    forget: () => Promise.all([own.clearStorageData(), own.clearCache(), own.clearHostResolverCache()]),
  };
};
