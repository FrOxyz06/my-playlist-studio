# Benchmarks

Run them yourself with `npm run bench -- path/to/your/history`. It prints totals, never song names.

## How it works

The benchmark stops the clock at ten monthly points in a listening history. At each one, both recommenders see only what came before and build 25-song playlists, five times each. The next 28 days say how good those were.

- **Favorites, Lately:** share of songs that were then played with interest.
- **Forgotten:** the same, but only for songs not played in the previous weeks. This is hard, because most such songs never return.
- **Seeded:** start from one song of a real listening session and count how many of the others are found.
- **Chance:** random eligible songs.

Settings were chosen on the first five months only. The last five are the *held-out* column. The interval is a bootstrap over months and p comes from a sign-flip test over months.

"1.0.21" is the old recommender, copied unchanged into `bench/legacy-engine.cjs` and, for playlists from a song, `bench/legacy-seeded.cjs`.

**Correction, December 2026.** Seeded was first compared with a fallback that 1.0.21 only used when online discovery found nothing (19.3%). The table now uses what 1.0.21 really shows after someone picks a song. This also revealed that 2.0 drifted from the chosen song to overall favorites, which has been changed; see below.

**Second correction, December 2026.** Song lengths were estimated from the whole history, including plays after the clock stopped, so 2.0 saw a trace of the future. An automated review of the pull request found it. A test now guards against it and the two result tables were measured again. Forgotten went from 17.4% to 16.5% and Seeded from 20.2% to 20.0%. The table on staying close to a chosen song was not measured again.

## A real listener

One year, about 30,000 plays of 3,400 songs, in the basic export format (no skip information). Totals only.

| Task | Chance | 1.0.21 | 2.0 | 2.0, held out | Difference | p |
| --- | --- | --- | --- | --- | --- | --- |
| Forgotten | 6.7% | 5.2% | **16.5%** | 19.2% | +11.3 (7.8 to 15.1) | .002 |
| Seeded | n/a | 9.9% | **20.0%** | 22.0% | +10.1 (7.3 to 12.9) | .002 |
| Favorites | 18.2% | 88.7% | 88.9% | 89.9% | +0.2 (-2.1 to 2.8) | .955 |
| Lately | 18.2% | 92.6% | 93.0% | 93.4% | +0.4 (-2.6 to 2.8) | .844 |

**Forgotten and Seeded improved. Favorites and Lately did not**: they were already close to the ceiling, and on the held-out months 2.0 scores slightly lower on both (89.9 against 90.6, 93.4 against 95.5), within noise.

What changed for those two is the shape of the list:

| | 1.0.21 | 2.0 |
| --- | --- | --- |
| Favorites: different artists | 79% | 90% |
| Favorites: same artist twice in a row, per playlist | 0.72 | 0 |
| Favorites: how often neighbouring songs belong together (0 to 1) | .195 | .382 |
| Favorites: songs that change on *Different songs* | 57% | 34% |
| Seeded: different artists | 44% | 78% |
| Seeded: songs by the starting song's artist | 55% | 19% |

The lower change on shuffle is a trade: lists stay closer to your best songs.

That was one new list against the next. The button itself now leaves out what it showed before, see *Different songs* below.

### Staying close to a chosen song

Seeded rewards guessing what comes next, and favorites are always a good guess. Judged on that number alone, 2.0 filled a playlist with favorites whatever song it started from. It now gives up about two points to stay closer. Twelve settings were compared over 690 starting songs, and this one was chosen for the balance, not for the highest score.

| | Before | Now |
| --- | --- | --- |
| Rest of the sitting found, held-out months | 24.3% | 21.5% |
| Songs by the same artist | 2% | 19% |
| Songs from the listener's 100 biggest favorites | 68% | 49% |
| By the same artist or played near the song | 89% | 96% |
| The same, for songs played fewer than four times | 49% | 73% |

These were measured without the final ordering and averaged over starting songs instead of months, so the first row differs slightly from the table above. Whether the result feels closer has not been tested with listeners.

## A made-up listener

The built-in sample, which has skip information. It was written alongside the recommender, so treat this as a check for mistakes and not as evidence.

| Task | 1.0.21 | 2.0 | p |
| --- | --- | --- | --- |
| Favorites | 81.4% | 86.7% | .002 |
| Lately | 91.8% | 92.5% | .391 |
| Forgotten | 20.1% | 31.4% | .002 |
| Seeded | 34.7% | 35.7% | .248 |

### Different songs

The button used to rebuild the list with a little chance: 18% of the favorites changed. Now it leaves out every song it has shown, as long as songs remain that score at least 60% of the last song on an ordinary list. After that the ones shown longest ago come back, and the page says so. Measured on the made-up listener, who has only 278 songs:

| Share played again within four weeks, after pressing 0 to 6 times | Changed each time | Chance |
| --- | --- | --- |
| Favorites: 87, 70, 68, 56, 56, 75, 72% | 100% | 52% |
| Lately: 92, 75, 70, 78, 78, 73, 73% | 100% | 52% |
| Forgotten: 32, 26, 31, 27, 30, 26, 32% | 74% | 26% |

The first list is as good as before. The next ones score lower because the best songs have just been shown. A lower limit than 60% fell below chance after six presses. In the early months *Forgotten* has too few songs to change them all. Not measured on a real history.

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
