# Benchmarks

Run them yourself. They print totals, never song names.

| Command | What it does |
| --- | --- |
| `npm run bench -- path/to/your/history` | A real history |
| `npm run bench -- --listener=all` | The sample and four generated listeners |
| `npm run bench -- --task=speed` | 200,000 plays |
| `node bench/discovery.js` | New music. Asks ListenBrainz for about 50 lists the first time |

## How it works

The benchmark stops the clock at ten monthly points in a listening history. At each one, both recommenders see only what came before and build 25-song playlists, five times each. The next 28 days say how good those were.

- **Favorites, Lately:** share of songs that were then played with interest.
- **Forgotten:** the same, but only for songs not played in the previous weeks. This is hard, because most such songs never return.
- **Seeded:** start from one song of a real listening session and count how many of the others are found.
- **Chance:** random eligible songs.
- **Simple rules:** plays that fade over 6 weeks, plays that fade over 6 months, and most played. For *Forgotten* they choose among songs not played lately. They get the same limit of songs per artist, and no other help.

Settings were chosen on the first five months only. The last five are the *held-out* column. The interval is a bootstrap over months and p comes from a sign-flip test over months.

"1.0.21" is the old recommender, copied unchanged into `bench/legacy-engine.cjs` and, for playlists from a song, `bench/legacy-seeded.cjs`.

**Correction, December 2026.** Seeded was first compared with a fallback that 1.0.21 only used when online discovery found nothing (19.3%). The table now uses what 1.0.21 really shows after someone picks a song. This also revealed that 2.0 drifted from the chosen song to overall favorites, which has been changed; see below.

**Second correction, December 2026.** Song lengths were estimated from the whole history, including plays after the clock stopped, so 2.0 saw a trace of the future. An automated review of the pull request found it. A test now guards against it and the two result tables were measured again. Forgotten went from 17.4% to 16.5% and Seeded from 20.2% to 20.0%. The table on staying close to a chosen song was not measured again.

## Against simple rules

The earlier 2.0 beat 1.0.21 but was never compared with just counting plays. When it was, counting won almost everywhere. *Favorites*, *Lately* and *Forgotten* now learn from the listener's own past months which way of counting works for them, and keep the rules about artists and order.

### The listeners

All are made up. The sample was written alongside the recommender. The other four were written before this change, to break its assumptions, and are in `bench/listeners.js`.

| | Habit |
| --- | --- |
| Sample | The built-in sample |
| Albums | Plays whole records in order, chosen by mood or because they are new |
| Loops | Plays one song until tired of it, brings some back at random, and leaves the radio on |
| Routines | Fixed playlists for work, sport and Sundays, a few songs swapped now and then, holiday and December lists |
| Explorer | A new scene every few weeks, keeps a few finds |

### Result on held-out months

Points above or below the best simple rule, over five new random versions of each listener. Nothing was adjusted after seeing these. The best rule is picked afterwards for each row, which favors the rules.

| | Favorites, before | now | Lately, before | now | Forgotten, before | now |
| --- | --- | --- | --- | --- | --- | --- |
| Sample | -3.8 | -0.6 | -1.0 | -0.7 | -4.2 | -0.3 |
| Albums | -1.2 | +2.2 | +0.5 | +3.1 | -2.2 | **-1.4** |
| Loops | -1.2 | -0.3 | -0.9 | **-2.4** | -0.4 | +0.2 |
| Routines | -4.7 | +0.8 | -1.2 | +0.3 | -16.6 | +7.4 |
| Explorer | -1.7 | **-3.1** | -7.8 | **-3.3** | -0.3 | 0.0 |
| Average | -2.5 | -0.2 | -2.1 | -0.6 | -4.8 | +1.2 |

