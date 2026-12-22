# Dude for Windows

A small Windows app around your Dude server. It shows the same Dude as the browser and adds what a browser can't do:

- an icon beside the clock with today's status and running timer; check in, take a break, resume and check out from its menu
- your break starts the moment the computer sleeps
- Windows notifications, and an unread count on the taskbar
- Ctrl+Alt+N adds a task from anywhere
- closing the window keeps Dude running beside the clock
- one-click updates

Needs Windows 10 (1809) or later, 64-bit. It uses the WebView2 engine that comes with Windows 11 and up-to-date Windows 10.

## Install

Download [Dude-Setup.exe](https://github.com/avnishsanwal/dude/releases/latest/download/Dude-Setup.exe) and open it. It isn't signed
with a paid certificate yet, so Windows may warn about an unknown publisher: click **More info**, then **Run anyway**. It installs
for you only and needs no administrator password. Windows hides new icons beside the clock: click **^** and drag Dude's out.

After that, new versions install from inside the app with one click.

## How it's built

C# on .NET Framework 4.8, which is part of Windows, so there is nothing else to install. GitHub's Windows computers build it on
every change (`.github/workflows/windows.yml`), use it like a person would (`test/app.mjs`), then install, update and uninstall
it (`test/update.mjs`). On a Windows computer with the .NET SDK: `dotnet build windows/Dude.csproj -c Release`.

| File | What it does |
|---|---|
| `src/MainForm.cs` | The window, the page, Google sign-in, sleep and wake |
| `src/Tray.cs` | The icon beside the clock and its menu |
| `src/Updater.cs` | Finds, checks and starts updates |
| `src/Settings.cs` | Settings, server address, today's status |
| `src/TestHooks.cs` | Commands for the tests; left out of the real app |
| `setup.iss` | The installer (Inno Setup) |

## Release an update

After GitHub has built and tested the commit:

```bash
windows/release.sh "What's new, in a sentence."
```

It fetches that installer, signs `update-windows.json` and prints the upload command. Installed apps read the **latest** release,
so attach both files to every release. The app runs an installer only if its details are signed with the update key, the file
matches and the version is newer. The key is made on first use in `~/.config/dude/windows-update.key`: never commit it, and keep
a safe copy. Forks need their own key and address in `src/Updater.cs`.
