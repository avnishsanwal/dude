# Dude on macOS

A small native app (Swift, no dependencies) that shows your Dude server in its own window and adds what a browser can't do:
menu bar controls, Mac notifications, a Dock count and breaks that start the moment the Mac sleeps. Needs macOS 13 or later.

## Install

1. Download [Dude.dmg](https://github.com/avnishsanwal/dude/releases/latest/download/Dude.dmg), open it and drag Dude onto Applications.
2. Open it. The app isn't signed with an Apple Developer ID yet, so the first time macOS blocks it: open System Settings →
   Privacy & Security and click **Open Anyway**.

After that, new versions install from inside the app with one click.

## Build

```bash
xcode-select --install   # once
mac/build.sh             # mac/build/Dude.app and Dude.dmg, for Apple silicon and Intel
```

Without an Apple Developer ID the app is signed for testing only, so macOS asks people to allow it in System Settings →
Privacy & Security. To sign it: `SIGN_ID="Developer ID Application: …" mac/build.sh`, then notarize the zip with `notarytool`.

The app opens `https://project.dudehub.in`. For your own server, use **Dude → Server Address…**. The server must be a version
that includes `/api/away` and `/api/app-signin`; on older ones only the window works.

## Release an update

```bash
mac/release.sh "What's new, in a sentence."   # builds, then signs mac/build/update-mac.json
gh release create v1.2.3 mac/build/Dude.dmg mac/build/update-mac.json
```

The version comes from `package.json`. Installed apps read `update-mac.json` from the **latest** release, so attach both files to
every release, even when only the server changed. The same goes for the two Windows files (see [windows/](../windows/README.md)). The app installs a file only if `update-mac.json` is signed with the update key,
the file matches it and the version is newer. The key is made on first use in `~/.config/dude/mac-update.key`: never commit it,
and keep a safe copy, because installed apps accept updates from that key alone. Forks need their own key and address in
`Sources/Updater.swift`.

## How it fits together

- The page finds `webkit.messageHandlers.dude` and sends today's state and new notifications. The app calls back through
  `window.DudeApp` (end of `app/index.html`). No attendance or task rules are repeated in Swift.
- Google sign-in opens in the browser and returns a one-time code on `dude-mac://`, usable only by the app that asked.
- `mac/build.sh test` makes a build that takes commands on standard input, for scripted checks.
