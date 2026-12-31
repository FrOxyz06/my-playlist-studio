# Benchmarks

Run them yourself. They print totals, never song names.

| Command | What it does |
| --- | --- |
| `npm run bench -- path/to/your/history` | A real history |
| `npm run bench -- --listener=all` | The sample and four generated listeners |
| `npm run bench -- --task=speed` | 200,000 plays |
| `node bench/many.js` | Many made-up listeners, with the spread. `--who=check` takes those never used for choosing |
| `node bench/many.js folder` | The same for real people: one folder per person inside it, each with Spotify history files |
| `node bench/thumbs.js` | Whether thumbs up and down improve the next list |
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

## A real listener

**Only one real person has been measured.** Everything else on this page about songs people know comes from made-up listeners.

**The numbers below are from the version before the way of counting was made simpler.** That change has not been run on this history yet.

One year, about 30,000 plays, in the basic export format (no skip information). Totals only. Each new version gets one run, three at most, and the count is published here. Runs used for the version in the table: 1 of 3. It was not adjusted after that run. Runs used for the simpler one: 0 of 3.

Share played in the next 28 days, on tuning months / held-out months / all ten. One number is all ten. An empty cell was not recorded.

| | 2.0 | 2.0 before this change | Best simple rule (fading, 6 weeks) | 1.0.21 | Chance |
| --- | --- | --- | --- | --- | --- |
| Favorites | 93.6 / 95.5 / 94.6 | 94.4 / 95.7 / 95.0 | 94.4 / 96.0 / **95.2** | 88.7 | |
| Lately | 94.1 / 96.0 / 95.0 | 93.4 / 95.4 / 94.4 | **95.2** | 92.6 | |
| Forgotten | 17.9 / 25.9 / 21.9 | 14.4 / 25.3 / 19.8 | 18.4 / 32.0 / **25.2** | 5.2 | 6.7 |
| Seeded | 18.4 / 24.1 / **21.3** | 21.4 | | 9.9 | |

- **The simple rule is still ahead on *Forgotten*.** 2.0 is 3.3 points behind it (interval -9.4 to 2.3), and was 5.4 behind before. Most of the gap is in the held-out months. Ten months cannot say how large the difference really is.
- *Favorites* and *Lately* are level with that rule, not better: -0.6 (interval -2.5 to 1.2) and -0.2 (-2.0 to 2.0). *Favorites* lost 0.4 points with this change.
- *Different songs*, pressed 0 to 6 times. Favorites: 95.2, 90.4, 90.0, 90.8, 92.0, 89.2, 90.4. Forgotten: 21.6, 20.0, 15.6, 23.6, 19.2, 20.0, 20.0; each press changed 91.6% of it.

An older table here compared an earlier 2.0 with 1.0.21 only. It is in the history of this file.

## Against simple rules

The earlier 2.0 beat 1.0.21 but was never compared with just counting plays. When it was, counting won almost everywhere. *Favorites*, *Lately* and *Forgotten* now learn from the listener's own past months which way of counting works for them, and keep the rules about artists and order. Past months that cannot tell the ways apart change nothing.

All three start from the simplest good rule, plays that fade over six weeks. A second play on the same day counts a quarter, so one night of repeats does not make a favorite. Five other ways of counting (four other speeds, and whether a song is still being played) take over only where the listener's past months say so. Before, there were eleven ways and a different start for each kind of list.

**Forgotten** means liked, played on at least two days, and not played for more than 60 days. The 60 days have not changed. Among those songs, the ones that went quiet lately now count for more, because they return more often. Half of the songs on a list have been quiet for more than 73 to 79 days, about as long as before. For loops it is 111 days, and was 143.

### The listeners

All are made up. The sample was written alongside the recommender. The other four were written before this change, to break its assumptions, and are in `bench/listeners.js`.

| | Habit |
| --- | --- |
| Sample | The built-in sample |
| Albums | Plays whole records in order, chosen by mood or because they are new |
| Loops | Plays one song until tired of it, brings some back at random, and leaves the radio on |
| Routines | Fixed playlists for work, sport and Sundays, a few songs swapped now and then, holiday and December lists |
| Explorer | A new scene every few weeks, keeps a few finds |

