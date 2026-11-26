# Win Taskbar Mirror (Stream Deck plugin)

Mirrors your Windows taskbar on Stream Deck: every running app gets a key with its own icon, in taskbar order. Press a key to switch to that app; the active app is highlighted.

## Actions

- **Open app slot**: shows the Nth app on the taskbar (setting *Slot*, empty = by key position). Press to focus it; press again to cycle through its windows.
- **Recent app**: shows a recently used app (setting *Recent*: 1 = the app you used before the current one, like Alt+Tab). Press to switch to it.
- **Next / previous app**: switches to the next or previous taskbar app, starting from the active app.

## Requirements

- Windows 10/11, Stream Deck 7.1+ (Node.js 24 runtime)
- No dependencies: `bin/plugin.js` talks to Stream Deck over WebSocket, `bin/apps-helper.ps1` reads the taskbar via UI Automation.
- Remembers the last known taskbar order in `%LOCALAPPDATA%\avocadodo\taskbar-order.txt` (used when the taskbar is set to auto-hide).

## Develop (WSL)

The repo lives in WSL; Stream Deck loads plugins from Windows. `./deploy.sh` copies the plugin to `%APPDATA%\Elgato\StreamDeck\Plugins`. Restart Stream Deck afterwards.

## Package

```bash
streamdeck validate eu.avocadodo.wintaskbarmirror.sdPlugin
streamdeck pack eu.avocadodo.wintaskbarmirror.sdPlugin --output dist --force
```

## Extensions

The plugin loads optional extensions (used by the Plus edition). Without them it runs as the free edition.

- `bin/plus/index.js`: exports `(api) => { ... }`. `api.on(hook, fn)` with hooks `keyDown` / `keyUp` (return `true` to skip the default action), `apps` (return a changed app list) and `helperMessage` (unknown messages from the helper). Also available: `send`, `helperSend`, `log`, `render`, `keys`, `getApps`.
- `bin/plus/helper-plus.ps1`: dot-sourced by `apps-helper.ps1`. Register commands with `$script:ExtCommands['name'] = { param($arg, $map) ... }`, app-list hooks with `$script:ExtStateHooks += { param($apps, $map, $wins) @{ Apps = $apps; Map = $map } }` and icon hooks with `$script:ExtIconHooks += { param($app, $wins) @{ Bmp = $bitmap; NoCache = $false; Refresh = $false } }`.

## License

MIT, see [LICENSE](LICENSE).
