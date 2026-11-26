// Win Taskbar Mirror: toont de draaiende taakbalk-apps op Stream Deck-knoppen, klik = focussen.
// Geen dependencies: Node 24 heeft een globale WebSocket.
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, "")] = process.argv[i + 1];

const LOG = path.join(__dirname, "..", "logs", "plugin.log");
fs.mkdirSync(path.dirname(LOG), { recursive: true });
// Log niet eindeloos laten groeien: boven 1 MB doorschuiven naar plugin.log.1
try { if (fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, LOG + ".1"); } catch {}
const log = (m) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch {} };

// Acties: "slot" = N-de app op de taakbalk, "cycle" = volgende/vorige app op de taakbalk.
// De plugin-UUID komt uit manifest.json, zodat de Plus-editie (andere UUID) dezelfde code gebruikt.
const PLUGIN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8")).UUID;
const ACTIONS = { [`${PLUGIN}.slot`]: "slot", [`${PLUGIN}.cycle`]: "cycle" };
const svg = (body) => "data:image/svg+xml;charset=utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="#15161c"/>${body}</svg>`);
const ARROW = {
  next: svg('<path d="M58 40 L90 72 L58 104" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>'),
  previous: svg('<path d="M86 40 L54 72 L86 104" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>'),
};
let EMPTY = "data:image/svg+xml;charset=utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="#15161c"/></svg>');

// Uitbreidingen (bv. de Plus-editie): bin/plus/index.js exporteert optioneel een functie die deze api krijgt.
// Hooks: event (elk bericht van Stream Deck, ook voor eigen acties; return true = afgehandeld),
// keyDown/keyUp (return true = standaardgedrag overslaan), helperMessage (onbekende helper-berichten),
// apps (krijgt de app-lijst, mag een aangepaste lijst teruggeven), render (na elke update van de knoppen).
const hooks = { event: [], keyDown: [], keyUp: [], helperMessage: [], apps: [], render: [] };
function runHooks(name, ...a) {
  let handled = false;
  for (const fn of hooks[name]) { try { if (fn(...a) === true) handled = true; } catch (e) { log(`ext ${name}: ${e.message}`); } }
  return handled;
}

// context -> { kind, slot, row, col, lastImg, appId }
const keys = new Map();
let apps = [];
let recent = [];   // app-id's, laatst gebruikt eerst, zonder de actieve app
let active = "";   // app-id van de actieve app

const ws = new WebSocket(`ws://127.0.0.1:${args.port}`);
const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };

ws.onopen = () => { send({ event: args.registerEvent, uuid: args.pluginUUID }); log("registered"); };
ws.onclose = () => { log("socket closed"); process.exit(0); };

// Volgorde van de knoppen: expliciete "slot" uit settings, anders op positie (rij, dan kolom).
function orderedKeys(kind) {
  return [...keys.entries()].filter(([, k]) => k.kind === kind).sort((a, b) => {
    const sa = a[1].slot ?? 1000 + a[1].row * 10 + a[1].col;
    const sb = b[1].slot ?? 1000 + b[1].row * 10 + b[1].col;
    return sa - sb;
  });
}

function render() {
  // Knop met slot N toont app N; knoppen zonder slot vullen op positie.
  const lists = { slot: apps };
  // Volgende/vorige-knoppen: vaste pijl, richting uit de instellingen.
  for (const [ctx, k] of keys) {
    if (k.kind !== "cycle") continue;
    const img = ARROW[k.direction] || ARROW.next;
    if (k.lastImg !== img) { send({ event: "setImage", context: ctx, payload: { image: img, target: 0 } }); k.lastImg = img; }
  }
  for (const kind of Object.keys(lists)) {
    const list = lists[kind];
    let auto = 0;
    orderedKeys(kind).forEach(([ctx, k]) => {
      const app = k.slot !== undefined ? list[k.slot - 1] : list[auto++];
      const img = app ? app.img : EMPTY;
      k.appId = app ? app.id : null;
      if (k.lastImg !== img) {
        send({ event: "setImage", context: ctx, payload: { image: img, target: 0 } });
        k.lastImg = img;
      }
    });
  }
  runHooks("render");
}

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (runHooks("event", m)) return;
  const kind = ACTIONS[m.action];
  if (!kind) return;
  if (m.event === "willAppear") {
    const c = m.payload.coordinates || { row: 0, column: 0 };
    const s = parseInt(m.payload.settings?.slot, 10);
    keys.set(m.context, { kind, slot: Number.isFinite(s) ? s : undefined, direction: m.payload.settings?.direction || "next",
      row: c.row, col: c.column, lastImg: null, appId: null });
    send({ event: "setTitle", context: m.context, payload: { title: "", target: 0 } });
    render();
  } else if (m.event === "willDisappear") {
    keys.delete(m.context);
  } else if (m.event === "didReceiveSettings") {
    const k = keys.get(m.context);
    if (k) {
      const s = parseInt(m.payload.settings?.slot, 10); k.slot = Number.isFinite(s) ? s : undefined;
      k.direction = m.payload.settings?.direction || "next"; k.lastImg = null; render();
    }
  } else if (m.event === "keyDown") {
    const k = keys.get(m.context);
    if (runHooks("keyDown", m, k)) return;
    if (k && k.kind === "cycle") {
      if (!apps.length) return;
      // Vanaf de actieve app één verder op de taakbalk (rondlopend); geen actieve app = eerste/laatste.
      const i = apps.findIndex((a) => a.id === active);
      const step = k.direction === "previous" ? -1 : 1;
      const j = i < 0 ? (step > 0 ? 0 : apps.length - 1) : (i + step + apps.length) % apps.length;
      helperSend(`focus ${apps[j].id}`);
    } else if (k && k.appId) helperSend(`focus ${k.appId}`);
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
          recent = m.recent || [];
          active = m.active || "";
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
      plugin: PLUGIN, send, helperSend, log, render, svg, arrow: ARROW,
      keys, getApps: () => apps, getRecent: () => recent, getActive: () => active, getEmpty: () => EMPTY,
    });
    log("extension loaded");
  } catch (e) { log("extension failed: " + e.message); }
}
startHelper();
