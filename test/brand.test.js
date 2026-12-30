import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { HAS_LOGO } from '../src/ui/brand.js';
import { createEngine } from '../src/core/engine.js';
import { overview } from '../src/core/insights.js';
import { sampleLibrary } from '../src/core/sample.js';

test('the Spotify logo is used exactly when its file is there', () => {
  assert.equal(HAS_LOGO, existsSync(new URL('../assets/spotify-logo.svg', import.meta.url)));
});

test('top artists are pictured by songs that are not in the list beside them, where they have one', () => {
  const { topSongs, topArtists } = overview(createEngine(sampleLibrary().library)), listed = new Set(topSongs.slice(0, 12).map((t) => t.key));
  for (const a of topArtists) {
    assert.ok([a.best, ...a.more].every((t) => t.artist === a.name));
    if (listed.has(a.best.key)) assert.ok(a.more.every((t) => listed.has(t.key)), a.name);
  }
});
