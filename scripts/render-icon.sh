#!/usr/bin/env bash
# Screenshots assets/*.html to PNG with headless Edge (transparent where the page background is transparent).
set -e
cd "$(dirname "$0")/.."
E="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
shot() { "$E" --headless --disable-gpu --hide-scrollbars --default-background-color=00000000 --window-size=$2,$3 --screenshot="$(pwd -W)/$4" "file:///$(pwd -W)/$1" >/dev/null 2>&1; }
for n in icon adaptive-background adaptive-foreground adaptive-monochrome splash-logo; do shot assets/$n.html 1024 1024 assets/$n.png; done
shot assets/logo.html 512 512 assets/logo.png
shot docs/icon-concepts/rim-compare.html 1920 760 docs/icon-concepts/rim-compare.png
shot docs/icon-concepts/final-icon.html 1920 1380 docs/icon-concepts/final-icon.png
