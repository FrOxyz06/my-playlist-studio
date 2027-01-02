# Audit: 1.0.21 and 2.0

Both versions were judged on the same 15 criteria. The scores are the judgement of the person who did the work, so the evidence matters more than the number. A 10 would mean no known weakness.

| | 1.0.21 | 2.0 | Evidence for 1.0.21 | Evidence for 2.0 | Still weak |
| --- | --- | --- | --- | --- | --- |
| Visual design | 4 | 7 | Decorative turntable, sidebar of settings, small-caps eyebrows, everything in a box | The playlist's cover leads, statistics start with what is easy to read, and artists keep one colour in both themes | Covers appear only with lookups on |
| User experience | 3 | 8 | Page 3,605 px tall. *Make my mix* put the result below the fold. The smallest window showed only the turntable | The playlist is on screen on arrival and changes with each control. Undo instead of confirmations | Spotify's export takes days to arrive |
| Recommendation quality | 5 | 7 | Forgotten songs 5.2%, below chance at 6.7% | Forgotten 16.5%, seeded 20.0% from 9.9%. No measurable change on favorites or recent songs | One real listener |
| Personalization | 5 | 8 | Counts and recency, genres typed by hand | Sittings, hours, seasons, skips, corrections, fatigue | Skips need the extended export |
| Playlist quality | 5 | 8 | Same artist twice in a row 0.72 times per list | None. Neighbouring songs belong together twice as often | Order is not judged by listeners yet |
| Music discovery | 3 | 6 | Needed a Last.fm key and a Spotify sign-in | Works with neither, and names the songs behind each pick | Quality not measured. Leans to well-known songs |
| Feature usefulness | 6 | 8 | Good parts, hard to find | Fewer controls, period selection, taste cards, listening review | |
| Reliability | 5 | 7 | YouTube matches and progress lost on closing. One unmatched song blocked a Spotify save | Saves resume after a restart and check what is already there. 118 unit tests and 28 checks of the running app, with every outside service simulated | Live saves not repeated |
| Performance | 7 | 9 | 150,000 plays handled on the page itself, stored as about 20 MB | 200,000 plays import in 1.7 s with no pause over 27 ms, stored as 3.4 MB | |
| Security and privacy | 6 | 9 | Encrypted sign-ins, but the saved Last.fm key was sent back to the page. 10 known package warnings | Sign-ins never reach the page. Local service closed to other programs. Changed code is refused. No known package warnings. Lookups off by default | Installer and updates unsigned |
| Accessibility | 4 | 8 | Automatic scan: 46 contrast failures in one theme, 3 other rules broken | Same scan: none on 8 screens in both themes. All editing works by keyboard | Not tried with a screen reader |
| Code architecture | 3 | 8 | Scripts replaced each other's functions and watched the page to stay in step | Pure core, one data worker, thin interface | |
| Maintainability | 3 | 8 | Very long one-line code, documentation out of date | Tests per module, a repeatable benchmark, this record | Some interface lines are still dense |
| Competitive advantage | 4 | 6 | A smaller copy of what Spotify does | Inspectable, correctable, private. Finds what others let you forget | Spotify's five-user limit caps growth |
| Portfolio value | 5 | 8 | Many features, little proof | Measured claims, honest limits, a clear idea | Needs a public demo |

## The original features, checked in 1.0.21

| Feature | 1.0.21 | 2.0 |
| --- | --- | --- |
| Basic and extended import, ZIP | Worked | Works, and overlapping exports are merged |
| Familiar, recent, rediscovery | Worked. Rediscovery performed below chance | Works, measured |
| Start from a song | Worked, one song, from all of Spotify when signed in | Any song, without an account. Also artists and genres, several at once |
| Use without a history | Worked, with two outside accounts | Works without accounts |
| Songs outside your history | Partly: needed two outside accounts | Works without accounts |
| Similarity | Partly: from genres and listening times | From songs played together. Nothing analyses sound |
| Genres | By hand only, on their own screen, with export and import | Looked up, and the same screen, export and import |
| Length, finding a song in the list, song links file | Worked | Works |
| Artist limit, keep the starting song | Worked | Works |
| Spotify playlists | Worked. An unmatched song blocked the save | Saves the rest and lists what is missing |
| YouTube matching and review | Partly: lost on closing | Kept, with a confidence for each song |
| YouTube partial saves | Partly: compared with the real playlist after an error, but forgot everything when the window closed | Same comparison, and it survives a restart |
| Sharing without private history | Worked | Works, plus taste cards |
| Shortcuts, command search, themes | Partly | Works |

## Before and after

| 1.0.21 | 2.0 |
| --- | --- |
| ![Old main page](images/before-mix.png) | ![New main page](images/make-light.png) |
| ![Old smallest window](images/before-min.png) | ![New smallest window](images/min.png) |
| ![Old YouTube dialog](images/before-youtube.png) | ![New listening page](images/listening.png) |

All pictures use the built-in fictional listener.

## Code review

A separate review of the finished code found 15 defects that the tests had missed. All were fixed, and most now have a test. The serious ones: lookups that went on after being turned off, a Spotify sign-in that came back to the wrong playlist, renames that could be lost, edits overwritten by a search still running, and cover images left behind by *Delete everything*.

A second review, for security and correctness, found 12 security weaknesses and 18 bugs. All were fixed except unsigned updates, which need a decision from the owner. The serious ones: an artist called "Constructor" could stop the app from opening, a file opened as a shared playlist could add plays to the history, different songs in Hindi, Thai or Japanese counted as one, locked songs vanished from a shortened playlist, and a stopped YouTube save could repeat its first song. The recommendation benchmark gives the same results after the fixes.

A third review compared every control of both versions and found features that 2.0 had lost. They are listed under *Brought back* in [DECISIONS.md](DECISIONS.md). Using both versions side by side then showed that 2.0 drifted away from a chosen song, and that the benchmark had compared it with the wrong part of 1.0.21. Both are corrected in [BENCHMARKS.md](BENCHMARKS.md).

A fourth review came from outside, by OpenAI Codex, with 23 findings. The five about lost or left-over data were all real. What was done about each, and why some were left as they are, is in [ENGINEERING-AUDIT.md](ENGINEERING-AUDIT.md).

## Not verified

- Signing in to YouTube and saving a real playlist. It is tested against simulated services only. Spotify was tried with the owner's account and worked, before search and covers from Spotify were added; those two are tested against simulated services only.
- Updating an installed 1.0.21 through GitHub Releases. The move of old data was tested on a copy of its storage format.
- Screen readers, and computers other than the development PC.
