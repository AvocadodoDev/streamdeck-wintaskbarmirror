# Open apps (Stream Deck plugin)

Shows the running taskbar apps on Stream Deck keys, in taskbar order, with their icon. Press a key to focus that app; the active app is highlighted.

- Platform: Windows 10/11, Stream Deck 7.1+ (Node.js 24 runtime)
- No dependencies: `bin/plugin.js` talks to Stream Deck over WebSocket, `bin/apps-helper.ps1` reads the taskbar via UI Automation.
- Remembers the last known taskbar order in `%LOCALAPPDATA%\avocadodo\taskbar-order.txt` (used when the taskbar is set to auto-hide).

## Develop

```powershell
npm install -g @elgato/cli
streamdeck link eu.avocadodo.openapps.sdPlugin
streamdeck restart eu.avocadodo.openapps
```

## Package

```powershell
streamdeck validate eu.avocadodo.openapps.sdPlugin
streamdeck pack eu.avocadodo.openapps.sdPlugin --output dist --version 1.0.0.0
```

## License

MIT, see [LICENSE](LICENSE).
