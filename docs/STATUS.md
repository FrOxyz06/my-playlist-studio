# Project status

The shared record of the work on 2.0. Decisions and their reasons are in [DECISIONS.md](DECISIONS.md), measurements in [BENCHMARKS.md](BENCHMARKS.md).

## Objective

Above 9 out of 10, honestly, in every category an independent reviewer rates. Something not verified live does not pass.

## Work

| Task | State |
| --- | --- |
| Baseline: engineering, design, testing, independent ratings | Done |
| Home, artist pages, Artists and genres | Built, rejected by review (7 important problems), being fixed |
| Reliability and editing | Approved in the second review, merged |
| Lookups: genres, artist pictures, discovery, search, right covers | Running |
| Recommendations: guests, simple baselines, discovery test, fast reopening | Running |
| Saving to Spotify and YouTube | Running |
| Settings, search, *Your listening* and *Make* after the design specification | Next |
| Combining, full test, second rating | Later |

## Decisions of this round

- Artist pictures come from Spotify's public card, found through Wikidata, then from Wikimedia Commons with credit. They are square, because Spotify does not allow cropping.
- People who already allowed lookups are asked once before artist names go to Wikidata.
- ListenBrainz's popularity service is no longer used. It started refusing programs without an account.
- The stack of coloured genre bands from the first prototype was rejected in favour of rows of pictures.

## Confirmed problems

| Problem | Found by | State |
| --- | --- | --- |
| Famous artists have no genre although lookups are on | Owner | One song decides per artist: songs with guests find nothing, and that answer is never retried. Three errors in a row also stop the lookup without a word |
| No artist has a picture, and *Your genres* is a bare form | Owner | Design and sources being worked out |

## Ratings

| | Baseline |
| --- | --- |
| **Design** | visual quality 7, professional appearance 7, originality 6, typography 8, color 7, layout 6, artwork 4, navigation 7, user experience 6, ease of use 6, motion 5, accessibility 7, responsive 7, consistency 7 |
| **Function** | core 7, recommendation accuracy 6, personalization 7, discovery 5, generation 7, editing 8, matching 5, history 8, persistence 8, errors 5, completeness 6. Spotify, YouTube and Last.fm: unverified |
| **Engineering** | frontend 6, backend 7, architecture 8, code 6, maintainability 6, performance 8, memory 6, startup 8, reliability 6, security 8, privacy 8, scalability 6, tests 7, regressions 7 |
| **Value** | advantage 6, usefulness 6, portfolio 7, release readiness 5. User satisfaction: unverified |

## Waiting for the owner

- Whether the app may name this public repository when it asks MusicBrainz and Wikimedia, as both request
- Uploading the new main page and cover fix to the 2.0 branch
- YouTube sign-in with a real account
- Signed updates: own offline key, or SignPath, which needs an open-source license
- Merging and releasing