**A simple rule still wins in places.** For the explorer, most played is about three points better on *Favorites* and *Lately*. For loops, fading over 6 weeks is better on *Lately*, and the earlier 2.0 was too. On the sample, every list is still slightly behind. No single rule is best for everyone: fading over 6 weeks mostly leads on the sample and routines, most played leads for the explorer.

What the rules do not do is make a list that plays well. On the sample, the best one repeats an artist back to back 1.5 times per playlist, and 2.0 never does.

### The standard run

`npm run bench -- --listener=all`, held-out months, share of songs played in the next 28 days.

| | Chance | Fading, 6 weeks | Fading, 6 months | Most played | 1.0.21 | 2.0 | 2.0 against the best rule |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sample, Favorites | 48.0 | **96.0** | 90.4 | 65.6 | 84.2 | 93.9 | -1.7, p = .23 |
| Sample, Lately | 48.0 | **96.0** | 90.4 | 65.6 | 93.1 | 95.5 | -0.4, p = .81 |
| Sample, Forgotten | 23.3 | **37.6** | 35.2 | 29.6 | 13.8 | 36.0 | -2.8, p = .047 |
| Albums, Favorites | 19.2 | 32.8 | 23.2 | 16.8 | 28.2 | **37.4** | +2.6, p = .43 |
| Albums, Lately | 19.2 | 32.8 | 23.2 | 16.8 | 29.1 | **40.6** | +3.5, p = .32 |
| Albums, Forgotten | 13.1 | **19.2** | 14.4 | 15.2 | 16.5 | 11.4 | -4.4, p = .17 |
| Loops, Favorites | 0.4 | **11.2** | 8.8 | 4.8 | 8.0 | 10.4 | -1.6, p = .31 |
| Loops, Lately | 0.4 | **11.2** | 8.8 | 4.8 | 9.4 | 7.5 | -3.2, p = .016 |
| Loops, Forgotten | 0.1 | 5.6 | **7.2** | 4.8 | 4.6 | 6.7 | -0.2, p = .50 |
| Routines, Favorites | 34.8 | **94.4** | 85.6 | 60.8 | 80.6 | 94.1 | -1.3, p = .17 |
| Routines, Lately | 34.8 | **94.4** | 85.6 | 60.8 | 92.0 | 93.9 | -1.0, p = .38 |
| Routines, Forgotten | 4.0 | 10.4 | 1.6 | 0.0 | 0.0 | **20.0** | +8.9, p = .002 |
| Explorer, Favorites | 5.5 | 75.2 | 77.6 | **78.4** | 77.4 | 74.7 | -3.4, p = .13 |
| Explorer, Lately | 5.5 | 75.2 | 77.6 | **78.4** | 74.7 | 74.1 | -4.6, p = .031 |
| Explorer, Forgotten | 0 | 0 | 0 | 0 | 0 | 0 | nothing came back |

The last column covers all ten months, the others the held-out five.

### Starting from a song

Held-out months, share of the rest of a real sitting found.

| | 1.0.21 | 2.0 |
| --- | --- | --- |
| Sample | 35.9 | **38.5** |
| Albums | **83.5** | 61.4 |
| Loops | 0 | 0 |
| Routines | 41.0 | **51.9** |
| Explorer | 54.6 | 55.6 |

**1.0.21 is much better for someone who plays whole records.** It fills the list with the chosen artist, and 2.0 limits how many songs one artist gets.

### Different songs

The button used to leave out everything it had shown, as long as the remaining songs scored at least 60% of an ordinary list. With a small history the good songs ran out and the lists fell close to chance. Now the songs on screen always make way, songs shown earlier are held back less with every press, and good ones return sooner.

Nine rules were compared over six presses on the tuning months of all five listeners. Always putting unseen songs first, down to a limit of 60%, gave 54.3% on average, 47.8% at the worst press and 96 different songs out of 175. A limit of 80% gave 58.0%, 52.0% and 67 songs. The chosen rule gave 56.1%, 49.5% and 93. It costs about two points against the stricter limit and brings many more songs.

