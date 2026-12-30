# Project status

The shared record of the work on 2.0. Decisions and their reasons are in [DECISIONS.md](DECISIONS.md), measurements in [BENCHMARKS.md](BENCHMARKS.md).

## Objective

Above 9 out of 10, honestly, in every category an independent reviewer rates. Something not verified live does not pass.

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
| Combining, full test, second rating | Later |

## Decisions of this round

- Artist pictures come from Spotify's public card, found through Wikidata, then from Wikimedia Commons with credit. They are square, because Spotify does not allow cropping.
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

| | Baseline |
| --- | --- |
| **Design** | visual quality 7, professional appearance 7, originality 6, typography 8, color 7, layout 6, artwork 4, navigation 7, user experience 6, ease of use 6, motion 5, accessibility 7, responsive 7, consistency 7 |
| **Function** | core 7, recommendation accuracy 6, personalization 7, discovery 5, generation 7, editing 8, matching 5, history 8, persistence 8, errors 5, completeness 6. Spotify, YouTube and Last.fm: unverified |
| **Engineering** | frontend 6, backend 7, architecture 8, code 6, maintainability 6, performance 8, memory 6, startup 8, reliability 6, security 8, privacy 8, scalability 6, tests 7, regressions 7 |
| **Value** | advantage 6, usefulness 6, portfolio 7, release readiness 5. User satisfaction: unverified |

## Waiting for the owner

- Whether the app may name this public repository when it asks MusicBrainz and Wikimedia, as both request
- Uploading everything since the last upload to the 2.0 branch
- YouTube sign-in with a real account, and one save to a real test playlist on each service
- Spotify's official logo file, which someone has to download after accepting its rules
- Signed updates: own offline key, or SignPath, which needs an open-source license
- Merging and releasing
