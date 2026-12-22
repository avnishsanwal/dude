#!/bin/sh
# Builds Dude for Mac (Apple silicon and Intel) into mac/build/. Needs only Apple's command line tools (xcode-select --install).
#   ./build.sh        the app and a zip to share
#   ./build.sh test   a build for this Mac that takes test commands, in build/test/
# To sign with an Apple Developer ID: SIGN_ID="Developer ID Application: …" ./build.sh
set -eu
cd "$(dirname "$0")"
SIGN_ID="${SIGN_ID:--}"
OUT=build; ARCHS="arm64 x86_64"; FLAGS="-O"
[ "${1:-}" = test ] && { OUT=build/test; ARCHS=$(uname -m); FLAGS="-O -D TESTHOOKS"; }
APP="$OUT/Dude.app"; TMP="$OUT/tmp"
rm -rf "$APP" "$TMP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$TMP/AppIcon.iconset"
for a in $ARCHS; do swiftc -swift-version 5 $FLAGS -target "$a-apple-macos13.0" -o "$TMP/Dude-$a" Sources/*.swift & done; wait
bins=""; for a in $ARCHS; do bins="$bins $TMP/Dude-$a"; done
lipo -create $bins -output "$APP/Contents/MacOS/Dude"
cp Info.plist "$APP/Contents/Info.plist"
V="${VERSION:-$(plutil -extract version raw ../package.json)}" # the same version as the rest of Dude
plutil -replace CFBundleShortVersionString -string "$V" "$APP/Contents/Info.plist"; plutil -replace CFBundleVersion -string "$V" "$APP/Contents/Info.plist"
[ "${1:-}" = test ] && plutil -replace CFBundleIdentifier -string in.dudehub.dude.test "$APP/Contents/Info.plist"
swift icon.swift "$TMP/AppIcon.iconset" && iconutil -c icns "$TMP/AppIcon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"
if [ "$SIGN_ID" = - ]; then codesign --force --sign - "$APP"
else codesign --force --options runtime --timestamp --entitlements entitlements.plist --sign "$SIGN_ID" "$APP"; fi
codesign --verify --strict "$APP"
rm -rf "$TMP"
[ "${1:-}" = test ] || ditto -c -k --keepParent "$APP" "$OUT/Dude-Mac.zip"
echo "Built mac/$APP"
