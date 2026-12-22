#!/bin/sh
# Fetches the installer GitHub built and tested for this commit, and signs it for one-click updates: windows/release.sh "What's new"
# Needs a Mac (for the signing script) and the gh command. Attach both files to every release: installed apps look at the latest one.
set -eu
cd "$(dirname "$0")"
[ -n "${1:-}" ] || { echo 'Say what is new: windows/release.sh "…"' >&2; exit 1; }
KEY=$(swift sign-update.swift key)
grep -q "PublicKey = \"$KEY\"" src/Updater.cs || { echo "This computer's update key isn't the one the app trusts." >&2; exit 1; }
RUN=$(gh run list --workflow windows.yml --commit "$(git rev-parse HEAD)" --status success -L 1 --json databaseId --jq '.[0].databaseId // empty')
[ -n "$RUN" ] || { echo "GitHub has no finished, passing Windows build for this commit yet." >&2; exit 1; }
rm -rf release; gh run download "$RUN" -n Dude-Setup -D release
V=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' ../package.json | head -1)
swift sign-update.swift release/Dude-Setup.exe "$V" "$1" > release/update-windows.json
echo "Ready: gh release upload v$V windows/release/Dude-Setup.exe windows/release/update-windows.json"
