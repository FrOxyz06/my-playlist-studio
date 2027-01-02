# Benchmarks

Run them yourself. They print totals, never song names.

| Command | What it does |
| --- | --- |
| `npm run bench -- path/to/your/history` | A real history |
| `npm run bench -- --listener=all` | The sample and four generated listeners |
| `npm run bench -- --task=speed` | 200,000 plays |
| `node bench/many.js` | Many made-up listeners, with the spread. `--who=check` takes the seven written later, which served one decision |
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

One year, about 30,000 plays, in the basic export format (no skip information). Totals only. Each new version gets one run, three at most, and the count is published here. **Runs used for this way of counting: 1 of 3.** It was not adjusted after that run. Artist playlists and thumbs changed later. They play no part in these numbers.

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

The earlier 2.0 beat 1.0.21 but was never compared with just counting plays. When it was, counting won almost everywhere. *Favorites*, *Lately* and *Forgotten* now learn from the listener's own past months which way of counting works for them, and keep the rules about artists and order. Past months that cannot tell the ways apart change nothing. Days with a song count, not plays, so one night of repeats does not make a favorite.

**Forgotten** means liked, played on at least two days, and not played for more than 60 days. The 60 days have not changed. Among those songs, the ones that went quiet lately now count for more, because they return more often. Half of the songs on a list have been quiet for more than 74 to 81 days, for loops 126 (held-out months, eight versions of each of the five listeners below).

### The listeners

All are made up. The sample was written alongside the recommender. The other four were written before this change, to break its assumptions, and are in `bench/listeners.js`.

| | Habit |
| --- | --- |
| Sample | The built-in sample |
| Albums | Plays whole records in order, chosen by mood or because they are new |
| Loops | Plays one song until tired of it, brings some back at random, and leaves the radio on |
| Routines | Fixed playlists for work, sport and Sundays, a few songs swapped now and then, holiday and December lists |
| Explorer | A new scene every few weeks, keeps a few finds |

Seven more were written later, after all settings had been chosen on the first five. They have served one decision since, see below, so they are no longer completely fresh:

| | Habit |
| --- | --- |
| Shuffler | One long list of liked songs, always shuffled. Narrow taste, many plays |
| Phases | One artist at a time, for one to three weeks |
| Family | One account for a child, a teenager and a parent |
| Occasional | A few songs, one day in three |
| Monthly | A new playlist each month, worn out, sometimes an old one again |
| Pauses | Stops for one to four months several times a year. Arabic and Japanese names |
| Wide | Hundreds of artists, seldom the same song twice |

Each invented listener keeps the same habits from the first month to the last. Real people change theirs, and learning from past months is easier when nothing changes.

### Result on held-out months

Share of songs played in the next 28 days. Five held-out months, each cut at another date. Eight random versions of each of the first five listeners, six of the others. The rule is plays that fade over 6 weeks. The gain is worked out for each listener, 2.0 minus the rule on the same months. ± says how much that gain differs from one listener to the next.

| | Favorites: 2.0 | rule | gain | Forgotten: 2.0 | rule | gain |
| --- | --- | --- | --- | --- | --- | --- |
| Sample | 93.4 | 94.1 | -0.7 | 37.9 | 37.3 | +0.6 |
| Albums | 30.8 | 30.2 | +0.6 | 27.4 | 25.0 | +2.4 |
| Loops | 10.0 | 11.0 | -1.0 | 8.2 | 6.6 | +1.6 |
| Routines | 88.4 | 86.4 | +2.0 | 28.4 | 20.6 | +7.8 |
| Explorer | 84.4 | 75.7 | +8.7 | 6.4 | 5.9 | +0.5 |
| **All of the first five** | | | **+1.9** ± 6.9 | | | **+2.6** ± 3.8 |
| Shuffler | 71.9 | 73.6 | -1.7 | 73.5 | 73.4 | +0.1 |
| Phases | 30.9 | 32.3 | -1.4 | 17.1 | 16.7 | +0.4 |
| Family | 71.8 | 50.7 | +21.1 | 48.9 | 7.3 | +41.6 |
| Occasional | 36.3 | 36.0 | +0.3 | 7.2 | 6.8 | +0.4 |
| Monthly | 52.5 | 25.7 | +26.8 | 3.1 | 4.7 | -1.6 |
| Pauses | 50.7 | 50.7 | 0.0 | 13.2 | 13.5 | -0.3 |
| Wide | 68.0 | 73.3 | -5.3 | 44.3 | 20.5 | +23.8 |
| **All of the seven others** | | | **+5.7** ± 12.1 | | | **+9.2** ± 16.0 |

