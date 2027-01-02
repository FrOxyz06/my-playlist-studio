# Independent review of Playlist Studio 2.0

Compare this branch with da7e730. Report regressions with reproduction steps, severity and file references. Use Windows x64, Node 22 or later, temporary profiles and simulated accounts. Close other Studio instances first so port 8791 is free. Run these commands in order, stopping on failure.

```powershell
npm ci
node --test --test-concurrency=3 "test/*.test.js"
npm run test:app
node test/app/start.js --only=studio-preview
npm run dist:win
npm run test:packaged
```

The preview writes studio-dark.png, studio-light.png and studio-transfer.png one directory above the checkout. Use a fresh checkout with an empty parent directory. Inspect those images and verify both themes at 760×560, 1280×860 and 1360×840, including reduced motion and keyboard focus.

- Compare cold and warm cover loading against the base using identical simulated 12-song lists at 500 and 1200 ms per lookup. Record first and last visible image times, request counts and duplicates over multiple runs. Check rapid scrolling, navigation during a shared lookup, failed images, offline mode, and Home's lead-cover deduplication. Verify no external requests before consent.
- Change mix, discovery slider and advanced options. Check labels against actual choices, estimated duration, lock persistence across regeneration and Delete → lock another track → Undo.
- Keep two playlists, open the older one and toggle Recent. Check selection, library counts, sample isolation and the original ordering when disabled.
- Exercise Spotify preview and YouTube review, missing matches, interrupted transfers, retry and account switching. Check for duplicate writes. Do not use real accounts or publish a release.

Report exact commit, pass counts, timings, screenshots, failures and skipped live checks. If a timing test fails, preserve the original failure and rerun it in isolation.
