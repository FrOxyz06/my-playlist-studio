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
| Shuffle does not feel like shuffle | [Spotify community](https://community.spotify.com/t5/Implemented-Ideas/All-Platforms-Option-to-have-a-true-shuffle/idi-p/4880594/highlight/true/page/198) | Shuffle again, with locks |
| Converters pick the wrong version silently | [Playlistgo comparison](https://www.playlistgo.io/compare/tunemymusic-vs-soundiiz/) (a competitor's page) | Uncertain matches are shown before anything is saved |
| Playlist converters put limits behind payment | [Trustpilot](https://www.trustpilot.com/review/www.tunemymusic.com) | Free |

**Assumed, not verified:** that people will request their data export and wait for it. This is the biggest hurdle in the product, and is why the sample exists.

## What the platforms allow

| Fact | Source | Consequence |
| --- | --- | --- |
| Small Spotify apps are limited to the owner and five users, and the owner needs Premium | [Access tiers](https://developer.spotify.com/documentation/web-api/concepts/access-tiers) | Everything works without Spotify. Users can bring their own Client ID |
| Recommendations, related artists and audio features are closed to new apps | [November 2024 changes](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api) | No claim of sound analysis. Similarity comes from what was played together |
| Spotify sign-ins expire six months after approval | [Refresh token change](https://developer.spotify.com/blog/2026-06-18-refresh-token-expiration) | The app already asks again after 30 days |
| YouTube allows 100 searches a day; adding a song costs 50 of 10,000 units | [Quota costs](https://developers.google.com/youtube/v3/determine_quota_cost) | Matches are remembered, progress is saved per song, links open without quota |
| YouTube details may be kept 30 days | [Developer policies](https://developers.google.com/youtube/terms/developer-policies) | Older matches are checked again by ID |

**Open question for the owner.** From 7 January 2027 [Spotify's policy](https://developer.spotify.com/policy) restricts analysing Spotify content and training models on it. Whether a person's own privacy export counts is not stated. The app reads only that file, on the owner's computer, trains no model, and shares only song and artist names when online lookups are on. Ask Spotify before growing past personal use.

## Technical decisions

**One worker owns the data.** Import, storage and recommendations run off the page, so the window never freezes. The page asks for small answers.

**Plain modules, no framework or bundler.** The old project had no build step, and that is worth keeping. What it lacked was boundaries: files replaced each other's functions at run time.

**A recommender you can read.** Each song gets a value from how it was played (finished, sought out, skipped), how long ago and how regularly, following [human memory models tested on music](https://arxiv.org/html/2108.02138v2). Songs played in the same sitting are neighbours, counted with [smoothed co-occurrence](https://aclanthology.org/Q15-1016.pdf). A sequencing step then spreads artists and puts neighbours together. New songs from several sources are merged with [rank fusion](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf). Every reason shown comes from the values used.

**No machine-learned model.** One was tried and measured. It added 1.6 points where the app was already good and nothing where it was weak, in exchange for results nobody can explain.

**ListenBrainz for new songs.** It is open, free and needs no key. It replaces a design that needed a Last.fm key *and* a Spotify sign-in. Part of it runs on their experimental server, so failures fall back to your own songs with a message.

**Old data is copied, not moved.** 2.0 reads the 1.x history once and leaves the original in place until you choose *Delete everything*.

## Removed

| Removed | Instead |
| --- | --- |
| Turntable, vinyl animation, status eyebrows | The timeline, which shows real data and can be used |
| Separate Familiar, Discover and Blend modes | One slider from all yours to all new |
| Typing genres by hand for every artist | Looked up when online lookups are on, still editable, and version 1 labels are kept |
| Needing a Last.fm key | Optional |
| Confirmation prompts for things that can be undone | Undo |

## Considered and rejected

A player or DJ mixer (Spotify's rules and scope), anything based on audio features (closed), cloud accounts and social feeds (privacy, running costs), a bulk playlist converter (not the purpose), Deezer or iTunes previews (licence conditions).
