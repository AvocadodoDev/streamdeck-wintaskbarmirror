#!/usr/bin/env bash
# Valideert en pakt de plugin in dist/. De map wordt tijdelijk naar de UUID uit manifest.json genoemd,
# want Elgato eist dat mapnaam en UUID gelijk zijn (gratis en Plus delen dezelfde bronmap).
set -euo pipefail
repo="$(cd "$(dirname "$0")" && pwd)"
plugin="eu.avocadodo.wintaskbarmirror.sdPlugin"
uuid="$(grep -m1 -o '"UUID": *"[^"]*"' "$repo/$plugin/manifest.json" | sed 's/.*"\([^"]*\)"$/\1/')"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
rsync -a --exclude 'logs/' --exclude '*.bak*' --exclude '*.tmp' --exclude '_repo-root/' "$repo/$plugin/" "$tmp/${uuid:?}.sdPlugin/"
streamdeck validate "$tmp/$uuid.sdPlugin"
streamdeck pack "$tmp/$uuid.sdPlugin" --output "$repo/dist" --force
