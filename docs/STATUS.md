# Project status

The shared record of the work on 2.0. Decisions and their reasons are in [DECISIONS.md](DECISIONS.md), measurements in [BENCHMARKS.md](BENCHMARKS.md).

## Objective

Above 9 out of 10, honestly, in every category an independent reviewer rates. Something not verified live does not pass.

## Round 1

| Task | Who | State |
| --- | --- | --- |
| Technical audit; sources for artist pictures and genres | Engineering lead | Running |
| Visual audit, research, design direction and prototype | Design lead | Running |
| Real use of the app, all scenarios | Testing lead | Running |
| Baseline ratings | Independent reviewer | Done |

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

- Uploading the new main page and cover fix to the 2.0 branch
- YouTube sign-in with a real account
- Signed updates: own offline key, or SignPath, which needs an open-source license
- Merging and releasing
