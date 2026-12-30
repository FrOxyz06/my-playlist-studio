import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownLink, website } from '../src/core/links.js';

/* Anyone can edit Wikidata, so an address from there is not trusted until it was read closely. */

test('links: known services open by their exact name or a real part of it, everything else does not', () => {
  for (const url of ['https://en.wikipedia.org/wiki/Prince_(musician)', 'https://commons.wikimedia.org/wiki/File:N.jpg', 'https://www.instagram.com/prince/',
    'https://creativecommons.org/licenses/by-sa/4.0/', 'https://musicbrainz.org/release-group/x', 'https://www.youtube.com/channel/UC1', 'https://bjork.bandcamp.com/',
    'https://open.spotify.com/artist/1', 'https://support.spotify.com/x', 'https://github.com/x', 'https://listenbrainz.org/', 'https://www.last.fm/api', 'https://console.cloud.google.com/x']) {
    assert.equal(knownLink(url), url);
  }
  for (const url of ['http://en.wikipedia.org/', 'https://wikipedia.org.evil.example/', 'https://notwikipedia.org/', 'https://evil-bandcamp.com/', 'https://wikipedia.org@evil.example/',
    'https://evil.example/wikipedia.org', 'https://user@wikipedia.org/', 'https://wikipedia.org:8443/', 'https://wikipedia.org./', 'https://gist.github.com/x', 'https://evil.example#.spotify.com',
    'https://evil.example\\.spotify.com/', 'javascript:alert(1)//spotify.com', 'file:///C:/Windows/x.exe', 'spotify:track:1', '//spotify.com/', '', null, undefined, {}, ['https://spotify.com/']]) {
    assert.equal(knownLink(url), null, String(url));
  }
});
test('links: the website of an artist is https on a public name, and says where it leads', () => {
  assert.deepEqual(website('https://www.sade.com/tour?x=1'), { url: 'https://www.sade.com/tour?x=1', host: 'sade.com' });
  assert.deepEqual(website('https://БЪЛГАРИЯ.example.com'), { url: 'https://xn--80abgvm6a7d2b.example.com/', host: 'xn--80abgvm6a7d2b.example.com' }, 'letters that look like others are spelled out');
  assert.equal(website('https://sade.com:443/').url, 'https://sade.com/');
  for (const url of ['http://sade.com/', 'https://open.spotify.com@evil.example/', 'https://a:b@sade.com/', 'https://sade.com:8443/', 'https://127.0.0.1/', 'https://2130706433/',
    'https://0x7f.1/', 'https://192.168.1.1/', 'https://[::1]/', 'https://[fe80::1]/', 'https://localhost/', 'https://app.localhost/', 'https://router/', 'https://printer.local/',
    'https://nas.lan/', 'https://x.internal/', 'https://x.home.arpa/', 'https://hidden.onion/', 'https://x.test/', 'https://sade.com./', 'https://', 'https:///', 'ftp://sade.com/', 'javascript:alert(1)',
    'data:text/html,x', 'file://sade.com/x', ' ', 'sade.com', 'https://sade.com/' + 'a'.repeat(3000), null, 7]) assert.equal(website(url), null, String(url).slice(0, 60));
});
