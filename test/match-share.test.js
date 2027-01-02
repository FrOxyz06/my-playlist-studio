import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confidence, matchSpotify, rankVideos, scoreVideo, secondsOf } from '../src/core/match.js';
import { decodePlaylist, decodeTaste, encodePlaylist, encodeTaste, spotifyUrl, toCsv, decodeGenres, encodeGenres, toLinks } from '../src/core/share.js';
import { fileName } from '../src/ui/kit.js';

const uri = (c) => 'spotify:track:' + c.repeat(22), song = { title: 'Song', artist: 'Artist', durationMs: 180000 };
const video = (title, channel, duration = 'PT3M') => ({ id: 'abcdefghijk', title, channel, duration });

test('Spotify matching keeps the artist and version and refuses near misses', () => {
  const item = (name, artist, c, more = {}) => ({ name, uri: uri(c), artists: [{ name: artist }], duration_ms: 180000, ...more });
  assert.equal(matchSpotify(song, [item('Song', 'Someone Else', 'a'), item('Song (Live)', 'Artist', 'b'), item('Song - 2011 Remaster', 'Artist', 'c')]).uri, uri('c'));
  assert.equal(matchSpotify({ ...song, title: 'Song (Live)' }, [item('Song', 'Artist', 'a')]), null);
  assert.equal(matchSpotify(song, [item('A Different Song Entirely', 'Artist', 'a')]), null);
  assert.equal(matchSpotify(song, [item('Song', 'Artist', 'a', { is_playable: false })]), null);
  assert.equal(matchSpotify(song, undefined), null);
});
test('official audio is trusted; covers, live cuts, loops and wrong lengths are flagged with a reason', () => {
  const best = scoreVideo(song, video('Song', 'Artist - Topic'));
  assert.equal(confidence(best.score), 'high'); assert.ok(best.notes.includes('Official audio'));
  for (const [v, note] of [[video('Artist - Song (cover by Me)', 'Me'), /cover/], [video('Artist - Song (Live at Wembley)', 'Artist'), /live/], [video('Artist - Song 1 hour loop', 'Loops', 'PT1H'), /extended/], [video('Something Else', 'Artist'), /Title differs/], [video('Song', 'Stranger'), /Artist not named/], [video('Artist - Song slowed + reverb', 'Vibes'), /slowed/]]) {
    const r = scoreVideo(song, v);
    assert.notEqual(confidence(r.score), 'high', v.title); assert.match(r.notes.join(), note);
  }
  assert.equal(confidence(scoreVideo({ ...song, title: 'Song (Live)' }, video('Artist - Song (Live)', 'Artist')).score), 'high');
  assert.equal(confidence(scoreVideo({ title: 'Live Forever', artist: 'Oasis' }, video('Oasis - Live Forever', 'Oasis')).score), 'high', 'a title word is not a version');
  assert.equal(rankVideos(song, [video('Song cover', 'X'), video('Song', 'Artist - Topic')])[0].channel, 'Artist - Topic');
  assert.equal(secondsOf('PT1H2M3S'), 3723);
});

const track = { title: 'Song', artist: 'Artist', uri: uri('a'), durationMs: 1000, plays: 44, reason: { text: 'Played 44 times' }, date: 5, token: 'secret' };
test('a shared playlist keeps order and drops plays, dates, reasons and anything secret', () => {
  const text = encodePlaylist('Mine', [track, { title: 'Two', artist: 'B' }]);
  assert.ok(!/44|secret|date|reason/.test(text));
  assert.deepEqual(decodePlaylist(text).tracks.map((t) => t.title), ['Song', 'Two']);
});
test('wrong, empty, hostile or oversized files are refused', () => {
  const file = (v) => JSON.stringify({ format: 'playlist-studio', version: 1, name: 'X', tracks: [{ title: 'S', artist: 'A' }], ...v });
  for (const bad of ['nope', '[]', file({ version: 2 }), file({ tracks: [] }), file({ tracks: [{ title: '' }] }), file({ name: 'a\u0000b' }), 'x'.repeat(5 * 1024 * 1024 + 1)]) assert.throws(() => decodePlaylist(bad));
  const [clean] = decodePlaylist(file({ tracks: [{ title: 'S', artist: 'A', uri: 'javascript:alert(1)', account: 'me' }] })).tracks;
  assert.deepEqual(Object.keys(clean).sort(), ['artist', 'key', 'title']);
});
test('a taste card shares strengths from 1 to 10 and nothing else about listening', () => {
  const text = encodeTaste('Sam', [{ ...track, weight: 8 }, { title: 'Two', artist: 'B', weight: 0.1 }]), card = decodeTaste(text);
  assert.deepEqual(card.songs.map((s) => s.strength), [10, 1]);
  assert.ok(!/plays|date|reason|secret/.test(text));
  assert.throws(() => decodeTaste(encodePlaylist('Mine', [track])), /taste card/);
});
test('spreadsheet cells cannot run as formulas and quotes survive', () => {
  const csv = toCsv([{ title: '=HYPERLINK("x")', artist: 'A "B"', reason: { text: 'ok' } }]);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/); assert.match(csv, /"A ""B"""/);
  assert.equal(spotifyUrl(track), 'https://open.spotify.com/track/' + 'a'.repeat(22));
  assert.match(spotifyUrl({ title: 'S&T', artist: 'A' }), /search\/A%20S%26T$/);
});