Seven more were written later, after all settings had been chosen on the first five:

| | Habit |
| --- | --- |
| Shuffler | One long list of liked songs, always shuffled. Narrow taste, many plays |
| Phases | One artist at a time, for one to three weeks |
| Family | One account for a child, a teenager and a parent |
| Occasional | A few songs, one day in three |
| Monthly | A new playlist each month, worn out, sometimes an old one again |
| Pauses | Stops for one to four months several times a year. Arabic and Japanese names |
| Wide | Hundreds of artists, seldom the same song twice |

### Result on held-out months

Share of songs played in the next 28 days. Five held-out months, each cut at another date. Eight random versions of each of the first five listeners, six of the others. The rule is plays that fade over 6 weeks. *Gain* is 2.0 now minus the rule, and ± is the spread between listeners.

| | Favorites: before | now | rule | Forgotten: before | now | rule |
| --- | --- | --- | --- | --- | --- | --- |
| Sample | 93.4 | 93.5 | **94.1** | 37.9 | **38.0** | 37.3 |
| Albums | 30.8 | 30.3 | 30.2 | 27.4 | **27.6** | 25.0 |
| Loops | 10.0 | 10.0 | **11.0** | 8.2 | **8.2** | 6.6 |
| Routines | 88.4 | 86.8 | 86.4 | 28.4 | **28.1** | 20.6 |
| Explorer | 84.4 | **84.0** | 75.7 | 6.4 | 6.4 | 5.9 |
| **Gain, first five** | | +1.4 ± 6.3 | | | +2.6 ± 3.6 | |
| Shuffler | 71.9 | 73.0 | 73.6 | 73.5 | 73.5 | 73.4 |
| Phases | 30.9 | 31.2 | **32.3** | 17.1 | 17.2 | 16.7 |
| Family | 71.8 | **71.3** | 50.7 | 48.9 | **48.9** | 7.3 |
| Occasional | 36.3 | 35.7 | 36.0 | 7.2 | 7.5 | 6.8 |
| Monthly | 52.5 | **51.7** | 25.7 | 3.1 | 2.8 | **4.7** |
| Pauses | 50.7 | 50.0 | 50.7 | 13.2 | 13.4 | 13.5 |
| Wide | 68.0 | 68.2 | **73.3** | 44.3 | **44.3** | 20.5 |
| **Gain, the seven others** | | +5.6 ± 11.8 | | | +9.2 ± 16.0 | |

*Lately* is like *Favorites*: +1.4 ± 6.6 and +4.8 ± 12.6.

- **For most listeners 2.0 and the simple rule are level.** 2.0 is ahead in about half of the cases (21 of 40 and 19 of 42 for *Favorites*). The gain comes from people with unusual habits, where the rule fails badly. That is also why the spread is larger than the gain.
- **The simpler way of counting is not better than before, only simpler.** All differences between *before* and *now* are inside the spread.
- **The rule is better for the listener with a very wide taste**, by five points on *Favorites*.
- The rule alone, without learning, was the first choice for *Favorites* and *Lately*. On the first five listeners it was as good and steadier. The seven others then showed what it costs: 47% instead of 70% for the family, 47% instead of 96% for monthly playlists, on their tuning months. So learning stayed. This used the seven for one decision, so they are no longer completely fresh.

**Why the rule finds other songs in *Forgotten*.** On the sample, songs that only the rule named came back 30% of the time, and songs that only 2.0 named 20%. The rule takes songs that went quiet just now. 2.0 also took old favorites that had been silent for longer. Four in ten of the rule's own songs had been heard on a single day, which 2.0 leaves out.

Tried on the tuning months and left out, because the difference was inside the spread:
- Songs heard on one day in *Forgotten*: +0.5 on ten versions, -0.1 on ten others.
- Not marking down songs with few plays: between -0.3 and +0.1.
- A two-week fade for *Lately*, to make it more different from *Favorites*: about 3.5 points worse. On the sample the two lists share nine songs in ten.

What the rules do not do is make a list that plays well. On the sample, the best one repeats an artist back to back 1.5 times per playlist, and 2.0 never does.

### The standard run

`npm run bench -- --listener=all`, held-out months, one version of each listener, share of songs played in the next 28 days.

