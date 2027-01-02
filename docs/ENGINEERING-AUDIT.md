# Engineering audit of 2.0

An outside review (OpenAI Codex) read commit `2dc91c8` and listed 23 findings. Each was checked again here by running the code, not taken over. This report says what was true, what changed, and what was left as it is.

## 1. Summary

| | |
| --- | --- |
| Repository | my-playlist-studio |
| Branch | `feat/playlist-studio-2` |
| Reviewed by Codex | `2dc91c8` |
| Starting commit | `dfd30a0` (five commits later: docs, styles, one package, two lines in `make.js`, one test. All findings still applied) |
| Final code | `b26da5b`, on this computer only |
| Scope | All 23 findings, plus an own search for what the review missed |
| Findings that were real faults for a person using the app | 5 of 23 (numbers 1 to 5), all reproduced before anything was changed |
| Fixed | 15 of 23 |
| Wrong findings | 0. Number 10 was no missing notification, as it might have been, only an unused name |
| Kept on purpose | 8: one small duplicate (14) and seven long functions (17 to 23), where 19 and 23 were changed in part |
| Further faults found here | 14, all fixed |
| Blocked | Nothing |
| Ready? | The code is ready to merge. Before a release, a few things need a real account: see section 10 |

Nothing was uploaded, merged, tagged or released. No real account, playlist or listening history was used.

## 2. The 23 findings

Numbers 9 and 16 are the same piece of code, and so are 12 and 23. They are counted once each in the code numbers of section 4.

| # | Finding | Where | Own judgement | Status | What changed | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Deletion that is not complete | `settings.js` `deleteEverything`, `worker.js` `clear`, `store.js`, `server.js`, `net.js`, `main.cjs` | True. With the service answering 500 the app said it was done. Without a network the desktop part was skipped. With failing storage the screen was emptied and the library was not | Fixed | Library in one transaction, memory after it. Each other part by itself, checked, named, remembered and tried again | `library.test.js` 1 to 7, `server.test.js`, app check "what fails is said" |
| 2 | Saved Spotify accounts lost | `main.cjs`, `spotify.js` | True. One failed read, then removing account A, left no accounts at all | Fixed | New `vault.cjs`: a missing file is nothing, a busy file is an error, nothing is written after it | `sign-ins.test.js` |
| 3 | History of 1.x not moved over, in silence | `worker.js` `load`, `store.js` `readLegacy` | True. After a failed read and one import it was never read again | Fixed | The failure is kept, said, and can be tried again in Settings or at the next start. Library and genres together | `library.test.js` 8 to 12, app check |
| 4 | Undo that fails halfway | `worker.js` `undoImport`, `app.js` | True. The screen showed the old library, the disk had the new one, and Undo was gone | Fixed | Stored first, then shown. Message with *Try again*. Draft untouched until it worked | `library.test.js` 13 to 15, app check |
| 5 | Two plays within a minute became one | `history.js` `addPlays` | True. 04:10 and 04:40 of one song: 1 added, 1 "duplicate" | Fixed | Exact times are compared exactly. A minute-only play is matched to an exact one | `history.test.js`, four new tests |
| 6 | Unused `FLAVORS` | `compose.js` | True. The page has its own list with labels | Fixed | Removed | Search of all code, full tests |
| 7 | Unused `matchKey` | `match.js` | True | Fixed | Removed, with the import only it used | Same |
| 8 | Unused `legacyNorm` | `text.js` | True. Genres of 1.x and old shared files go through other code, which is tested | Fixed | Removed | Same, and the tests for 1.x data |
| 9 | Unused `still` | `kit.js` | True. `motion.js` has the one in use | Fixed | Removed | Same |
| 10 | Unused `changed` | `send-youtube.js` | True. Checked whether a notification was missing: nobody listens for one after a save. Spotify's dialog sent one that nobody heard, which went too | Fixed | Both removed | Same |
| 11 | Unused `number` | `settings.js` | True | Fixed | Removed | Same |
| 12 | Search logic twice | `make.js` `startField`, `search.js` | Partly. The rules for arrow keys, the first mark and what a screen reader hears were the same. The rest differs for good reasons | Fixed | Three small functions in `answers.js` used by both. No shared component | `answers.test.js`, app check with keys in both fields |
| 13 | Counting songs per artist twice | `blend.js`, `compose.js` | True, and a change in one could have missed the other | Fixed | `startList` in `compose.js` | 648 playlists, 10,639 songs: identical before and after |
| 14 | Mapping of outside songs twice | `discovery.js`, `search.js` | True, but it is three lines, and the two name one field differently. Discovery's name is in answers already saved on disk | Kept | Nothing | Read |
| 15 | Winning range scanned twice | `strata.js` `label` | True | Fixed | The middle is kept from the first scan | 20,000 random charts: same labels, same places |
| 16 | Reduced motion asked twice | `kit.js`, `motion.js` | Same as 9 | Fixed | See 9 | See 9 |
| 17 | Long `createSongs` | `songs.js` | One subject with shared memory. Its parts are already separate inner functions, and records, names and the network are other files | Kept | Nothing | Read |
| 18 | Long `createSaving` | `saving.js` | The safest part of the app to leave alone: thousands of random playlist lives are tested against it, and it protects songs people added themselves | Kept | Nothing | `saving-random.test.js`, `saving-changed.test.js` |
| 19 | Long `createSpotifySession` | `spotify.js` | One sign-in with one token. Splitting it would spread the token | Partly: faults of 2 fixed, length kept | See 2 | `spotify*.test.js`, `sign-ins.test.js` |
| 20 | Long `createYouTube` | `youtube.cjs` | Same reason. Saving steps are already in `youtube-saving.cjs` | Kept | Only `forget` changed, for 1 | `youtube*.test.js` |
| 21 | Long `sendToYouTube` | `send-youtube.js` | One dialog with six views that share one state. Parts both services use are already in `send-parts.js` | Kept | Nothing but 10 | App checks of the dialog |
| 22 | Long `createNet` | `net.js` | One clock per service and one stop for everything. Checked as asked: after a no or a deletion nothing goes on | Kept | A growing list fixed, see section 3 | `server.test.js`, `queue.test.js` |
| 23 | Long `startField` | `make.js` | Same as 12 | Partly: shared rules moved, the rest kept | See 12 | See 12 |

