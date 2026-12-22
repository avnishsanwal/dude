#!/bin/sh
# Builds the Mac app and signs it for one-click updates: mac/release.sh "What's new, in a sentence"
# Then attach both files to the GitHub release. Every release needs them: installed apps look at the latest release.
set -eu
cd "$(dirname "$0")"
[ -n "${1:-}" ] || { echo 'Say what is new: mac/release.sh "…"' >&2; exit 1; }
KEY=$(swift sign-update.swift key)
grep -q "publicKey = \"$KEY\"" Sources/Updater.swift || { echo "This Mac's update key isn't the one the app trusts." >&2; exit 1; }
./build.sh
V=$(plutil -extract CFBundleShortVersionString raw build/Dude.app/Contents/Info.plist)
swift sign-update.swift build/Dude.dmg "$V" "$1" > build/update-mac.json
echo "Ready: gh release create v$V mac/build/Dude.dmg mac/build/update-mac.json"
