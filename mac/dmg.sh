#!/bin/sh
# Packs an app into a disk image people open and drag to Applications: mac/dmg.sh <Dude.app> <out.dmg>
# dmg-layout is the window's saved Finder layout (.DS_Store): its size, and where the two icons sit.
set -eu
D="$(cd "$(dirname "$0")" && pwd)"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ditto "$1" "$T/Dude.app"; ln -s /Applications "$T/Applications"; cp "$D/dmg-layout" "$T/.DS_Store"
hdiutil create -quiet -ov -volname Dude -fs HFS+ -format UDZO -imagekey zlib-level=9 -srcfolder "$T" "$2"