### More about the five faults

**1. Deletion.** *Before:* the worker emptied its memory, then three stores one after another; the page then called the service and the desktop part in a row, without looking at the answer. That it was built for the case where everything works is an assumption, no note explains it. *Now:* one transaction for the library. Then the 1.x history, saved lookups and desktop files, each on its own. What is left is stored in the emptied library, so it survives a restart, and Settings offers it even with nothing else there. While everything is deleted, late saves are refused and lookups answer no. *Other way considered:* deleting the whole database file. Rejected, because another open window can block that, and nothing could then be remembered. *Left:* if the computer loses power between the two halves, the rest is deleted at the next start, not before.

**2. Accounts.** *Before:* `accounts.load().catch(() => null)`. The likely reason, an assumption: a damaged file should not stop the app. *Now:* that still works, but a file that is only busy is not treated as damaged. Every place that reads, changes and writes the list was checked. A file that can never be read is renamed to `.unreadable`, not deleted. *Left:* after such a loss the accounts have to be connected again.

**3. History of 1.x.** *Before:* any error meant "nothing there". *Now:* see the table. If a new history was imported meanwhile, the old one joins it only when someone presses *Try again*, without doubles, and genres typed in 2.0 win. *Left:* data of 1.x that can be read but makes no sense counts as nothing. It is not deleted.

**4. Undo.** *Left:* Undo is offered until the app is closed, as before. After a restart the import stays.

**5. Plays.** *Before:* song, minute and length made a play unique, so that the basic and the extended export could be joined. That reason is in the code. *Now:* each play that has an exact time keeps it. *Other way considered:* storing where each play came from. Not needed: the facts only the extended export has already tell the two apart, so saved libraries stay as they are. *Left:* plays merged by an earlier import are gone from the library, and importing the same extended files again brings them back. Two equal plays in one minute that are only in a basic export still count once. A 1.x play at exactly second 0 without any facts looks like a minute-only one.

## 3. What the review missed

