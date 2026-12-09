#!/bin/sh
# Renders the default social share image (src/assets/og-default.jpg) and the logo (src/assets/logo-512.png) with headless Chrome (macOS).
# Run after `node build.js` while `node serve.js` (or any server for dist/) is running:
#   sh scripts/render-og.sh [http://localhost:8080]
set -e
BASE="${1:-http://localhost:8080}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
mkdir -p "$ROOT/dist/__og"
cp "$ROOT/scripts/og/"*.html "$ROOT/dist/__og/"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=4000 --window-size=1200,630 --screenshot="$ROOT/dist/__og/og-default.png" "$BASE/__og/default.html"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=4000 --window-size=512,512 --screenshot="$ROOT/src/assets/logo-512.png" "$BASE/__og/logo.html"
# JPEG keeps the share image well under the ~300 KB some apps allow for previews.
sips -s format jpeg -s formatOptions 85 "$ROOT/dist/__og/og-default.png" --out "$ROOT/src/assets/og-default.jpg" >/dev/null
rm -rf "$ROOT/dist/__og"
sips -g pixelWidth -g pixelHeight "$ROOT/src/assets/og-default.jpg" "$ROOT/src/assets/logo-512.png"
