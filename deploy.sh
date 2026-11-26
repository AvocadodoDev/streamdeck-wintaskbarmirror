#!/usr/bin/env bash
# Kopieert de plugin uit de WSL-repo naar Stream Deck op Windows.
# De doelmap heet naar de UUID in manifest.json, dus dit werkt voor de gratis en de Plus-editie.
set -euo pipefail
repo="$(cd "$(dirname "$0")" && pwd)"
plugin="eu.avocadodo.wintaskbarmirror.sdPlugin"
uuid="$(grep -m1 -o '"UUID": *"[^"]*"' "$repo/$plugin/manifest.json" | sed 's/.*"\([^"]*\)"$/\1/')"
appdata="$(wslpath "$(cmd.exe /c 'echo %APPDATA%' 2>/dev/null | tr -d '\r')")"
target="${appdata:?}/Elgato/StreamDeck/Plugins/${uuid:?}.sdPlugin"
mkdir -p "$target"
rsync -a --delete --exclude 'logs/' --exclude '*.bak*' --exclude '*.tmp' --exclude '_repo-root/' "$repo/$plugin/" "$target/"
echo "Deployed to $target, restart Stream Deck (Quit + start) to load changes."