| Severity | Where | Cause | What it did | Fix | Evidence |
| --- | --- | --- | --- | --- | --- |
| High | `main.cjs`, YouTube store | Same cause as 2 | One failed read wrote over the Google key, the sign-in and unfinished saves | `vault.cjs` | `sign-ins.test.js` |
| Medium | `worker.js` | Changes were made in memory first | *Never suggest*, genres and taken-back thumbs looked saved when they were not | Taken back when storing fails | `library.test.js` 17 |
| Medium | `kit.js` | Nobody caught a failed action | A button could do nothing at all, without a word | Every button's failure is said | App check |
| Medium | `worker.js` | Import, undo and deletion could overlap | The later one could work on a library that was being replaced | One after another | `library.test.js` 15 |
| Medium | `worker.js` `import` | The picture of Home for the next start was written first | After a failed import, Home could open with plays that were not stored | Written after the library | `library.test.js` 16 |
| Medium | `worker.js` `discover` | An answer came back after the library was replaced | Suggestions for the old library were kept for the new one | Checked on return | `library.test.js` 18 |
| Medium | `server.js`, `shelf.js` | Pictures still being written were not waited for | A cover could land in the emptied cache | Waited for, and questions are refused meanwhile | `server.test.js` |
| Medium | `store.js` | A failed connection was kept | Every later try failed too, until a restart | Forgotten on failure | `library.test.js` |
| Low | `net.js` | Each request stayed on a list until lookups were turned off | Memory grew all day | Taken off the list | 3,000 requests: 2.24 MB before, 0.66 MB now |
| Low | `worker.js` | An error without a text was not answered | The page would wait for ever | Always answered | Read |
| Low | `make.js` | No message for a draft | A draft that could not be saved said nothing | Says so | Read |
| Low | `app.css` | The heading row of *Your listening* has one button more with lookups off | In the smallest window the page was up to 17 pixels too wide and could be pushed sideways | Less space between the parts | App check: fails on the old styles, passes now |
| Low | `app.css` | The choices on *Make* were up to 3 pixels too wide for the smallest window | They took a second line, and one song less was in view. Found by GitHub's test | Smaller gaps and a shorter slider there | App check: fails on the old styles, passes now |
| Low | `app.css`, `send-spotify.js` | Left over | Two style rules and one signal nobody used | Removed | Search |

Found in the own new code while checking, and fixed before the final run: moving 1.x data over would have dropped a playlist someone had already begun. It is now kept, as with an import.

## 4. Code in numbers

From `dfd30a0` to the final code.

| | Added | Removed | Net |
| --- | --- | --- | --- |
| The app (`src`, `server`, `desktop`) | 379 | 178 | +201 |
| Tests | 431 | 9 | +422 |
| Notes | This report, and some lines in four others | | |

- Removed: functions `matchKey`, `legacyNorm`, `still`, the constant `FLAVORS`, four unused imports, two style rules.
- Files: one new in the app (`desktop/vault.cjs`), three new for tests. None removed.
- Packages: none added, removed or updated.
- The app got longer, not shorter. Most of it is what happens when something fails, which did not exist before.

## 5. Decisions

- **No new layers.** The fixes went into the files that had the faults. Only the encrypted files got a file of their own, because three stores need the same rule.
- **The stored format did not change**, so a library opened with this version still opens with the one before.
- **Long functions stayed** where they hold one state that would otherwise be passed around.
- **The search field and the search window stayed two things.** They differ in when they close, what a click does, what they show when empty and what Backspace does.
- **Recommendation rules were not touched.**

The reasons are also in [DECISIONS.md](DECISIONS.md).

## 6. Tests

All services were simulated. Nothing here is a live test.

| | Before (`a9410de`; app checks `fa6356c`) | Now | How |
| --- | --- | --- | --- |
| Unit tests | 397 of 397 | 433 of 433 | `npm test`, in three parts at once. 432 in the final run, and one test added after it, run with its file |
| App checks, real window | 76 of 76 | 77 of 77 | `npm run test:app` |
| The built program | 6 of 6 | 6 of 6 | `npm run test:packaged`, on an installer that was built here and not published |
| Skipped, blocked | 0 | 0 | |
| Real Spotify, YouTube, Last.fm | Not performed | Not performed | Needs a real account |
| Installing over 1.0.20 | Not performed | Not performed | Needs the owner's yes |