| | Chance | Fading, 6 weeks | Fading, 6 months | Most played | 1.0.21 | 2.0 | 2.0 against the best rule |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sample, Favorites | 48.0 | **96.0** | 90.4 | 65.6 | 84.2 | 94.2 | -1.6, p = .188 |
| Sample, Lately | 48.0 | **96.0** | 90.4 | 65.6 | 93.1 | 94.7 | -1.2, p = .289 |
| Sample, Forgotten | 23.3 | **37.6** | 35.2 | 29.6 | 13.8 | 37.1 | -1.9, p = .188 |
| Albums, Favorites | 19.2 | 32.8 | 23.2 | 16.8 | 28.2 | **39.8** | +3.0, p = .375 |
| Albums, Lately | 19.2 | 32.8 | 23.2 | 16.8 | 29.1 | **38.9** | +2.4, p = .469 |
| Albums, Forgotten | 13.1 | **19.2** | 14.4 | 15.2 | 16.5 | 13.4 | -3.7, p = .125 |
| Loops, Favorites | 0.4 | **11.2** | 8.8 | 4.8 | 8.0 | 9.6 | -2.1, p = .125 |
| Loops, Lately | 0.4 | **11.2** | 8.8 | 4.8 | 9.4 | 7.5 | -3.2, p = .016 |
| Loops, Forgotten | 0.1 | 5.6 | **7.2** | 4.8 | 4.6 | 6.4 | -1.6, p = .313 |
| Routines, Favorites | 34.8 | **94.4** | 85.6 | 60.8 | 80.6 | 92.5 | -2.4, p = .063 |
| Routines, Lately | 34.8 | **94.4** | 85.6 | 60.8 | 92.0 | 92.3 | -2.4, p = .125 |
| Routines, Forgotten | 4.0 | 10.4 | 1.6 | 0.0 | 0.0 | **21.6** | +10.8, p = .002 |
| Explorer, Favorites | 5.5 | 75.2 | 77.6 | **78.4** | 77.4 | 71.7 | -4.5, p = .250 |
| Explorer, Lately | 5.5 | 75.2 | 77.6 | **78.4** | 74.7 | 72.3 | -4.2, p = .125 |
| Explorer, Forgotten | 0 | 0 | 0 | 0 | 0 | 0 | nothing came back |

The last column covers all ten months, the others the held-out five.

### Starting from a song

Held-out months, share of the rest of a real sitting found.

| | 1.0.21 | 2.0 |
| --- | --- | --- |
| Sample | 35.9 | **38.7** |
| Albums | **83.5** | 61.4 |
| Loops | 0.0 | 0.0 |
| Routines | 41.0 | **51.5** |
| Explorer | 54.6 | **56.4** |

**1.0.21 is much better for someone who plays whole records.** It fills the list with the chosen artist, and 2.0 limits how many songs one artist gets.

### Different songs

The button used to leave out everything it had shown, as long as the remaining songs scored at least 60% of an ordinary list. With a small history the good songs ran out and the lists fell close to chance. Now the songs on screen always make way, songs shown earlier are held back less with every press, and good ones return sooner.

Nine rules were compared over six presses on the tuning months of all five listeners. Always putting unseen songs first, down to a limit of 60%, gave 54.3% on average, 47.8% at the worst press and 96 different songs out of 175. A limit of 80% gave 58.0%, 52.0% and 67 songs. The chosen rule gave 56.1%, 49.5% and 93. It costs about two points against the stricter limit and brings many more songs.

Played later, after pressing 0 to 6 times, on held-out months of the sample (*Favorites*, chance 50%): 92, 81, 82, 80, 86, 83, 85%. Every press changes the whole list. *Forgotten* changes 74%, because in the early months too few songs qualify. The nine rules were compared before the counting of days, and not again.

## A playlist from an artist

Two songs in five should be by the artist, the others by close ones. In the made-up listeners it is known which scene an artist belongs to.

| Others that are of the same scene | Before | Now |
| --- | --- | --- |
| Sample | 31% | 48% |
| Explorer, artists with fewer than four songs | 48% | 91% |
| Explorer, other artists | 32% | 81% |

