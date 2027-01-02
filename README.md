# Playlist Studio

Playlists made from the music you actually play. Playlist Studio reads the listening history Spotify gives you, works out on your own computer which songs matter to you and which ones you have forgotten, and builds playlists you can send to Spotify or YouTube.

It is free, needs no account of its own, and works offline.

![Making a playlist](docs/images/make-dark.png)

## Install

**Windows app.** Download the newest `Playlist-Studio-Setup` file from [Releases](https://github.com/FrOxyz06/my-playlist-studio/releases). The installer is not signed, so Windows may ask you to confirm it. [How to check a download](SECURITY.md#checking-a-download).

**From source.** Install Node.js 22 or newer, then:

```sh
npm install
npm run desktop   # the desktop app
npm start         # or in a browser, at http://127.0.0.1:8791 (no YouTube)
```

Only one can run at a time, because both use port 8791.

## Get your history

1. Open [Spotify's privacy page](https://www.spotify.com/account/privacy/) and request your data. *Account data* covers the last year. *Extended streaming history* covers everything and tells the app about skips, so it gives better results.
2. When Spotify emails you, drop the ZIP or the JSON files onto the window.

You can import again whenever you like. Plays you already have are ignored, and an import can be undone. To look around first, choose **Try the sample**.

## What it does

- **Favorites, Lately, Forgotten, Surprise me.** Four ways into your history. *Forgotten* finds songs you used to play a lot and then stopped.
- **Start from anything.** A song, an artist, a genre, or several at once. The song can be one you have never played, and no history is needed for that.
- **A slider from all yours to all new.** New songs come with the reason they were picked. This needs online lookups, which are off until you allow them.
- **A playlist from one time.** Pick the last four weeks, a year, or drag across the chart in *Your listening* to choose one summer.
- **Editing that keeps up.** Lock songs, swap one for another, move, remove and undo, one song or several at once. Locked songs stay when you shuffle.
- **Home.** Every day another song you loved and left, and playlists that are ready to open.
- **Artists and genres.** Every artist has a page with your songs, your plays over time and who you play them beside. Make a playlist from any of them or from a genre, correct the genres of any artist, and export or import your labels.
- **Your listening.** Your top songs and artists, artists over time, hours of the day, music that looks like it was not you (sleep sounds, someone else's playlist), and a test of how well the app predicts what you go back to.
- **Taste cards.** Trade a small file with a friend and blend your tastes. It lists favorite songs with a strength from 1 to 10, and no dates or play counts.

### Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl K` | Search songs, artists and commands |
| `Ctrl 1` to `Ctrl 4`, `Ctrl ,` | Home, Make a playlist, Artists and genres, Your listening, Settings |
| `Alt Left` | Back |
| `Ctrl F` | Find in this playlist |
| `Ctrl Z` | Undo |
| Up, Down | Move between songs |
| `Ctrl` or `Shift` click, `Shift Up`, `Shift Down`, `Ctrl A` | Choose several songs |
| `L`, `Delete`, `Alt Up`, `Alt Down` | Lock, remove or move the selected songs |

## Send to Spotify

Choose **Send to Spotify** and sign in in your browser. Songs are matched by Spotify's own ID when your history has one, otherwise by title and artist. Anything uncertain is shown to you, and a missing song never blocks the rest. Live and cover versions are never chosen for you. At the end you get a link to the playlist and a list of what is missing, with another version one click away.

Sending the same playlist again asks whether to update the one on Spotify or make a new one. If you changed it on Spotify in the meantime, the app says what is different and you choose: keep your changes or replace them.

Spotify limits apps like this one to a handful of approved people, and the app's owner needs Premium. If sign-in is refused, create your own app at [developer.spotify.com](https://developer.spotify.com/dashboard), add `http://127.0.0.1:8791/callback` as its redirect address, and paste its public Client ID under **Settings**. Never paste a Client Secret.

## Send to YouTube

YouTube needs a free key of your own from Google. The app walks you through it once, in four steps, without payment details. Google allows 100 searches a day, so a long playlist may take two days. Progress is saved after every song, and a save that stops halfway carries on without adding anything twice. A video that YouTube refuses is skipped and listed at the end.

Sending the same playlist again asks whether to update it or make a new one. If you changed it on YouTube, you choose what happens to your changes. Details of matched videos are removed after 30 days, as YouTube requires, and asked for again when you need them.

## Privacy

- Your history never leaves your computer. There is no server, account or analytics.
- Online lookups are off until you say yes. When on, the app sends the titles and artists it needs, and what you type to find a song, to [ListenBrainz](https://listenbrainz.org), [MusicBrainz](https://musicbrainz.org) and the [Cover Art Archive](https://coverartarchive.org), and to Last.fm if you add a key. It asks Spotify for the covers of the songs you see, without an account. It never sends dates, play counts or who you are. They also go to [Wikidata](https://www.wikidata.org), to find the right artist and the record a song is on, and artist names to [Wikipedia](https://en.wikipedia.org) for the short text on their page. Pictures of artists come from Spotify, and photos from [Wikimedia Commons](https://commons.wikimedia.org). If you had said yes to lookups before all of that existed, you are asked once more, and until then only what you agreed to is used.
- YouTube sees only the songs you send it. Spotify also gets what you type when you search for a song while connected, and, while connected, song names for covers that are still missing if lookups are on.
- Sign-ins are encrypted with Windows, kept away from the page that draws the app, and last at most six months, as Spotify requires. *Disconnect* removes them. **Settings, Delete everything** removes the history, playlists and saved lookups.

[How the app is protected, and how to report a problem](SECURITY.md).

## Development

```sh
npm test            # unit tests, about a second
npm run test:app    # drives the real desktop app in a temporary profile
npm run bench       # compares 1.0.21, 2.0 and simple rules on a made-up listener
npm run bench -- path/to/your/history   # the same on real files; prints totals only
npm run dist:win    # builds the installer into dist/, never publishes
npm run test:packaged   # checks the built app: it starts, and refuses changed code
```

| Folder | Contents |
| --- | --- |
| `src/core` | History, recommendations, matching. Pure functions, no page or network |
| `src/ui` | The interface, and the worker that owns your data |
| `server` | The local server and the online lookups |
| `desktop` | Electron window, encrypted sign-ins, YouTube, updates |
| `bench` | The benchmark and a frozen copy of the old recommender |
| `.claude/skills` | A review checklist for this project, for people and for Claude Code |

More: [how the recommendations were measured](docs/BENCHMARKS.md), [research and decisions](docs/DECISIONS.md), [before and after audit](docs/AUDIT.md).

### Releasing

Raise the version in `package.json` and `package-lock.json`, update `RELEASE_NOTES.md`, then push a matching tag such as `v2.0.0`. The workflow tests, builds and publishes. Installed copies ask before downloading or restarting. A push to `main` publishes only if the commit message contains `[release]`.

## Known limits

- The recommender was measured on one real listener and on twelve made-up ones. For most of them it is level with simply counting recent plays. For some, and for *Forgotten* on the real listener, counting is a few points better. Whether people like the new songs it suggests has not been measured.
- Spotify no longer offers audio features to new apps, so "goes with" means *played together*, not *sounds alike*.
- Encrypted ZIPs and ZIPs over 4 GB must be extracted first.