test('tribute acts and karaoke channels are not the artist', () => {
  const item = (artist, album = 'X') => ({ name: 'Hello', uri: uri('a'), artists: [{ name: artist }], album: { name: album } }), hello = { title: 'Hello', artist: 'Adele' };
  for (const [artist, album] of [['Adele Tribute Band'], ['Adelene'], ['Karaoke Adele'], ['Adele', 'Karaoke Hits']]) assert.equal(matchSpotify(hello, [item(artist, album)]), null, artist);
  assert.ok(matchSpotify({ title: 'Hello', artist: 'Bob Marley' }, [item('Bob Marley & The Wailers')])); assert.ok(matchSpotify({ title: 'Hello', artist: 'Tribute' }, [item('Tribute')]));
  for (const channel of ['Adele Karaoke', 'Adelene', 'Sing King Karaoke', 'Adele Covers']) assert.notEqual(confidence(scoreVideo(hello, video('Adele - Hello', channel)).score), 'high', channel);
  for (const channel of ['AdeleVEVO', 'Adele', 'Adele Official', 'Adele - Topic']) assert.equal(confidence(scoreVideo({ ...hello, durationMs: 180000 }, video('Hello', channel)).score), 'high', channel);
});
test('links from other people are marked for checking, and odd names do not stop an export', () => {
  assert.equal(decodePlaylist(encodePlaylist('Mine', [track])).tracks[0].unchecked, true);
  assert.equal(decodeTaste(encodeTaste('Sam', [{ ...track, weight: 1 }])).songs[0].unchecked, true);
  const [odd] = decodePlaylist(encodePlaylist('Mine', [{ title: 'a\u0007b' + 'x'.repeat(900), artist: 'A' }])).tracks; assert.equal(odd.title.length, 500); assert.ok(odd.title.startsWith('a b'));
});
test('a playlist name cannot choose the type of a downloaded file', () => {
  assert.equal(fileName('x'.repeat(100) + '.hta', '.csv'), 'x'.repeat(80) + '.csv');
  assert.equal(fileName('a/b:c\u202e..', '.csv'), 'a_b_c_.csv'); assert.equal(fileName('...', '.playlist.json'), 'Playlist.playlist.json');
});
test('genre files round-trip, open version 1 files, and refuse anything else', () => {
  assert.deepEqual(decodeGenres(encodeGenres({ 'artist a': ['Jazz', 'jazz ', 'soul'] })), [['artist a', ['jazz', 'soul']]]);
  assert.deepEqual(decodeGenres('{"version":1,"labels":{"Beyoncé":["R&B"],"empty":[]}}'), [['Beyoncé', ['r&b']]]);
  for (const bad of ['{}', '[]', 'x', '{"version":2,"labels":{}}', '{"version":1,"labels":[]}', '{"version":1,"labels":{"a":"jazz"}}', '{"version":1,"labels":{"a":[1]}}', JSON.stringify({ version: 1, labels: { ['a'.repeat(301)]: ['x'] } })]) assert.throws(() => decodeGenres(bad), undefined, bad);
});
test('song links name every song and never carry anything but Spotify addresses', () => {
  assert.equal(toLinks([{ title: 'A', artist: 'B', uri: 'spotify:track:' + '1'.repeat(22) }, { title: 'C&D', artist: 'E', uri: 'https://evil.example' }]), 'A by B\nhttps://open.spotify.com/track/' + '1'.repeat(22) + '\n\nC&D by E\nhttps://open.spotify.com/search/E%20C%26D');
});