Overall favorites used to outweigh closeness. When the history holds too few songs by the artist and new music is on, new ones by the artist fill the gap. When there are still too few, the result says so. LIVE, without a history: Portishead gave 10 songs of their own out of 25, and 1 before.

## Thumbs up and down

Made-up listeners whose taste is known rate up to five songs of a list and press *Different songs*, three times. Counted is how much they like the songs they did not rate. 0 is a song picked blindly, 1 is one of the best sixth. 60 people not used for choosing the setting.

| | Without thumbs | With | Gain ± spread | Better for |
| --- | --- | --- | --- | --- |
| New songs, taste goes by artist | 0.05 | 0.10 | +0.048 ± 0.041 | 55 of 60 |
| New songs, taste goes by scene | 0.09 | 0.14 | +0.052 ± 0.040 | 58 of 60 |
| New songs, every song for itself | 0.04 | 0.04 | +0.001 ± 0.041 | 28 of 60 |
| Known songs, taste goes by artist | 0.47 | 0.51 | +0.043 ± 0.044 | 49 of 60 |
| Known songs, taste goes by scene | 0.49 | 0.54 | +0.049 ± 0.060 | 47 of 60 |
| Known songs, every song for itself | 0.63 | 0.59 | **-0.036** ± 0.057 | 14 of 60 |

- Before, a thumb changed other songs by the artist by 4%, and lists hardly at all (gains of 0.01 or less). Now it is 22% for known songs and 49% for new ones.
- **The gain is real but small.** For someone whose taste has nothing to do with artists, known songs get slightly worse.
- Letting a thumb speak for similar songs too helped when taste goes by scene (+0.2) and hurt otherwise (-0.05 and -0.2). It was left out.
- No real person's ratings were used.

## New music

A history cannot say whether someone would have liked a song they never played. This test comes close: take an invented listener, hide half of the artists, and count how many come back as suggestions. The lists of similar songs are real answers from ListenBrainz, saved once. Dream pop and metal were used for choosing settings. Jazz and rap were not, and neither was the fifth person, who plays French and North African music (20 artists, the others 12). The simple rule names the artists found in most of the lists of the person's own songs.

From the first version of 2.0 to now. One number means there is nothing to compare.

| | Dream pop, metal | Jazz, rap | French, North African |
| --- | --- | --- | --- |
| Hidden artists found, *mostly artists you've never played* | 73.5% to 78.5% | 73.5% to 91% | 29% to 34% |
| The same by the simple rule | 70.5% | 90% | 24% |
| The same, naming the most popular songs in the world | 0% | 0% | 0% |
| Hidden artists found, *a mix of both* | 71% to 60.5% | 72% to 77.5% | 27% to 31% |
| Songs by hidden artists, *mostly never played* | 29.5% to 19% | 32% to 22% | 18% to 14% |
| Worldwide hits, *mostly never played* | 36.5% to 8% | 22% to 4% | 13% to 5% |
| The same by the simple rule | 32% | 13% | 16% |
| Worldwide hits, *a mix of both* | 36.5% to 2.5% | 22.5% to 4% | 13% to 2% |
| By artists you know, *mostly artists you know* (aim 75%) | 20.5% to 62% | 24.5% to 61% | 17% to 33% |
| By artists you know, *a mix of both* (aim 50%) | 14% to 52% | 16.5% to 51.5% | 7% to 31% |
| By artists you know, *mostly never played* (aim 10%) | 5.5% to 8% | 9% to 8% | 3% to 8% |
| New songs that change on *Different songs*, first press | 100% to 95.5% | 100% to 92.5% | 100% to 78% |
| Never shown before, after pressing it twice | 14.5% to 86% | 29% to 74.5% | 89% to 73% |
| The same, three times | 10% to 72.5% | 17% to 64% | 38% to 69% |

- **The simple rule is close.** For jazz and rap it finds as many artists as the app. What the app adds there is fewer worldwide hits.
- **Smaller scenes are helped by where artists are from.** When at least three favorites, and a quarter of them, come from countries that share a language, suggestions from there count up to three times as much. The strength was set once, not searched for. A sixth person, who plays music in Spanish (16 songs), was added afterwards as a check. For the other four, whose favorites are mostly in English, nothing changes.