*Lately* is like *Favorites*: +1.8 ± 6.6 and +4.7 ± 12.4.

- **For most listeners 2.0 and the simple rule are level.** For *Favorites* 2.0 is ahead in about half of the cases (20 of 40 and 22 of 42). For *Forgotten* it is ahead a little more often (29 of 40 and 23 of 42).
- **A few kinds carry the gain.** For *Favorites*: explorer, family and monthly. Without explorer, the first five gain 0.2. Without family and monthly, the others lose 1.6. For *Forgotten*: routines, family and wide, with a little from albums and loops. Without family and wide, the others lose 0.2.
- **The rule is better for the listener with a very wide taste**, by five points on *Favorites*, and by one or two for shuffler, phases and loops.
- The rule alone, without learning, was considered for *Favorites* and *Lately*. On the first five listeners it was as good and steadier. The seven others then showed what it costs: 47% instead of 70% for the family, 47% instead of 96% for monthly playlists, on their tuning months. So learning stayed. This is the one decision the seven were used for.

**Open candidate: a simpler way of counting.** Commit `5dda1d6` counts in six ways instead of eleven, and starts every list from the simple rule. It is simpler, not better. Compared listener by listener with the version here, on the same listeners and tuning months, the average differs by 0.2 points at most: *Favorites* 0.0 ± 1.4, *Lately* within 0.2 ± 1.5, *Forgotten* within 0.1 ± 0.7. It has not been run on a real history and is not in the app. It should be taken if *Forgotten* rises on a real history and *Favorites* loses no more than half a point.

**Why the rule finds other songs in *Forgotten*.** On the sample, songs that only the rule named came back 30% of the time, and songs that only 2.0 named 20%. The rule takes songs that went quiet just now. 2.0 also takes old favorites that have been silent for longer. Four in ten of the rule's own songs had been heard on a single day, which 2.0 leaves out.

Tried on the tuning months and left out, because the difference was inside the spread:
- Songs heard on one day in *Forgotten*: +0.5 on ten versions, -0.1 on ten others.
- Not marking down songs with few plays: between -0.3 and +0.1.
- A two-week fade for *Lately*, to make it more different from *Favorites*: about 3.5 points worse. On the sample the two lists share nine songs in ten.

What the rules do not do is make a list that plays well. On the sample, the best one repeats an artist back to back 1.5 times per playlist, and 2.0 never does.

### The standard run

`npm run bench -- --listener=all`, held-out months, one version of each listener, share of songs played in the next 28 days.

| | Chance | Fading, 6 weeks | Fading, 6 months | Most played | 1.0.21 | 2.0 | 2.0 against the best rule |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sample, Favorites | 48.0 | **96.0** | 90.4 | 65.6 | 84.2 | 94.6 | -2.1, p = .141 |
| Sample, Lately | 48.0 | **96.0** | 90.4 | 65.6 | 93.1 | 95.2 | -1.2, p = .344 |
| Sample, Forgotten | 23.3 | 37.6 | 35.2 | 29.6 | 13.8 | **37.9** | -1.8, p = .188 |
| Albums, Favorites | 19.2 | 32.8 | 23.2 | 16.8 | 28.2 | **37.1** | +1.4, p = .727 |
| Albums, Lately | 19.2 | 32.8 | 23.2 | 16.8 | 29.1 | **42.6** | +3.1, p = .492 |
| Albums, Forgotten | 13.1 | **19.2** | 14.4 | 15.2 | 16.5 | 12.8 | -3.8, p = .141 |
| Loops, Favorites | 0.4 | **11.2** | 8.8 | 4.8 | 8.0 | 9.6 | -1.4, p = .438 |
| Loops, Lately | 0.4 | **11.2** | 8.8 | 4.8 | 9.4 | 7.2 | -3.5, p = .016 |
| Loops, Forgotten | 0.1 | 5.6 | **7.2** | 4.8 | 4.6 | 6.6 | -1.5, p = .313 |
| Routines, Favorites | 34.8 | **94.4** | 85.6 | 60.8 | 80.6 | 93.8 | -2.2, p = .125 |
| Routines, Lately | 34.8 | **94.4** | 85.6 | 60.8 | 92.0 | 93.6 | -1.4, p = .219 |
| Routines, Forgotten | 4.0 | 10.4 | 1.6 | 0.0 | 0.0 | **21.6** | +10.8, p = .002 |
| Explorer, Favorites | 5.5 | 75.2 | 77.6 | **78.4** | 77.4 | 75.2 | -3.4, p = .188 |
| Explorer, Lately | 5.5 | 75.2 | 77.6 | **78.4** | 74.7 | 74.1 | -4.6, p = .094 |
| Explorer, Forgotten | 0 | 0 | 0 | 0 | 0 | 0 | nothing came back |

