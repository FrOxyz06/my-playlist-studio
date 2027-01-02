---
name: playlist-studio-review
description: Review, harden, test or prepare a release of Playlist Studio, this Electron app that builds playlists from Spotify listening history. Use it for any request to review or audit this repository, check its security or privacy, look for bugs, upgrade Electron or other packages, change sign-in, file import, the local server, matching or recommendations, build the installer, or get a version ready, even when the request only says "improve the app" or "is it safe?".
---

# Reviewing Playlist Studio

People give this app their whole listening history and their Spotify and Google sign-ins. A review is good when it finds what would lose, leak or misstate that. Read `docs/DECISIONS.md` first: it holds the research and the ideas already rejected, so neither has to be done again.

## Limits the owner has set

- Free forever: no paid service, no subscription, no paid AI.
- Nothing is pushed, released or opened as a pull request without the owner's approval in that conversation. `[release]` in a commit message on `main` publishes, so never write it.
- Real listening files are private. Use them only for totals, never commit them, and never print names from them.
- Claims about recommendations need a benchmark run behind them.

## Where trust ends

Follow data across each line below, and ask what the worst possible input does. Every rule exists because breaking it once caused a real bug.

| From | Rule | Look in |
| --- | --- | --- |
| Page to main process | The page asks for named actions and never receives a token. Main checks the sender and every value | `desktop/main.cjs`, `src/core/spotify.js` |
| Other programs to the local server | `/api` needs the secret made at each start. Lookups stay off until the page says otherwise | `server/server.js` |
| Browser to a sign-in return | Only the state this app created is accepted, once, for ten minutes | `src/core/spotify.js`, `desktop/youtube.cjs` |
| Files to the library | Sizes, dates, names and ZIP entries are bounded. A file is read back successfully before it is saved, or the app may never open again | `src/ui/worker.js`, `src/core/history.js`, `src/core/zip.js` |
| Someone else's file to your data | A shared playlist never becomes history. Its links count only after Spotify confirms the song | `src/ui/app.js`, `src/core/share.js` |
| Music services to the screen | Replies are cut off at a size, and odd names dropped | `server/read.js`, `server/sources.js` |
| Build to users | The release job runs no package code. Actions are pinned. Fuses stay on | `.github/workflows`, `package.json` |

## Mistakes this code invites

- **Names as object keys.** An artist can be called "Constructor". Use `table()` from `src/core/text.js` or a `Map`, never `{}`.
- **Text that only works in English.** Try Hindi, Thai, Japanese and Arabic titles, "AC/DC", "!!!", and a title with two dashes.
- **`loved` shown to a person.** It counts a half-heard play as half. Anything on screen uses `counted` or `recent`.
- **Reasons that are nearly true.** Each number must be countable in the history for the period named.
- **Muted, skipped and never played are three different things.** "New to you" means never played at all.
- **A failed request is not a "no".** Offline, out of quota and "deleted" need different answers. A lost reply may still have worked, so check what arrived before sending again.
- **Work that finishes late.** Turn lookups off, switch page or delete everything while a request is under way, then see what gets written.

## Method

1. Run the checks once, so later failures are yours.
2. Read whole files along the lines above. Searching for risky words finds little here.
3. Prove each finding with an input that goes wrong. Drop what you cannot make fail.
4. Fix the cause, and add a test that fails without the fix.
5. Rerun everything and report what failed, what is fixed, and what nobody could check.

## Checks

| Command | Proves | Notes |
| --- | --- | --- |
| `npm test` | Rules and edge cases | About a second |
| `npm run test:app` | The real app, with outside services simulated | Uses port 8791. Close the app first |
| `npm run bench` | Recommendations against 1.0.21 | Add a folder for a real history. Needed after any change in `src/core` |
| `npm audit` and `npm audit signatures` | Known problems and tampered packages | |
| `npm run dist:win` | The installer builds | Fails when the folder path is very long. Clone somewhere short |
| `npm run test:packaged` | The built app starts, refuses changed code and ignores debug switches | After `dist:win` |

Checks that start the app share port 8791, so run those one at a time. Unit tests, the benchmark and the installer build can run alongside.

After changing a screen, look at it in both themes and at the smallest window size, and use it with the keyboard only.

## Upgrading Electron

Read the release notes and open crash reports for the exact version, not only the major one. Stay on a supported line, let a new version age about a week unless it fixes a security hole, then run every check above including `test:packaged`.

## Report

Lead with what a user would notice. For each finding: what goes wrong, how to make it happen, how serious it is, and the fix. End with what was not verified. Signing in to real Spotify and Google accounts always needs the owner.