| | French, North African, without | with | Spanish, without | with |
| --- | --- | --- | --- | --- |
| Hidden artists found, *mostly never played* | 26% | **34%** | 38% | **42%** |
| Hidden artists found, *a mix of both* | 25% | **31%** | 27% | 29% |
| Worldwide hits, *mostly never played* | 9% | **5%** | 8% | **0%** |
| Worldwide hits, *a mix of both* | 7% | **2%** | 3% | **0%** |

- **The first list may not have this help yet.** ListenBrainz took about 17 seconds to say where 40 artists are from. The app waits 4 seconds at most, and uses the answer for the next list. When the service refuses, the order stays as it was.
- Of the 20 French and North African songs, 16 have a list. Gims, Saad Lamjarred, ElGrandeToto and Hoba Hoba Spirit have none. The app tries up to 16 favorites, and says so when most have nothing to offer.
- Genres cannot keep the hits out. Those of Stromae are dance-pop and electropop, the same as for Ava Max.
- At most a quarter of the new songs goes with one starting song that the app picked, so a large scene does not crowd out a small one. That costs about three points on *a mix of both*. Most of the fall there has another cause: half of those songs now go to artists the person knows, as the choice promises.
- *Songs by hidden artists* fell because a new artist now gets one song before anyone gets two.
- *Mostly artists you know* cannot reach 75% for someone with few artists. The page says so, also when there are none.
- A worldwide hit is one of about 980 most played songs on ListenBrainz. Fewer hits does not prove that people like the songs more.
- An earlier table here used a weaker simple rule, and counted songs by several artists against the first version. Both made the gain look larger than it was.
- These lists come from newer lookups than the ones this version was built with, where the service had begun to refuse one kind of question.

## Staying close to a chosen song

**Measured on the real listener with an earlier 2.0, and not again.**

Seeded rewards guessing what comes next, and favorites are always a good guess. Judged on that number alone, 2.0 filled a playlist with favorites whatever song it started from. It now gives up about two points to stay closer. Twelve settings were compared over 690 starting songs, and this one was chosen for the balance, not for the highest score.

| | Before | Now |
| --- | --- | --- |
| Rest of the sitting found, held-out months | 24.3% | 21.5% |
| Songs by the same artist | 2% | 19% |
| Songs from the listener's 100 biggest favorites | 68% | 49% |
| By the same artist or played near the song | 89% | 96% |
| The same, for songs played fewer than four times | 49% | 73% |

These were measured without the final ordering and averaged over starting songs instead of months, so the first row cannot be compared with the tables above. Whether the result feels closer has not been tested with listeners.

## Speed

200,000 plays (60 MB, about 33,000 songs), measured in the app on the development PC, while other programs were running. *Before* was measured earlier on the same PC, when it may have been busier, so part of the gain in time may come from that.

| | Before | Now |
| --- | --- | --- |
| Start the app to a visible playlist, middle value | 1.9 s | **0.69 s** (0.62 to 0.86, 12 starts) |
| *Run the test*, until it is done | 8.1 s | 1.6 s |
| Opening *Your genres* during that test | 7.6 s | **0.02 s** |
| *Different songs* | 0.05 s | 0.05 s |
| Memory, a minute after opening | 346 MB | 294 to 316 MB |
| Memory, 20 seconds after the test | 433 MB | 504 MB |
| Memory, 70 seconds after the test | not measured | 403 MB |
| Stored size | 3.4 MB | 3.4 MB |

The saved playlist now appears before the history has been read. The first change to it waits until that is done.

Of the settled memory, about 95 MB is the page with the whole history. The rest is the app's frame: graphics 110 to 135 MB, the main process 73 MB, network 13 MB. After the test, memory stays higher for a while.

Import took 1.7 s in an earlier measurement and was not compared again under equal conditions. The longest pause of the window during it was 151 ms this time, not 27 ms.

## What this does not show

- One real person. The twelve other listeners are invented, and invented habits are simpler than real ones.
- Playing a song again is a stand-in for liking it.
- Nobody has said whether they liked the new songs. The test with hidden artists only shows that suggestions point the right way.
- Ten months overlap in the history they learn from, so p-values are approximate.

A small learned model was tried with the earlier version. It gained 1.6 points on favorites and nothing on forgotten songs, so it was left out.
