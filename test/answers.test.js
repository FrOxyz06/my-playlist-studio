import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstMarked, performers, resembling, nextMarked } from '../src/ui/answers.js';

const songs = (...list) => list.map(([title, artist]) => ({ title, artist }));
test('a name typed without its signs and spaces finds it', () => {
  for (const [typed, title, artist] of [['acdc', 'Thunderstruck', 'AC/DC'], ['ac dc', 'Thunderstruck', 'AC/DC'], ['daftpunk', 'One More Time', 'Daft Punk'],
    ['theweeknd', 'Blinding Lights', 'The Weeknd'], ['kesha', 'TiK ToK', 'Ke$ha'], ['heyya', 'Hey Ya!', 'OutKast']]) {
    assert.equal(resembling(typed, songs([title, artist])).length, 1, typed);
  }
  assert.equal(resembling('zzqx vlorp', songs(['ZZX', 'Lind'], ['Z-zx', 'zz.3.x'])).length, 0, 'nonsense still finds nothing');
});
test('songs found by the name of their album are answers too', () => {
  const time = { title: 'Time', artist: 'Pink Floyd', album: 'The Dark Side of the Moon' };
  assert.equal(resembling('dark side of the moon', [time]).length, 1);
  assert.equal(resembling('zzqx vlorp', [time]).length, 0);
});
test('an artist stands above the songs only when several of the songs are theirs', () => {
  const found = songs(['Dummy', 'Portishead'], ['Roads', 'Portishead'], ['Portishead', 'Someone']);
  assert.deepEqual(performers('portishaed', found).map((a) => [a.name, a.several]), [['Portishead', true]]);
  assert.deepEqual(performers('jolene', songs(['Jolene', 'Dolly Parton'], ['Song', 'Jolene'])).map((a) => [a.name, a.several]), [['Jolene', false]]);
});
test('the arrow keys go around the list, and a guess is not marked while better answers are on their way', () => {
  assert.deepEqual([-1, 0, 1, 2].map((n) => nextMarked('ArrowDown', n, 3)), [0, 1, 2, 0]);
  assert.deepEqual([-1, 0, 1, 2].map((n) => nextMarked('ArrowUp', n, 3)), [2, 2, 0, 1]);
  const sure = [{ title: 'A' }], guess = [{ title: 'A', near: true }];
  assert.deepEqual([[sure, 'Searching'], [guess, 'Searching'], [guess, null], [[], null], [[], 'Searching']].map(([items, waiting]) => firstMarked(items, waiting)), [0, -1, 0, -1, -1]);
});