Played later, after pressing 0 to 6 times, on held-out months of the sample (*Favorites*, chance 50%): 92, 81, 82, 80, 87, 83, 85%. Every press changes the whole list. *Forgotten* changes 81%, because in the early months too few songs qualify.

## New music

A history cannot say whether someone would have liked a song they never played. This test comes close: take an invented listener who plays 24 artists, hide half of the artists, and count how many come back as suggestions. The lists of similar songs are real answers from ListenBrainz, saved once (41 of 48 songs had one). Four invented people: dream pop and metal were used for choosing settings, jazz and rap were not.

| Average of the four | Before | Now |
| --- | --- | --- |
| Hidden artists found, *mostly artists you've never played* | 74% | **84%** |
| Hidden artists found, *a mix of both* | 71% | 71% |
| The same, naming the most popular songs in the world | 0% | 0% |
| The same, naming the songs in most lists | 23% | 23% |
| Songs by hidden artists, *mostly never played* | **24%** | 17% |
| Worldwide hits, *mostly never played* | 29% | **6%** |
| Worldwide hits, *a mix of both* | 30% | **2%** |
| By artists you know, *mostly artists you know* (aim 75%) | 17% | 54% |
| By artists you know, *a mix of both* (aim 50%) | 11% | 49% |
| By artists you know, *mostly never played* (aim 10%) | 3% | 8% |
| New songs that change on *Different songs*, first press | 100% | 90% |
| Never shown before, after pressing *Different songs* twice | 17% | **77%** |
| The same, three times | 11% | **69%** |

- *Songs by hidden artists* fell because a new artist now gets one song before anyone gets two.
- *Mostly artists you know* cannot reach 75% for someone with few artists. The page says so when that happens. With a longer invented history it reached 76, 52 and 8%.
- Finding the metal listener's artists by counting lists alone works nearly as well (75% against 82%). For jazz and rap it finds nobody.
- A worldwide hit is one of about 980 most played songs on ListenBrainz. Fewer hits does not prove that people like the songs more.

## A real listener, measured with the earlier 2.0

**This section was not measured again.** *Favorites*, *Lately*, *Forgotten* and *Different songs* have changed since, and the simple rules were never tried on this history.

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

## Speed

200,000 plays (60 MB, about 33,000 songs), measured in the app on the development PC, while other programs were running.

| | Before | Now |
| --- | --- | --- |
| Start the app to a visible playlist, middle value | 1.9 s | **0.83 s** (0.69 to 1.18; 8 of 12 under 0.9) |
| *Run the test*, until it is done | 8.1 s | 2.7 s |
| Opening *Your genres* during that test | 7.6 s | **0.03 s** |
| *Different songs* | 0.05 s | 0.06 to 0.1 s |
| Memory, a minute after opening | 346 MB | 299 to 319 MB |
| Memory, 20 seconds after the test | 433 MB | 521 to 542 MB |
| Memory, 70 seconds after the test | not measured | 409 MB |
| Stored size | 3.4 MB | 3.4 MB |

The saved playlist now appears before the history has been read. The first change to it waits until that is done.

Of the settled memory, about 95 MB is the page with the whole history. The rest is the app's frame: graphics 115 to 136 MB, the main process 73 MB, network 13 MB. After the test, memory stays higher for a while.

Import took 1.7 s in an earlier measurement and was not compared again under equal conditions. The longest pause of the window during it was 151 ms this time, not 27 ms.

## What this does not show

- One real person, and only with the earlier 2.0. The other listeners are invented, and invented habits are simpler than real ones.
- Playing a song again is a stand-in for liking it.
- Nobody has said whether they liked the new songs. The test with hidden artists only shows that suggestions point the right way.
- Ten months overlap in the history they learn from, so p-values are approximate.

A small learned model was tried with the earlier version. It gained 1.6 points on favorites and nothing on forgotten songs, so it was left out.
