import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confidence, forgetOldDetails, MONTH, nearSpotify, matchSpotify, pickVideo, scoreVideo, usable } from '../src/core/match.js';

// "Did it pick the song that was asked for?" Titles as the services really write them.
const uri = (n) => 'spotify:track:' + String(n).padStart(22, '0');
const item = (name, artists, more = {}) => ({ name, uri: uri(more.n ?? 1), artists: [artists].flat().map((a) => ({ name: a })), duration_ms: 200000, album: { name: more.album || 'Album' } });
const song = (title, artist, more) => ({ title, artist, durationMs: 200000, ...more });
const video = (title, channel, duration = 'PT3M20S') => ({ id: 'abcdefghijk', title, channel, duration });

test('Spotify: guests, remasters and edition notes are the same song', () => {
  for (const [want, got] of [
    [song('One Dance (feat. Wizkid & Kyla)', 'Drake'), item('One Dance', ['Drake', 'Wizkid', 'Kyla'])],
    [song('One Dance', 'Drake'), item('One Dance (feat. Wizkid & Kyla)', ['Drake', 'Wizkid', 'Kyla'])],
    [song('One Dance', 'Drake feat. Wizkid & Kyla'), item('One Dance', ['Drake', 'Wizkid', 'Kyla'])],
    [song('Sicko', 'Drake, Future'), item('Sicko', ['Future', 'Drake'])],
    [song('La vie en rose', 'Édith Piaf'), item('La vie en rose - Remasterisé en 2015', 'Édith Piaf')],
    [song('Heroes', 'David Bowie'), item('Heroes - 2017 Remaster', 'David Bowie')],
    [song('Wonderwall - Remastered', 'Oasis'), item('Wonderwall', 'Oasis')],
    [song('Live Forever', 'Oasis'), item('Live Forever - Remastered', 'Oasis')],
    [song('Violet', 'Hole'), item('Violet', 'Hole', { album: 'Live Through This' })],
    [song('EARFQUAKE', 'Tyler, The Creator'), item('EARFQUAKE', 'Tyler, The Creator')],
  ]) assert.ok(matchSpotify(want, [got]), want.title + ' / ' + got.name);
});
test('Spotify: another version is never taken for the original', () => {
  for (const got of [
    item('Hurt - Live', 'Johnny Cash'), item('Hurt (Live at Wembley, 1994)', 'Johnny Cash'), item('Hurt', 'Johnny Cash', { album: 'Live at San Quentin' }), item('Hurt', 'Johnny Cash', { album: 'MTV Unplugged' }),
    item('Hurt - Piano Version', 'Johnny Cash'), item('Hurt - Spotify Sessions', 'Johnny Cash'), item('Hurt', 'Hurt Tribute Band'), item('Hurt - Mixed', 'Johnny Cash'), item('Hurt - Remix', 'Johnny Cash'),
  ]) assert.equal(matchSpotify(song('Hurt', 'Johnny Cash'), [got]), null, got.name + ' on ' + got.album.name);
  // Long titles hide a short note: most words still match.
  const long = song('We Are Never Ever Getting Back Together', 'Taylor Swift');
  assert.equal(matchSpotify(long, [item(long.title + ' (Taylor’s Version)', 'Taylor Swift')]), null);
  assert.ok(matchSpotify(song(long.title + ' (Taylor’s Version)', 'Taylor Swift'), [item(long.title + ' (Taylor’s Version)', 'Taylor Swift')]));
  assert.ok(matchSpotify(song('Hurt', 'Johnny Cash', { album: 'Live at San Quentin' }), [item('Hurt', 'Johnny Cash', { album: 'Live at San Quentin' })]), 'the live album is what was played');
  assert.equal(matchSpotify(song('Sicko', 'Drake, Future'), [item('Sicko', 'Drake')]), null, 'everyone who was named must be there');
});
test('Spotify: what was refused is offered by name, closest first', () => {
  const found = nearSpotify(song('Hurt', 'Johnny Cash'), [
    item('Something Else', 'Johnny Cash', { n: 1 }), item('Hurt', 'Nine Inch Nails', { n: 2 }), item('Hurt - Live', 'Johnny Cash', { n: 3 }), item('Hurt - Live', 'Johnny Cash', { n: 4 }), item('Hurt - Piano Version', 'Johnny Cash', { n: 5 }), null,
  ]);
  assert.deepEqual(found.map((f) => [f.uri, f.why]), [[uri(3), 'Live version'], [uri(5), 'Piano version'], [uri(2), 'By Nine Inch Nails']]);
  assert.deepEqual(nearSpotify(song('Hurt', 'Johnny Cash'), undefined), []);
});
test('YouTube: a live or cover version is never used by itself', () => {
  const want = song('Creep', 'Radiohead');
  for (const [title, channel, other] of [
    ['Radiohead - Creep (Live at Reading 1994)', 'Radiohead', 'live'], ['Radiohead - Creep en vivo', 'Radiohead', 'live'], ['Radiohead - Creep | Later... Tiny Desk', 'NPR Music', 'live'], ['Radiohead - Creep', 'KEXP', 'live'],
    ['Creep - Radiohead (cover)', 'Some Singer', 'cover'], ['Radiohead - Creep (Official Audio) Karaoke', 'Radiohead', 'karaoke'], ['Radiohead - Creep (Remix)', 'Radiohead', 'remix'], ['Radiohead - Creep (Acoustic)', 'Radiohead', 'acoustic'],
  ]) {
    const scored = { ...video(title, channel), ...scoreVideo(want, video(title, channel)) };
    assert.equal(scored.other, other, title); assert.equal(usable(scored), false, title); assert.equal(usable({ ...scored, chosen: true }), true, 'a person may choose it');
  }
  const live = scoreVideo(song('Creep (Live)', 'Radiohead'), video('Radiohead - Creep', 'Radiohead'));
  assert.equal(usable(live), false, 'and the other way round');
  for (const [title, channel] of [['Creep', 'Radiohead - Topic'], ['Radiohead - Creep (Official Video)', 'Radiohead'], ['Radiohead - Creep (2009 Remaster)', 'Radiohead']]) assert.equal(usable(scoreVideo(want, video(title, channel))), true, title);
  assert.equal(usable(scoreVideo(song('One Dance (feat. Wizkid & Kyla)', 'Drake'), video('Drake - One Dance (feat. Wizkid & Kyla)', 'Drake'))), true);
});
test('YouTube: the original wins even when another version scores close, and a stranger’s upload is worth a look', () => {
  const want = song('Creep', 'Radiohead'), { id: _a, ...best } = pickVideo(want, [video('Radiohead - Creep (Live)', 'Radiohead'), { ...video('Radiohead Creep lyrics', 'Lyrics Home', 'PT4M'), id: 'zzzzzzzzzzz' }]);
  assert.equal(best.title, 'Radiohead Creep lyrics'); assert.equal(best.candidates.length, 2);
  assert.notEqual(confidence(scoreVideo(want, video('Radiohead - Creep', 'Jane Doe')).score), 'high', 'it may be somebody singing it');
  assert.equal(pickVideo(want, []), null);
});
test('YouTube details are gone after 30 days; the choice itself stays', () => {
  const at = Date.now() - MONTH - 1, old = { id: 'abcdefghijk', title: 'T', channel: 'C', duration: 'PT3M', notes: ['x'], score: 0.9, chosen: true, at, candidates: [{ id: 'b', title: 'U' }] };
  assert.deepEqual(forgetOldDetails(old), { id: 'abcdefghijk', score: 0.9, chosen: true, other: null, at });
  assert.equal(forgetOldDetails({ ...old, at: Date.now() - MONTH + 60000 }), null, 'nothing to change yet');
  assert.equal(forgetOldDetails(forgetOldDetails(old)), null, 'nothing left to remove');
  assert.equal(forgetOldDetails({ id: 'abcdefghijk', title: 'T' }).title, undefined, 'without a date it counts as old');
  assert.equal(forgetOldDetails({ ...old, notes: ['Looks like a live version'] }).other, 'live', 'a match saved before versions were noted');
});
test('a version word in the title or the artist’s name does not hide a version', () => {
  for (const [title, artist, video_, channel, right] of [
    ['Live and Let Die', 'Wings', 'Live And Let Die (Live)', 'Wings - Topic', 0], ['Live and Let Die', 'Wings', 'Live And Let Die (Remastered)', 'Wings - Topic', 1],
    ['Live Forever', 'Oasis', 'Oasis - Live Forever (Live at Knebworth)', 'OasisVEVO', 0], ['Live Forever', 'Oasis', 'Oasis - Live Forever (Official HD Remastered Video)', 'OasisVEVO', 1],
    ['Live Forever', 'Oasis', 'Live Forever live at Wembley', 'Oasis', 0], ['Lightning Crashes', 'Live', 'Lightning Crashes (Live at Woodstock)', 'Live - Topic', 0],
    ['Lightning Crashes', 'Live', 'Live - Lightning Crashes (Official Video)', 'Live', 1], ['Lightning Crashes', 'Live', 'Lightning Crashes', 'Live - Topic', 1],
    ['Cover Me', 'Bruce Springsteen', 'Cover Me (cover by Some Kid)', 'Some Kid', 0], ['Cover Me', 'Bruce Springsteen', 'Bruce Springsteen - Cover Me', 'Bruce Springsteen', 1],
    ['Piano Man', 'Billy Joel', 'Billy Joel - Piano Man (Official HD Video)', 'Billy Joel', 1], ['Demons', 'Imagine Dragons', 'Demons (Demo)', 'Imagine Dragons - Topic', 0],
    ['Love Story', 'Taylor Swift', "Love Story (Taylor's Version)", 'Taylor Swift - Topic', 0], ["Love Story (Taylor's Version)", 'Taylor Swift', 'Love Story (Taylor’s Version)', 'Taylor Swift - Topic', 1],
    ['Clocks', 'Coldplay', 'Clocks (Piano Version)', 'Coldplay - Topic', 0], ['Clocks', 'Coldplay', 'Clocks (Orchestral Version)', 'Coldplay - Topic', 0],
    ['Corazón Partío', 'Alejandro Sanz', 'Corazón partío (En Directo)', 'Alejandro Sanz - Topic', 0], ['Je veux', 'ZAZ', 'Je veux (en concert)', 'ZAZ - Topic', 0],
    ['夜に駆ける', 'YOASOBI', '夜に駆ける (ライブ)', 'YOASOBI - Topic', 0], ['夜に駆ける', 'YOASOBI', 'YOASOBI「夜に駆ける」 Official Music Video', 'YOASOBI', 1], ['봄날', 'BTS', '봄날 (라이브)', 'BTS - Topic', 0],
    ['Levels', 'Avicii', 'Avicii - Levels (Radio Edit)', 'AviciiOfficialVEVO', 1], ['Blue (Da Ba Dee)', 'Eiffel 65', 'Eiffel 65 - Blue (Da Ba Dee) (Official Video)', 'Eiffel 65', 1],
  ]) assert.equal(usable(scoreVideo({ title, artist }, { title: video_, channel, duration: 'PT3M' })), !!right, video_ + ' | ' + channel);
  assert.equal(pickVideo({ title: 'Love Story', artist: 'Taylor Swift' }, [video("Love Story (Taylor's Version)", 'Taylor Swift - Topic'), video('Taylor Swift - Love Story', 'TaylorSwiftVEVO')]).channel, 'TaylorSwiftVEVO');
});
test('Spotify: radio edits and film notes are the song; unknown notes and other versions are not', () => {
  for (const [title, artist, name, artists, right] of [
    ['Levels', 'Avicii', 'Levels - Radio Edit', 'Avicii', 1], ['Titanium', 'David Guetta', 'Titanium (feat. Sia) - Radio Edit', ['David Guetta', 'Sia'], 1],
    ['Get Lucky', 'Daft Punk', 'Get Lucky (feat. Pharrell Williams and Nile Rodgers) - Radio Edit', 'Daft Punk', 1], ['Let It Go', 'Idina Menzel', 'Let It Go (From "Frozen")', 'Idina Menzel', 1],
    ['Live and Let Die', 'Paul McCartney & Wings', 'Live and Let Die', 'Wings', 1], ['Live and Let Die', 'Wings', 'Live And Let Die - Live', 'Wings', 0], ['Lightning Crashes', 'Live', 'Lightning Crashes - Live', 'Live', 0],
    ['Cuando Nadie Me Ve A Mi Lado', 'Alejandro Sanz', 'Cuando Nadie Me Ve A Mi Lado (En Directo)', 'Alejandro Sanz', 0],
    ['Rockin Around The Christmas Tree Tonight Again', 'X Ambassadors', 'Rockin Around The Christmas Tree Tonight Again (Piano Mix)', 'X Ambassadors', 0],
  ]) assert.equal(!!matchSpotify({ title, artist }, [item(name, artists)]), !!right, name + ' for ' + title);
});
