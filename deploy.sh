#!/usr/bin/env bash
# Kopieert de plugin uit de WSL-repo naar Stream Deck op Windows
set -euo pipefail
repo="$(cd "$(dirname "$0")" && pwd)"
plugin="eu.avocadodo.wintaskbarmirror.sdPlugin"
appdata="$(wslpath "$(cmd.exe /c 'echo %APPDATA%' 2>/dev/null | tr -d '\r')")"
target="$appdata/Elgato/StreamDeck/Plugins/$plugin"
rsync -a --delete --exclude 'logs/' --exclude '*.bak*' --exclude '*.tmp' --exclude '_repo-root/' --exclude 'plus/' "$repo/$plugin/" "$target/"
echo "Deployed to $target, restart Stream Deck (Quit + start) to load changes."
