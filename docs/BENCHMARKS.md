# Benchmarks

Run them yourself with `npm run bench -- path/to/your/history`. It prints totals, never song names.

## How it works

The benchmark stops the clock at ten monthly points in a listening history. At each one, both recommenders see only what came before and build 25-song playlists, five times each. The next 28 days say how good those were.

- **Favorites, Lately:** share of songs that were then played with interest.
- **Forgotten:** the same, but only for songs not played in the previous weeks. This is hard, because most such songs never return.
- **Seeded:** start from one song of a real listening session and count how many of the others are found.
- **Chance:** random eligible songs.

Settings were chosen on the first five months only. The last five are the *held-out* column. The interval is a bootstrap over months and p comes from a sign-flip test over months.

"1.0.21" is the old recommender, copied unchanged into `bench/legacy-engine.cjs`.

## A real listener

One year, about 30,000 plays of 3,400 songs, in the basic export format (no skip information). Totals only.

| Task | Chance | 1.0.21 | 2.0 | 2.0, held out | Difference | p |
| --- | --- | --- | --- | --- | --- | --- |
| Forgotten | 6.6% | 5.2% | **17.4%** | 19.2% | +12.2 (9.0 to 15.5) | .002 |
| Seeded | n/a | 19.3% | **22.2%** | 25.0% | +2.9 (1.5 to 4.4) | .012 |
| Favorites | 18.1% | 88.7% | 88.2% | 88.6% | -0.6 (-3.2 to 2.3) | .754 |
| Lately | 18.1% | 92.6% | 92.7% | 93.0% | +0.1 (-3.2 to 2.7) | 1.000 |

**Forgotten and Seeded improved. Favorites and Lately did not**: they were already close to the ceiling, and on the held-out months 2.0 scores slightly lower on both (88.6 against 90.6, 93.0 against 95.5), within noise.

What changed for those two is the shape of the list:

| | 1.0.21 | 2.0 |
| --- | --- | --- |
| Favorites: different artists | 79% | 90% |
| Favorites: same artist twice in a row, per playlist | 0.72 | 0 |
| Favorites: how often neighbouring songs belong together (0 to 1) | .195 | .385 |
| Favorites: songs that change on *Shuffle again* | 57% | 32% |
| Seeded: different artists | 100% | 88% |

Seeded has fewer artists on purpose, since a playlist from one song may include more by that artist. The lower change on shuffle is a trade: lists stay closer to your best songs.

## A made-up listener

The built-in sample, which has skip information. It was written alongside the recommender, so treat this as a check for mistakes and not as evidence.

| Task | 1.0.21 | 2.0 | p |
| --- | --- | --- | --- |
| Favorites | 81.4% | 86.7% | .002 |
| Lately | 91.8% | 92.5% | .391 |
| Forgotten | 20.1% | 31.4% | .002 |
| Seeded | 19.9% | 33.3% | .002 |

## Speed

200,000 plays (60 MB, about 33,000 songs), measured in the app on the development PC.

| | |
| --- | --- |
| Import, from file to saved | 1.7 s |
| Build a playlist | 31 to 39 ms |
| Search | 8 ms, about 0.1 s the first time |
| Longest pause of the window during all of this | 27 ms |
| Reopen the app to a visible playlist | 1.1 s |
| Stored size | 3.4 MB, against about 20 MB as JSON |

## What this does not show

- One real person. Another listener may see different numbers.
- Playing a song again is a stand-in for liking it.
- Songs you have never played are not covered: nothing in a history can say whether you would have liked them.
- Ten months overlap in the history they learn from, so p-values are approximate.

A small learned model was also tried. It gained 1.6 points on favorites and nothing on forgotten songs, so it was left out.
