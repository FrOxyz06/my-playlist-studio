# Security

## Reporting a problem

Please report it privately: on this repository's **Security** tab, choose **Report a vulnerability**. If that is not offered, open an issue that says only that you found a security problem, without the details.

Only the newest version gets fixes.

## Checking a download

The installer is not signed with a paid certificate, so Windows cannot name its publisher. From version 2.0, releases built by this repository carry a signed record of where they were built. With the [GitHub command line](https://cli.github.com):

```sh
gh attestation verify Playlist-Studio-Setup-2.0.0.exe --repo FrOxyz06/my-playlist-studio
```

It confirms that the file was built by this repository's release workflow. If it fails, do not run the file.

## How your data is protected

- **Listening history** stays in the app's own storage on your computer. It is not encrypted there, so anyone who can use your Windows account can read it.
- **Sign-ins and the Last.fm key** are encrypted with your Windows account and kept outside the page that draws the app. The browser version has no such vault: it keeps the Spotify sign-in until the tab closes, and the Last.fm key in a plain file.
- **The page** can reach only the app's own local service. That service refuses other websites, and in the Windows app it also refuses other programs.
- **Files you open** are limited in size and checked. A playlist from someone else cannot add to your history, and its song links are checked with Spotify first.
- **The program** refuses to start if its code was changed, and cannot be used to run other scripts.

## What this cannot protect against

- Harmful software already running under your Windows account.
- Someone taking over the GitHub account that publishes releases. The app checks that an update arrived complete, not who made it.
