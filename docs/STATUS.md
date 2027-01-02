# Project status

The shared record of the work on 2.0. Decisions and their reasons are in [DECISIONS.md](DECISIONS.md), measurements in [BENCHMARKS.md](BENCHMARKS.md).

## Objective

Above 9 out of 10, honestly, in every category an independent reviewer rates. Something not verified live does not pass.

## Local Windows preview on da7e730

The Make view now explains the selected mix and active options, marks approximate times and locked songs, and uses a record behind the artwork. The library offers session-only Recent sorting. Both transfer dialogs show the current step. Spotify can preview the track list before matching. The app retains the existing consent rules, connection limits and save recovery.

Visible covers lead each observer batch. Concurrent consumers at the same priority share a lookup. Home starts companion covers alongside its lead, reserving the lead image before duplicate checks. Retries count elapsed server time and give ongoing work 600 ms. A synthetic 12-cover run with four slots and 1,200 ms responses finished in 1,746 ms with 24 requests, previously 2,074 ms with 36. This measures queue timing only.

The local x64 build passed 434 unit checks with three workers, 70 desktop scenarios, seven shutdown checks and six packaged checks. The optional `node test/app/start.js --only=studio-preview` checks the sample, keyboard locking, transfer guide and recent sorting and captures both themes. Accounts were simulated. Live service latency, real transfers and an installation over existing data remain unverified. No release was published.

## Work

| Task | State |
| --- | --- |
| Baseline: engineering, design, testing, independent ratings | Done |
| Home, artist pages, Artists and genres | Approved, merged |
| Reliability and editing | Approved in the second review, merged |
| Lookups: genres, artist pictures, search, right covers | Approved in the third check, merged |
| Artist page data: short text, albums, similar artists, links | Reviewed, merged |
| Covers and artist pictures that arrive quickly | Reviewed, merged. Last live run, empty cache: first big cover 1.4 s, all of Home 10.2 s. Goal of 6 s for the big ones not met: the Cover Art Archive is slow. Artist pages: one album cover of the first six was still missing after 60 s |
| Artist page with short text, albums and similar artists | Merged. Live: text 3 to 7 s, similar artists 20 to 24 s, one run each |
| Consent: song names go to Wikidata and artist names to Wikipedia only after a yes to the newer text | Reviewed, merged. One gate that every request passes |
| Permission rules for agents | Active, see [CLAUDE.md](../CLAUDE.md) |
| Recommendations: guests, simple baselines, discovery test, fast reopening | Approved, merged. Artist countries come too late for the first list; being fixed in the lookups |
| Saving to Spotify and YouTube | Approved in the fourth check, merged. Rejected twice before for losing songs added by hand. Simulated accounts only |
| Settings, search, *Your listening* and *Make* after the design specification | Approved, merged |
| Second rating | Done. Its ten most useful changes set the order of work |
| Fixes from the second use by the tester, from the rating and from two reviews | In at `553a939` |
| Playlists from an artist, thumbs up and down | In, reviewed. Measured on made-up listeners only |
| Windows installer | Built from `b26da5b`, 6 of 6 checks on the program inside. Installing and updating not tested |
| Full test | 433 of 433 unit tests and 77 of 77 app checks, with simulated services, at `b26da5b` (full run before its last two style lines, what they touch again after). Before that, two app checks failed in the full run of `4be5b21` (a button past the edge of a narrow window, a pulse in song lists), were fixed, and passed again with the four others the fix touches |
| Outside review by Codex: 23 findings | Each one checked by running it. See [ENGINEERING-AUDIT.md](ENGINEERING-AUDIT.md). Not uploaded |
| One look on every page | In, uploaded. Checked in dark, light and a small window. See [DECISIONS.md](DECISIONS.md) |
| Third rating | Done at `a424083`. Its faults set the order of work |
| Faults from the third rating: failures taken for "none", odd covers, long gray places, album search, a pause ordered by Wikidata | In. Live, one run at `5fa41f4` with no pause met: all of Home 15.6 s, second start 8.7 s (before: 27.8 and 40.3 s). One album cover never came; since `f1980c3` it comes through MusicBrainz and Spotify, seen live with the archive blocked. Not rated again. Still open: no albums on an artist page while Wikidata is paused, a few odd covers, weak discovery outside English-language music, the code work the rating names |

## Decisions of this round

- Artist pictures come from Spotify's public card, found through Wikidata, then from Wikimedia Commons with credit. Spotify's are shown whole, because it does not allow cropping.
- People who already allowed lookups are asked once before song names go to Wikidata and artist names to Wikipedia. The window keeps which text they agreed to (`studio-terms`) and tells the local service.
- ListenBrainz's popularity service is no longer used. It started refusing programs without an account.
- The stack of coloured genre bands from the first prototype was rejected in favour of rows of pictures.

- The app never removes a song from a playlist unless it can show it put it there, or *Replace* was chosen in that save.
- The recommender runs on the owner's real history at most three times per change, totals only, so it is not tuned to it.

## Confirmed problems

| Problem | Found by | State |
| --- | --- | --- |
| Famous artists have no genre although lookups are on | Owner | One song decides per artist: songs with guests find nothing, and that answer is never retried. Three errors in a row also stop the lookup without a word. Fixed: 15 of 15 right in the reviewer's live test |
| No artist has a picture, and *Your genres* is a bare form | Owner | Pictures found: 14 of 15 right, none wrong, in the reviewer's live test. Screens merged |

## Ratings

By an independent reader who may not change anything. First rating, then the second one at `aed5518`. The third, at `a424083`, raised five grades and lowered none: user experience 8, error handling 8, privacy 8, regressions 8, release readiness 6. Startup is at 9, nothing is above it.

| | First → second |
| --- | --- |
| **Design** | visual quality 7 → 8, professional appearance 7 → 8, originality 6 → 7, typography 8 → 8, color 7 → 8, layout 6 → 8, artwork 4 → 7, navigation 7 → 8, user experience 6 → 7, ease of use 6 → 7, motion 5 → 6, accessibility 7 → 8, responsive 7 → 8, consistency 7 → 8 |
| **Function** | core 7 → 8, recommendation accuracy 6 → 7, personalization 7 → 7, discovery 5 → 6, generation 7 → 7, editing 8 → 8, matching 5 → 7, history 8 → 8, persistence 8 → 8, errors 5 → 7, completeness 6 → 7. Spotify, YouTube and Last.fm: unverified |
| **Engineering** | frontend 6 → 7, backend 7 → 8, architecture 8 → 8, code 6 → 7, maintainability 6 → 7, performance 8 → 8, memory 6 → 7, startup 8 → 9, reliability 6 → 7, security 8 → 8, privacy 8 → 7, scalability 6 → 7, tests 7 → 8, regressions 7 → 7 |
| **Value** | advantage 6 → 7, usefulness 6 → 7, portfolio 7 → 8, release readiness 5 → 5. User satisfaction: unverified |

Privacy fell because switching lookups off and on turned a "no" to the newer lookups into a yes. Fixed since then, with a check, and nothing with this fault was released.

## Waiting for the owner

- Whether the app may name this public repository when it asks MusicBrainz and Wikimedia, as both request
- Uploading everything since the last upload to the 2.0 branch
- YouTube sign-in with a real account, and one save to a real test playlist on each service
- Spotify's official logo file, which someone has to download after accepting its rules
- Signed updates: own offline key, or SignPath, which needs an open-source license
- Merging and releasing