The last column covers all ten months, the others the held-out five.

### Starting from a song

Held-out months, share of the rest of a real sitting found.

| | 1.0.21 | 2.0 |
| --- | --- | --- |
| Sample | 35.9 | **38.9** |
| Albums | **83.5** | 61.5 |
| Loops | 0.0 | 0.0 |
| Routines | 41.0 | **52.2** |
| Explorer | 54.6 | **56.2** |

**1.0.21 is much better for someone who plays whole records.** It fills the list with the chosen artist, and 2.0 limits how many songs one artist gets.

### Different songs

The button used to leave out everything it had shown, as long as the remaining songs scored at least 60% of an ordinary list. With a small history the good songs ran out and the lists fell close to chance. Now the songs on screen always make way, songs shown earlier are held back less with every press, and good ones return sooner.

Nine rules were compared over six presses on the tuning months of all five listeners. Always putting unseen songs first, down to a limit of 60%, gave 54.3% on average, 47.8% at the worst press and 96 different songs out of 175. A limit of 80% gave 58.0%, 52.0% and 67 songs. The chosen rule gave 56.1%, 49.5% and 93. It costs about two points against the stricter limit and brings many more songs.

Played later, after pressing 0 to 6 times, over all ten months of the sample (*Favorites*, chance 52%): 93, 74, 86, 77, 82, 78, 88%. *Forgotten* (chance 26%): 35, 25, 35, 26, 35, 25, 35%. Every press changes the whole list of favorites, and 74% of *Forgotten*, because in the early months too few songs qualify. The nine rules were compared before days were counted, and not again.

## A playlist from an artist

Two songs in five should be by the artist, the others by close ones. Two artists share those places. Three or more share three songs in five, so two or three artists get five songs each. In the made-up listeners it is known which scene an artist belongs to.

| Others that are of the same scene | Before | Now |
| --- | --- | --- |
| Sample | 31% | 49% |
| Explorer, artists with fewer than four songs | 48% | 91% |
| Explorer, other artists | 32% | 81% |

Overall favorites used to outweigh closeness. When the history holds too few songs by the artist and new music is on, new ones by the artist fill the gap. When there are still too few, the result says so. Songs the listener keeps in the list count. LIVE, without a history: Portishead gave 10 songs of their own out of 25, and 1 before.

How often the others are played matters less here than elsewhere, so *Favorites* and *Lately* could end up the same. They do not: for a listener who spent most of a year with one group of artists and the last ten days with another, 3 of 15 songs are by the new group in *Favorites* and 7 in *Lately*. At full strength it is 2 and 5. In the made-up listeners the two lists share 95% (sample), 90% (explorer) and 72% (phases) of the other artists' songs, and 99%, 90% and 83% at full strength.

Whether that share should grow with the number of artists was tried on four versions of the sample and the explorer, and checked on six others. *Close* means of the same scene as one of the chosen artists.

| Others that are close, on the six others | 10 of 25 theirs | 15 of 25 | Difference per list |
| --- | --- | --- | --- |
| Three artists of one scene, sample | 26% | 36% | +9.8 ± 7 |
| Three of different scenes, sample | 64% | 69% | +5.1 ± 9 |
| Three of one scene, explorer | 84% | 86% | +2.0 ± 7 |
| Three of different scenes, explorer | 71% | 89% | +17.8 ± 10 |

Part of this is simple: fewer others means only the closest are left. The price is variety, 10 to 13 artists on a list instead of 14 to 17. For two artists the gain was clear in one of the four cases only, so they keep ten.

## Thumbs up and down

Made-up listeners whose taste is known rate up to five songs of a list and press *Different songs*, three times. Counted is how much they like the songs they did not rate. 0 is a song picked blindly, 1 is one of the best sixth. 60 people not used for choosing the setting.

