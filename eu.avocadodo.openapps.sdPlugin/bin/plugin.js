// Open apps: toont de draaiende taakbalk-apps op Stream Deck-knoppen, klik = focussen.
// Geen dependencies: Node 24 heeft een globale WebSocket.
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, "")] = process.argv[i + 1];

const LOG = path.join(__dirname, "..", "logs", "openapps.log");
fs.mkdirSync(path.dirname(LOG), { recursive: true });
// Log niet eindeloos laten groeien: boven 1 MB doorschuiven naar openapps.log.1
try { if (fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, LOG + ".1"); } catch {}
const log = (m) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch {} };

const ACTION = "eu.avocadodo.openapps.slot";
let EMPTY = "data:image/svg+xml;charset=utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="#15161c"/></svg>');

// Uitbreidingen (bv. de Plus-editie): bin/plus/index.js exporteert optioneel een functie die deze api krijgt.
// Hooks: keyDown/keyUp (return true = standaardgedrag overslaan), helperMessage (onbekende helper-berichten),
// apps (krijgt de app-lijst, mag een aangepaste lijst teruggeven).
const hooks = { keyDown: [], keyUp: [], helperMessage: [], apps: [] };
function runHooks(name, ...a) {
  let handled = false;
  for (const fn of hooks[name]) { try { if (fn(...a) === true) handled = true; } catch (e) { log(`ext ${name}: ${e.message}`); } }
  return handled;
}

// context -> { slot, row, col, lastImg, appId }
const keys = new Map();
let apps = [];

const ws = new WebSocket(`ws://127.0.0.1:${args.port}`);
const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };

ws.onopen = () => { send({ event: args.registerEvent, uuid: args.pluginUUID }); log("registered"); };
ws.onclose = () => { log("socket closed"); process.exit(0); };

// Volgorde van de knoppen: expliciete "slot" uit settings, anders op positie (rij, dan kolom).
function orderedKeys() {
  return [...keys.entries()].sort((a, b) => {
    const sa = a[1].slot ?? 1000 + a[1].row * 10 + a[1].col;
    const sb = b[1].slot ?? 1000 + b[1].row * 10 + b[1].col;
    return sa - sb;
  });
}

function render() {
  // Knop met slot N toont app N; knoppen zonder slot vullen op positie.
  let auto = 0;
  orderedKeys().forEach(([ctx, k]) => {
    const app = k.slot !== undefined ? apps[k.slot - 1] : apps[auto++];
    const img = app ? app.img : EMPTY;
    k.appId = app ? app.id : null;
    if (k.lastImg !== img) {
      send({ event: "setImage", context: ctx, payload: { image: img, target: 0 } });
      k.lastImg = img;
    }
  });
}

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.action !== ACTION) return;
  if (m.event === "willAppear") {
    const c = m.payload.coordinates || { row: 0, column: 0 };
    const s = parseInt(m.payload.settings?.slot, 10);
    keys.set(m.context, { slot: Number.isFinite(s) ? s : undefined, row: c.row, col: c.column, lastImg: null, appId: null });
    send({ event: "setTitle", context: m.context, payload: { title: "", target: 0 } });
    render();
  } else if (m.event === "willDisappear") {
    keys.delete(m.context);
  } else if (m.event === "didReceiveSettings") {
    const k = keys.get(m.context);
    if (k) { const s = parseInt(m.payload.settings?.slot, 10); k.slot = Number.isFinite(s) ? s : undefined; k.lastImg = null; render(); }
  } else if (m.event === "keyDown") {
    const k = keys.get(m.context);
    if (runHooks("keyDown", m, k)) return;
    if (k && k.appId) helperSend(`focus ${k.appId}`);
  } else if (m.event === "keyUp") {
    runHooks("keyUp", m, keys.get(m.context));
  }
};

// PowerShell-helper die de taakbalk uitleest
let helper = null;
let buf = "";
function startHelper() {
  helper = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "apps-helper.ps1")],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  helper.stdout.setEncoding("utf8");
  helper.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        if (m.type === "state") {
          apps = m.apps || [];
          for (const fn of hooks.apps) { try { apps = fn(apps) ?? apps; } catch (e) { log(`ext apps: ${e.message}`); } }
          if (m.empty) EMPTY = m.empty;
          render();
        }
        else if (m.type === "error") log("helper: " + m.message);
        else runHooks("helperMessage", m);
      } catch (e) { log("bad line: " + line.slice(0, 200)); }
    }
  });
  helper.stderr.on("data", (d) => log("stderr: " + String(d).slice(0, 500)));
  helper.on("exit", (code) => { log("helper exit " + code); helper = null; setTimeout(startHelper, 3000); });
}
function helperSend(s) { if (helper) helper.stdin.write(s + "\n"); }

// Optionele uitbreiding laden; ontbreekt de map, dan draait gewoon de gratis versie.
const EXT = path.join(__dirname, "plus", "index.js");
if (fs.existsSync(EXT)) {
  try {
    require(EXT)({
      on: (name, fn) => { if (!hooks[name]) throw new Error(`unknown hook ${name}`); hooks[name].push(fn); },
      send, helperSend, log, render,
      keys, getApps: () => apps,
    });
    log("extension loaded");
  } catch (e) { log("extension failed: " + e.message); }
}
startHelper();