The review counted 473: 397 unit tests, 69 app checks and 7 that close the window. Now there are 36 more unit tests (18 for the library, 11 for sign-ins, 4 for plays, 2 for the service, 1 for the arrow keys) and one more app check.

**The first full run of the app checks failed: 49 of 70.** The cause was found before running it again. One older check empties the library with an internal command. Deleting now has two halves, and that check did only the first, so the next start of the app finished the job and deleted the 1.x data the following check had just put there. The checks after it build on each other and fell with it. The check now does both halves, as the app does. No check was removed or made easier, and the app's code did not change between the two runs.

New tests were also run on the old code, to see that they fail there: 16 of 18 in `library.test.js`, 4 of 4 for plays and 1 of 2 for the service. The two in `library.test.js` that pass on both guard what already worked. The one for the service that passes on both (a late picture) depends on the moment, so it guards the fix but does not prove the fault. `sign-ins.test.js` needs the new file and cannot run on the old code; there the fault was shown with separate scripts.

Speed, 200,000 plays, best of five, two runs each:

| | Before | Now |
| --- | --- | --- |
| First import | 278 to 287 ms | 291 to 309 ms |
| Same file again | 348 to 370 ms | 395 to 403 ms |
| Basic export over it | 181 to 193 ms | 195 to 201 ms |
| Learning | 57 to 62 ms | 59 to 61 ms |

**Looked at, in the running app with a made-up listener:** Home, *Make*, the start field, the search window, *Your listening*, Settings with its new rows, the question before deleting, the messages when something fails, the first screen after a deletion and the YouTube dialog. Each in dark, in light, and in a window of 760 by 560 with less motion, using the keyboard for the lists. No errors on the page. The one fault seen, *Your listening* being too wide, is fixed. The dialogs for importing and for Spotify were covered by app checks and not looked at again. A screen reader was not tried.

**On GitHub**, where the tests run on Node 22 and a smaller screen, three faults showed that this computer hid. Two were in the checks: a timer that Node 22 does not wait for, and a limit of about 4 seconds for a step in which the app itself waits 4.5. The third was the row on *Make* in section 3. All 433 unit tests pass there at `610215c`, and 63 of 70 app checks. After the fixes all 77 app checks were run again here and pass. Their run on GitHub comes with the next upload.

**After the first full runs** two style lines and three checks changed. The 190 unit tests and the app checks they touch were run again and passed, and the program was built and tested again from the final code. The other results still hold, because nothing they cover changed.

## 7. What still works as before

| | |
| --- | --- |
| Recommendations, playlists, blends, swaps | Same: 648 lists compared in full |
| Import, ZIP, both formats, genres file | Same, except that plays are no longer lost |
| Saving to Spotify and YouTube | Same code for saving. Simulated only |
| Search, shortcuts, arrow keys, screen reader marks | Same |
| Look, themes, motion, less motion | Same. One new row in Settings when something is left to do |
| Privacy, consent, lookups | Same, and stricter while deleting |
| Workers, caches, lazy pictures, start | Same |
| Libraries stored by earlier 2.0 versions and by 1.x | Open as before |

## 8. What is left

**Before a release**
- One save to a real test playlist on YouTube, and one on Spotify with this version
- Installing it over 1.0.20 on a real computer

**Soon**
- Nothing known

**If wanted**
- `make.js` still has very long lines
- The three-line mapping of finding 14

**Should stay**
- `saving.js` and `net.js` as they are: their length comes from what they protect against

## 9. Judgement

By the person who did the work, so the evidence counts more than the word.

| | | Why |
| --- | --- | --- |
| Data safety | Good, was weak | Each failure named in the review is now made to happen in a test |
| Error messages | Good | Failures are said, with a next step |
| Dead code | Good | A search over all files finds nothing unused |
| Duplication | Good | What had to stay the same in two places is in one |
| Readability | Fair | Dense lines in `make.js` and the app checks |
| Tests | Good | They run the real worker, service and window, with simulated services |
| Live services | Not verified | No score |

## 10. Recommendation

**Ready to merge with minor concerns. Not yet ready to release:** it needs the two real saves and the real installation above. Merging starts a release in this project, so the two go together and need the owner's yes.
