# Research and decisions

What was found, what it led to, and what is only an assumption. Research done in December 2026.

## The idea

Streaming services know what you play, but do not let you look at that knowledge, correct it, or ask it for something. Playlist Studio 2.0 is **a private memory of your music that you can inspect and correct**. Everything that did not serve that was removed.

## What listeners complain about

Read directly in the linked pages. These are individual complaints, not measured demand.

| Complaint | Source | Answer in 2.0 |
| --- | --- | --- |
| Recommendations repeat the same songs | [Spotify community](https://community.spotify.com/t5/Accounts/Discover-Weekly-keeps-recycling-the-same-songs/m-p/4289286/highlight/true) | Songs shown often without being kept step back |
| Too much of one artist | [Spotify community](https://community.spotify.com/t5/Live-Ideas/Improve-discover-weekly-Less-repeat-artists/idi-p/7516193) | Artist limit, and never twice in a row when avoidable |
| Sleep or children's music spoils the taste profile | [Spotify community](https://community.spotify.com/t5/Implemented-Ideas/Discover-Exclude-selected-Playlists-from-Taste-Profile-and/idc-p/5466608/highlight/true) | The app points out suspicious listening and you decide |
| Shuffle does not feel like shuffle | [Spotify community](https://community.spotify.com/t5/Implemented-Ideas/All-Platforms-Option-to-have-a-true-shuffle/idi-p/4880594/highlight/true/page/198) | Different songs, with locks |
| Converters pick the wrong version silently | [Playlistgo comparison](https://www.playlistgo.io/compare/tunemymusic-vs-soundiiz/) (a competitor's page) | Uncertain matches are shown before anything is saved |
| Playlist converters put limits behind payment | [Trustpilot](https://www.trustpilot.com/review/www.tunemymusic.com) | Free |

**Assumed, not verified:** that people will request their data export and wait for it. This is the biggest hurdle in the product, and is why the sample exists.

## What the platforms allow

| Fact | Source | Consequence |
| --- | --- | --- |
| Small Spotify apps (now called the Personal tier) are limited to the owner and five users, and the owner needs Premium | [Access tiers](https://developer.spotify.com/documentation/web-api/concepts/access-tiers) | Everything works without Spotify. Users can bring their own Client ID |
| Recommendations, related artists and audio features are closed to new apps | [November 2024 changes](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api) | No claim of sound analysis. Similarity comes from what was played together |
| Spotify sign-ins expire six months after approval | [Refresh token change](https://developer.spotify.com/blog/2026-06-18-refresh-token-expiration) | The app uses the same six months. It asked after 30 days before, and blamed Spotify for it |
| When someone disconnects, their Spotify data must be deleted within five days | [Developer policy](https://developer.spotify.com/policy) | *Disconnect* removes the sign-in and the saved account at once. Before, the account stayed listed and could be used again |
| YouTube allows 100 searches a day; adding a song costs 50 of 10,000 units | [Quota costs](https://developers.google.com/youtube/v3/determine_quota_cost) | Matches are remembered, progress is saved per song, links open without quota |
| YouTube details may be kept 30 days | [Developer policies](https://developers.google.com/youtube/terms/developer-policies) | Older matches are checked again by ID |

**Open question for the owner.** From 7 January 2027 [Spotify's policy](https://developer.spotify.com/policy) restricts analysing Spotify content and training models on it. Whether a person's own privacy export counts is not stated. The app reads only that file, on the owner's computer, trains no model, and shares only song and artist names when online lookups are on. Ask Spotify before growing past personal use.

## Technical decisions

**One worker owns the data.** Import, storage and recommendations run off the page, so the window never freezes. The page asks for small answers.

**Plain modules, no framework or bundler.** The old project had no build step, and that is worth keeping. What it lacked was boundaries: files replaced each other's functions at run time.

**A recommender you can read.** Each song gets a value from how it was played (finished, sought out, skipped), how long ago and how regularly, following [human memory models tested on music](https://arxiv.org/html/2108.02138v2). Songs played in the same sitting are neighbours, counted with [smoothed co-occurrence](https://aclanthology.org/Q15-1016.pdf). A sequencing step then spreads artists and puts neighbours together. New songs from several sources are merged with [rank fusion](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf). Every reason shown comes from the values used.

**No machine-learned model.** One was tried and measured. It added 1.6 points where the app was already good and nothing where it was weak, in exchange for results nobody can explain.

**ListenBrainz for new songs.** It is open, free and needs no key. It replaces a design that needed a Last.fm key *and* a Spotify sign-in. Part of it runs on their experimental server, so failures fall back to your own songs with a message. Its list of popular songs started to refuse programs without an account, so the app no longer asks for it: other songs by the same artist, and well-known songs by similar artists, take its place.

**Wikidata, MusicBrainz and Wikimedia Commons behind it.** Wikidata tells genres, Spotify numbers of artists and albums, and how well known a song is, for dozens of artists in one request. MusicBrainz knows more small artists but answers one question a second and is often busy, so it comes last, in the background. A page that asks to verify the browser is taken as a no, and that service is left alone for an hour at least.

**The artist page is put together from four services, and shows what is there.** The text is the beginning of the English Wikipedia article that Wikidata names for exactly that artist, never one found by name. Albums and their order are from MusicBrainz, their covers from Spotify where Wikidata knows the number of the album there, otherwise from the Cover Art Archive. Spotify's are shown whole and never written to disk. Links are from Wikidata. "Similar" starts with who is played together at ListenBrainz. That list leans to the most popular artists, so only those who share a genre count, and members of a band only with a career of their own. A part that is late is named and comes later; a part nobody knows is left out. Which artists are new to you is decided on this computer.

**The artists someone plays most are got ready in the background.** While no page is waiting for anything, the service goes through the 24 most played artists, one step at a time, and keeps the free covers of their albums on disk (at most 300 MB for all pictures, those not used for the longest time go first). A saved cover comes before Spotify's, whose pictures may not be stored. Live, two artists, one run: album names at the next start after 0.1 s instead of 3.4 and 1.2 s, ten of twelve covers within 0.4 s. The background work took about a minute for each artist.

**The page asks for all its pictures at once, and asks again soon.** A browser has six connections to one place. A cover that was not ready used to hold one of three places for 1.2 seconds, so covers that were ready waited in line behind those that were not. Now "not yet" comes after a quarter of a second, small covers are asked for while the big ones are chosen, and questions about photos have a line of their own. Live, a first start of Home, one run each: the last small cover after 13.5 s instead of 46, a second start complete after 2.8 s.

**The other pages get their pictures while Home is on show.** They used to begin when a page was opened. Now Home's own pictures go first, then those at the top of *Artists and genres*, *Your listening* and the ready playlists, into memory only. This work goes last in the line, holds at most two pictures and one question about a photo at a time, and rests while the page of an artist or a playlist is open. Live, one run: half of the pictures of *Your listening* after 0.07 s instead of 1.9 s, and Home whole again after 0.08 s. Pictures that come together appear as one wave in reading order. All of this motion is left out when Windows is set to less motion.

**Old data is copied, not moved.** 2.0 reads the 1.x history once and leaves the original in place until you choose *Delete everything*. When it cannot be read, the app says so and offers to try again. It joins a history that was imported meanwhile only when someone asks for that.

**A failed read is never an empty answer.** "There is no file" and "the file cannot be read now" are different things, for saved sign-ins (`desktop/vault.cjs`) as for the 1.x history. After a failed read nothing is written. A sign-in file that can never be read again, as after moving to another computer, is put aside as `.unreadable` and not deleted.

**What is shown is what is stored.** An import, an undo, a genre or a *Never suggest* is stored first and shown after. If storing fails, nothing changes on screen, the message says so, and it can be tried again.

**Delete everything has two halves.** The library goes in one step: all of it or nothing. The 1.x history, saved lookups and the app's temporary files follow, each whatever happens to the others. What is left is written down by name, offered in Settings and tried again at the next start. Accounts stay connected, and playlists on Spotify and YouTube stay there.

**Two plays of a song within one minute are two plays when their exact times are known.** The basic export only knows the minute, so a play from there counts as one of the exact ones of that minute and length, never as a further one. Two equal plays within one minute that are only in a basic export cannot be told apart and count once. Before this, the second exact play was lost: importing the same extended files again brings it back.

## Security decisions

The full review before release followed [Electron's checklist](https://www.electronjs.org/docs/latest/tutorial/security) and read every file that handles sign-ins, files from others or network replies.

| Decision | Why |
| --- | --- |
| The Spotify sign-in lives in the main process and the page asks for named actions | A flaw in the page could otherwise read the tokens |
| The local service needs a secret made at each start | [Any program or website on the computer can try a local port](https://av.tib.eu/media/51616) |
| The page may only run its own scripts and reach its own service, enforced with Trusted Types and a content policy | Song names come from files and services nobody controls |
| [Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) and [code integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity) are on | The installed program cannot be used to run other scripts and refuses changed code |
| The installer no longer offers a folder | In a shared folder, other accounts could replace the program |
| The release workflow builds with read access only, pins every action, and [records where a file was built](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) | A bad package must not be able to publish |

**Open question for the owner: signed updates.** An update is checked for damage, not for who made it, so whoever controls the GitHub account controls the updates. Two free ways to close that gap: a signing key only the owner holds, kept off GitHub and checked by the app, or [SignPath's free signing for open source](https://signpath.org/terms), which needs an open-source license in this repository and also removes the Windows warning.

## Removed

| Removed | Instead |
| --- | --- |
| The turntable as the main thing on the page, status eyebrows | The playlist itself. The idea of a record on show came back as the playlist's cover, see *Brought back* |
| Separate Familiar, Discover and Blend modes | One slider from all yours to all new |
| Typing genres by hand for every artist | Looked up when online lookups are on. Every artist can still be edited on the artist's page, and version 1 labels and label files are kept |
| Needing a Last.fm key | Optional |
| Confirmation prompts for things that can be undone | Undo |

## Brought back

The owner found that 2.0 missed things 1.0.21 had. Comparing every control of both versions, instead of only the main features, showed these losses. All are back.

| Lost in 2.0 | Now |
| --- | --- |
| Searching all music for a starting song | Works wherever a song can be typed. Uses Spotify when connected, otherwise ListenBrainz's free search |
| Staying close to the starting song | A quarter of the playlist is by the same artist when the history allows, and overall favorites count for less. A limit per artist set in *Options* still wins |
| Making a playlist with no history | The first screen starts from any song |
| Recent picks, and suggestions with covers and a refresh | In the list under the starting-song field |
| A cover on show | The cover of the first song that has one is the picture of the playlist. The owner wanted the cover to lead and the turntable as inspiration only. Without covers, the playlist's stripes stand in |
| Typing an exact length | The number can be typed, 1 to 200 |
| Finding a song inside a playlist | *Find in this playlist*, `Ctrl F` |
| The genre screen, with export and import | *Artists and genres*. Opens version 1 files |
| A file with a link per song | *Export song links* |
| Covers from Spotify | The first place asked, with no sign-in needed. See *Where covers come from* |
| Theme switch, import, remove and song links in plain sight | Title bar, sidebar and song rows |
| Notice of a new version | A button in the title bar. 2.0 found updates at startup but never said so |

What someone types is only sent outside after a pause in typing, never when they chose to stay offline, and is not saved by the free search. Page colours taken from a cover only worked in the light theme of 1.0.21 and made some text hard to read; see *The cover leads the page* for how they came back.

### Said out loud

A second walk through both apps side by side, with the owner's own history, showed that 1.0.20 explains itself better. 2.0 now does too:

- Every control has its name above it, and beside the name what is chosen: *Your songs: The ones you return to*, *New music: None*. The slider had no visible name.
- Lengths of 10, 25 and 50 are one click. Any other number is typed. They replace the plus and minus buttons, which took five clicks from 25 to 50.
- *Different songs* replaces *Shuffle again*, which sounded as if it only changed the order.
- *Add a song* comes after the last song. *Share or export* is a button instead of hidden behind the three dots.
- *Artists and genres* offers *Look up genres* on the page. It used to point to Settings.
- Genre lookups wait while a search for new music runs, because both use the same slow, free services.
- Where artists are from only changes the order of new songs. It is worked out for each search, never saved about the person, never shown, and a late answer never holds up a list.

## The cover leads the page

The owner cares about what the app does and how it looks, more than about how it explains itself. Both apps were then used from start to finish with the same starting song. 1.0.20 had the stronger page: one big picture on the left, choices on the right. 2.0 had the better playlist (18 artists where 1.0.20 gave 24 songs by one), but a small striped picture under a crowded toolbar. What changed:

- The cover sits in a band across the top, with the starting-song field, the name and *Send to Spotify*, *YouTube*, *Keep* and *Share or export* beside it. It was first a full-height column on the left. The owner found that column mostly empty, and it was: everything under the buttons was bare colour. The band gives that width to the songs.
- The band takes its colour from the cover. Only the hue is used; lightness is fixed per theme, so text stays readable. This is what went wrong with cover colours in 1.0.21. The few covers that only a connected Spotify account finds may not be read by the page, so they use the colour of the first artist.
- Without a cover, five broad bands replace one thin stripe per song, which looked like a barcode.
- After choosing a starting song, the list of suggestions stays closed. It used to open again on top of the new playlist.
- Swap, remove and more are always visible on a song. They only appeared under the pointer.
- One length control instead of two that both said 25, and one search field on the page instead of two.
- The picture of a song opens it in Spotify, to listen.

## Where covers come from

The owner tried 2.0 and asked where the covers were. They were off until online lookups were allowed, and only the main page offered that. A test with 24 famous songs then showed that allowing them would have disappointed too: the Cover Art Archive gave 3 covers in 23 seconds, and the rest timed out.

- Covers now come from the public card Spotify offers for every song ([oEmbed](https://developer.spotify.com/documentation/embeds/tutorials/using-the-oembed-api)), which needs no account or key. ListenBrainz says which song it is, for a whole list in one request. The same 24 songs gave 22 covers in 1.4 seconds.
- One song is on many records, and the first one listed was often a collection. The app now looks for the record it first came out on, and shows that. Of 40 famous songs, 39 had their original album or single; *Lose Yourself* got another Eminem single.
- Pictures of artists come from Spotify's card too, only when the name on it matches. Until one is found, a free photo from Wikimedia Commons is offered with its author and licence.
- A connected Spotify account and then the archive fill in what is missing, one song at a time, so they hold nothing up.
- A history from Spotify names only the first artist, while songs are filed under all of them, so most songs with guests had no cover: 1 of 24 famous ones was found. The app now also asks with the guests in the title, then with the names the song is filed under. The same title, version and artist are required, so another song's cover is never shown. In a mixed list of 29 songs with guests or little-known artists, 28 now get a cover; the other was a song the test had under the wrong artist.
- Covers no longer depend on ListenBrainz alone. Wikidata names the first record of the songs of a whole page in one question, usually in a second or two, and ListenBrainz is asked about the rest, or when Wikidata is late. Only an album from the time of the song counts, never a collection or a live record, and when two artists share a name nobody guesses. Two other ways were tried and turned down: MusicBrainz’ search was refused most of the time and put *Back in Black* on another record, and of 30 Spotify song numbers in Wikidata four led to collections.
- Records that Wikidata knows without an address at Spotify waited for the archive, often 5 to 10 seconds. MusicBrainz is now asked at the same moment which editions of that record are on Spotify, by the record's id, and the card has to bear exactly its name. The first picture is enough.
- Lookups leave through a browser session of their own (`desktop/lookups.cjs`), kept in memory only: no cookies, no cache, nothing of it in the profile, and apart from the window's session. Node's own connection waited for the IPv6 name of every new host, which some networks leave unanswered for 4 to 18 seconds. The browser engine does not wait. It would also have told each service the language of the computer, so that is left out. Outside the desktop app nothing changed.
- Addresses of artists come from Wikidata, which anyone can edit. Known services open by their exact name or a real part of it. A website opens only when it is https on a public name, without a user name, port or number, and its label says where it leads. `src/core/links.js` decides, for the page and for the window that opens it.
- *Show covers* is a button on the picture itself and on *Your listening*. Nothing is sent before a yes.
- Spotify's [design rules](https://developer.spotify.com/documentation/design) ask for whole covers with nothing on top, and a link back. So the disc behind the cover is gone, the play sign takes the place of the song's number, and every cover opens the song in Spotify. Their pictures are kept in memory only.
- Still open before a release: the rules also ask for Spotify's logo near its content. The app names Spotify in words until the official file is there. Its place is `src/ui/brand.js`: put the [full logo](https://developer.spotify.com/images/guidelines/design/2024-spotify-full-logo.zip) at `assets/spotify-logo.svg` and set `HAS_LOGO`. It must be at least 70 pixels wide, unchanged, in one color (black on light, white on dark), with free space of half its icon around it, never on a cover and never inside a sentence.

## One look on every page

Home and the artist page had the app's own look: covers on layers of colour. The other pages had plain headings, lines and grey boxes. They now share it, without new features:

- *Artists and genres*: each genre is a block in the colour of its leading artist, with fewer and larger pictures beside it. A genre opens with four of its covers.
- *Make a playlist*: a larger cover and name, on waves of the cover's colour. Swap, remove and more stay visible on every song: hiding them was tried again and taken back, for the reason given under "The cover leads the page".
- *Your listening* starts in the colour of the artist played most. Its head stays in reach and takes the page's colour while it scrolls.
- *Settings*: lines between the choices instead of grey boxes.
- A place whose picture is missing or on its way shows hills in the artist's colour instead of a flat square.
- The waves behind these smaller parts stand still. Only the large ones at the top of a page drift.

## Considered and rejected

A player or DJ mixer (Spotify's rules and scope), anything based on audio features (closed), cloud accounts and social feeds (privacy, running costs), a bulk playlist converter (not the purpose), Deezer or iTunes previews (licence conditions).

## The timeline moved off the main page

The timeline was meant to be the one idea of 2.0 and sat at the top of the main page. The owner opened it and asked what it was, which is the answer to whether it worked there. Now *Your listening* starts with top songs and artists, the chart comes below them with a title and one line on how to read it, and it shows five artists instead of seven and a grey rest. Choosing a time no longer needs the chart: a menu does it there and under *Options*, and a chosen time shows as a chip in the starting field.

## The first screen, search, settings and Your listening

- The first screen shows Home as it will look, made from the sample, behind one clear choice. Its covers are drawn by the app, since the sample's artists do not exist, and nothing is asked of any service for them.
- *Your listening* shows artists as people, larger than songs. The covers in the song list are not used for them again when another song has one.
- The search window finds what the app can do by other words too: *theme*, *sign in*, *backup*. Artists open their page.
- Settings has one place per subject. Setup steps open in a window of their own instead of standing on the page.
- The genre page fills in while answers arrive, at most once a second, and keeps the place and the focus. When the services cannot be reached it says so once, with *Try again*.
- A "no" to artist photos stays when lookups are turned off and on again.
- With few artists a cover may show in two playlists on Home. A plain block looked like a fault.

## Make: songs first

- The first song used to start below the middle of the window. The coloured band is lower, the choices take one line, and *Options* moved beside *Different songs*. A window of 1280 by 860 shows 9 songs instead of 6, one of 760 by 560 shows 4 instead of 2.
- While the songs scroll, the band shrinks to a small cover, the name and the buttons. The cover gets smaller but stays whole, and no word ever stands on it.
- The ready-made ideas moved from their own row into the list of the start field.
- With *New music* at *All*, none of *Favorites*, *Lately* and the others is chosen, since none is used. Choosing one brings half of your own songs back.
- Several songs are chosen the way files are: with Ctrl, Shift, or the keyboard. What happens to them is one step for *Undo*.
- Songs glide to their new place. With less motion asked for in Windows, they are simply there.

## Saving a playlist

- **The service is the truth.** Spotify and YouTube share one way of saving (`src/core/saving.js`). Per playlist and account it keeps one record: what the service last confirmed, what is wanted, and what was asked for without an answer. Before an update the playlist is read and compared with that record.
- **A song is only taken out when the app can show it put it there, or when the person chose Replace in that very save.** The choice is never written down: a Replace that was cut off is asked about again. In doubt a song stays, and the dialog says so. `test/saving-random.test.js` checks this with thousands of random lives of a playlist on both services.
- **Spotify only takes whole lists, 100 songs at a time.** What a longer rewrite still has to put back is written down before it begins. Right before it, the app compares Spotify's `snapshot_id` with the one it looked at, and looks again if it differs. Spotify does not take that number when a list is replaced, so a change in the very moment between the two requests can still be lost.
- **Changes made on the website are the person's.** If there are any, the app says which and asks: keep them, replace them, or save a new playlist. The answer counts only for what was shown. What looks different or missing is read again after some seconds first, because servers can lag.
- **Never a copy by accident.** An unconfirmed creation is looked for before anything else is made. Only an empty playlist with the app's note is taken for it; any other candidate is for the person to judge. A playlist that cannot be found is asked about and stays remembered.
- **Nothing is claimed that was not read back**, such as who can see the playlist.
- **Reading needs a permission.** Spotify asks for `playlist-read-private` to show a person's private playlists. Its screen says "Access your private playlists". Someone who connected before is asked to connect once more, only when a playlist is updated. The app reads only playlists it made, and the list of playlists when a creation was never confirmed.
- **Deleting on Spotify only takes a playlist out of the library**, so the app also asks whether it is still there.
- **YouTube changes step by step.** New videos are added before old ones are removed. A song costs 50 of 10,000 points a day, so about 198 fit in a day. The dialog says so when a save needs longer.
- **One bad video never stops a save.** It is skipped and listed at the end. If ten are refused and none succeeds, the cause is not the videos, so the save stops with the reason.
- **Never another version in silence.** Live, cover, karaoke, sped-up and similar versions are not chosen when the original was asked for. They are offered by name after saving. Such words only count in brackets, after a dash or behind the title, so *Live and Let Die* is not a live version, and *Live and Let Die (Live)* is. A remaster or radio edit counts as the original. On Spotify, a note nobody can place counts as another version.
- **30 days.** YouTube's [developer policies](https://developers.google.com/youtube/terms/developer-policies) limit how long its data may be kept. Titles, channels and lengths older than that are removed when the app starts and every six hours. The video's address and the person's own choice stay.

## YouTube without a Google project

Read in Google's documentation in December 2026. No free, official way was found that lets the app search YouTube and save playlists without any key.

What changed: Google now has a [personal mode](https://support.google.com/cloud/answer/15549945) that makes the project and its key in one step, for the maker's own account only, without the warning screen, the weekly sign-in or a review. The guided setup leads there first and falls back to the longer way. Whether it accepts the YouTube permission is not stated and was not tried with a real account. The choice is final: a personal project cannot become a public one later.

The [policies](https://developers.google.com/youtube/terms/developer-policies) also say that an API client uses exactly one project. They do not say whether everyone bringing their own key to the same app fits that. This is a question for the owner to put to Google.

The owner could instead supply one key for everyone:

| Option | Limits |
| --- | --- |
| Everyone's own key (now) | Four steps once; 100 searches a day each |
| Owner's key, testing | At most 100 people, each added by hand; sign in again every week; a warning |
| Owner's key, public but unverified | At most 100 people ever; a warning |
| Owner's key, verified | Needs an own domain, home page, privacy policy, a video and Google's review |

Every shared key also shares [100 searches a day](https://developers.google.com/youtube/v3/determine_quota_cost) between all users unless Google grants more, and the policies forbid putting it in a public repository. So each person keeps their own key.

Opening the matched videos as a temporary list uses `watch_videos`, an address Google does not document. It was already there, the dialog says it may stop working, and nothing else depends on it. The owner may prefer to remove it.