| | Without thumbs | With | Gain ± spread | Better for |
| --- | --- | --- | --- | --- |
| New songs, taste goes by artist | 0.05 | 0.08 | +0.031 ± 0.033 | 49 of 60 |
| New songs, taste goes by scene | 0.09 | 0.12 | +0.031 ± 0.034 | 50 of 60 |
| New songs, every song for itself | 0.04 | 0.03 | -0.003 ± 0.032 | 31 of 60 |
| Known songs, taste goes by artist | 0.47 | 0.50 | +0.034 ± 0.049 | 44 of 60 |
| Known songs, taste goes by scene | 0.49 | 0.53 | +0.041 ± 0.058 | 44 of 60 |
| Known songs, every song for itself | 0.63 | 0.59 | **-0.037** ± 0.056 | 16 of 60 |

- How much a thumb changes the score of the artist's *other* songs:

| | Known songs | New songs |
| --- | --- | --- |
| First thumb up | +22% | +49% |
| First thumb down | 0 | 0 |
| Second thumb down | -18% | -33% |
| Third | -33% | -55% |
| The most, up | +146% | +505% |
| The most, down | -59% | -83% |

- The song itself moves to the end after one thumb down, in any order. After a second it stays out of every list, unless there is nothing else or the listener keeps it.
- One thumb down is about that song only, so it does not weaken an artist someone loves. The most is reached after five thumbs up or six down. Without a limit, twelve old thumbs up counted 121 times for new songs.
- That caution has a price: before both rules the gains were +0.05 for new songs and +0.04 to +0.05 for known ones. Before thumbs spoke for the artist at all, they were 0.01 or less.
- **The gain is real but small.** For someone whose taste has nothing to do with artists, known songs get slightly worse.
- Letting a thumb speak for similar songs too helped when taste goes by scene (+0.2) and hurt otherwise (-0.05 and -0.2). It was left out.
- No real person's ratings were used.

## New music

A history cannot say whether someone would have liked a song they never played. This test comes close: take an invented listener, hide half of the artists, and count how many come back as suggestions. The lists of similar songs are real answers from ListenBrainz, saved once. Dream pop and metal were used for choosing settings. Jazz and rap were not, and neither was the fifth person, who plays French and North African music (20 artists, the others 12). The simple rule names the artists found in most of the lists of the person's own songs.

From the first version of 2.0 to now. One number means there is nothing to compare.

| | Dream pop, metal | Jazz, rap | French, North African |
| --- | --- | --- | --- |
| Hidden artists that are in any of the lists, the most anyone could find | 97% | 100% | **38%** |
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

- **For French and North African music the lists are the limit, not the order.** 2.0 finds 34% of the hidden artists where 38% can be found at all. Ten of the 20 artists are in no list of the other 19 songs. For Gims that is a matter of names: the lists call the artist Maître Gims. The lists are also short: half of them have fewer than 15 songs, where metal and dream pop have 100. Changing the order cannot help here. More or longer lists could.
- **For music in Spanish the order loses some too.** 60% can be found and 42% are. Mon Laferte comes first in the list of one song, but artists far down several long lists of rock in Spanish count for more.
- **Counting songs from short lists for more was tried and left out.** It was chosen on French and North African music, dream pop, metal and mixes of them, where someone with two kinds of taste got back 15% instead of 8% of the smaller one. On people not used for choosing (music in Spanish, jazz, rap and three mixes) all six then found fewer artists, by 0.8 to 3.1 points. A tighter limit per starting song, and asking up to 16 lists instead of 8, did not help either.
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

Of the settled memory, about 95 MB is the page with the whole history. The rest is the app's frame: graphics 110 to 135 MB, the main process 73 MB, network 13 MB. After the test, memory stays higher for a while. Measured again on December 31 (one run, private memory of all processes, a reading about every second): 466 MB before, 634 MB at the highest reading, 378 MB within a minute. The test runs only when asked to, and its result is kept until more plays are imported.

Import took 1.7 s in an earlier measurement and was not compared again under equal conditions. The longest pause of the window during it was 151 ms this time, not 27 ms.

## What this does not show

- One real person. The twelve other listeners are invented, and invented habits are simpler than real ones.
- Playing a song again is a stand-in for liking it.
- Nobody has said whether they liked the new songs. The test with hidden artists only shows that suggestions point the right way.
- Ten months overlap in the history they learn from, so p-values are approximate.

A small learned model was tried with the earlier version. It gained 1.6 points on favorites and nothing on forgotten songs, so it was left out.
