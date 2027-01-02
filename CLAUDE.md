# Playlist Studio: working rules

Free Windows desktop app (Electron, plain JavaScript modules, no bundler). Decisions: `docs/DECISIONS.md`. Where things stand: `docs/STATUS.md`.

## Hard limits
- Free forever: no paid API, subscription, billing or required AI service. Listening data stays on the computer.
- Never commit secrets or anyone's listening history.
- `main` publishes. Merging, tagging, publishing, uploading and any change to a real Spotify or YouTube playlist need the owner's yes each time.

## Who may do what
| Role | May | May never |
|---|---|---|
| Manager (main conversation) | Merge, change shared packages, links, worktrees and settings | Skip the owner's approval where it is needed |
| Engineer | Edit the files assigned to them, in their own worktree | Touch anything else |
| Tester | Run the tests they were given, in a separate copy | Change source files or shared packages |
| Reviewer | Read | Change, delete, install, uninstall, repair or run anything that writes |

- Shared packages (`node_modules`), links, junctions, worktrees and configuration change only with the manager's approval.
- An agent that meets an unexpected environment problem reports it and stops. It does not repair it.
- No extra agent just to check another agent, unless there is a concrete reason.
- On the owner's computer a check runs before every agent action (`.claude/guard/`, kept out of Git because it holds local paths). Agents that are not listed in its `roles.json` are read-only. It reads commands, not what a script does once it runs, so testers also get their own copy of the packages.

## Testing
- Run only the tests a change affects. Run the full suite once, at the end, on the final code.
- A passed result stays valid until something it covers changes. Record result and commit.
- Two failed tries of the same test, then find the cause before trying again.
- One owner for testing. Reviewers read the recorded results first.
- Say LIVE, SIMULATED or NOT TESTED. Never call an integration working after a simulated test only.

## Incidents
| What happened | Root cause | What prevents it now |
|---|---|---|
| A reviewer deleted a test copy's `node_modules` with `rm -rf`. It was a junction to the real packages. Only the link went; the real folder was checked and is complete. | Reviewers had full write access, and test copies pointed at the real packages. The rule existed only as text. | Agents cannot delete folders or touch `node_modules`. New test copies use separate packages. |
| A reviewer wrote a file into the real project by mistake and removed it again. | Commands start in the project folder, so a relative path landed there. | Relative writes into the project are refused for agents. |
| Several agents ran the same full test suite on the same code. | No owner for testing and no shared record. | One testing owner and a record of result and commit. |
| Saving a playlist could delete songs the person had added by hand. Normal tests passed. Found in review, before any upload. | Tests only covered playlists nobody else had changed. | The app removes a song only if it can show it added it. Random edits between saves are tested. |
| Removing one saved Spotify account could lose all others, and a YouTube sign-in could be written over. Found in an outside review, before any release. | A file that could not be read for a moment was taken for an empty one (`catch(() => null)`), then saved. | A failed read throws and nothing is written. `test/sign-ins.test.js` makes reads fail before every change. |
| *Delete everything* said it was done when a part had failed. Found in the same review. | The answer of the local service was not checked, and the screen was emptied before the disk. | Storage first, screen after, and what is left is named. `test/library.test.js` runs the real worker on storage that fails. |
| The Artists and Genres pages crashed when opened first. Tests passed. | A value was used before it was defined, and every check opened Genres first. | An app check opens that page first, before any genre is known. |
| App checks failed when the window was minimised or covered. | Windows pauses pages it thinks nobody sees. | The checks keep the page awake. |
| The Windows installer could not be built inside this project folder. | The folder names are so long that one path passed 260 characters. | Build the installer from a copy in a short folder. |
| "Delete everything", pressed while the sample was open, also deleted the person's own hidden playlists. Found in review, before any upload. | The button cleared the whole store, and the question counted only what was visible. | In the sample the button only closes the sample. A test keeps three own playlists through it. |
