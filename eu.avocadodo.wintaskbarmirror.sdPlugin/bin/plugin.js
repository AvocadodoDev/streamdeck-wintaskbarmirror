// Win Taskbar Mirror: toont de draaiende taakbalk-apps op Stream Deck-knoppen, klik = focussen.
// Geen dependencies: Node 24 heeft een globale WebSocket.
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, "")] = process.argv[i + 1];

// Logs buiten de pluginmap: met DRM zijn de pluginbestanden onveranderlijk en mag de plugin daar niets schrijven.
// %LOCALAPPDATA%\avocadodo\<UUID>\logs\plugin.log
const LOG = path.join(process.env.LOCALAPPDATA || require("os").tmpdir(), "avocadodo",
  path.basename(path.resolve(__dirname, "..")).replace(/\.sdPlugin$/i, ""), "logs", "plugin.log");
try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); } catch {}
// Log niet eindeloos laten groeien: boven 1 MB doorschuiven naar plugin.log.1
try { if (fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, LOG + ".1"); } catch {}
const log = (m) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch {} };

// Acties: "slot" = N-de app op de taakbalk, "cycle" = volgende/vorige app op de taakbalk.
// De plugin-UUID komt uit de mapnaam (<UUID>.sdPlugin), zodat de Plus-editie (andere UUID) dezelfde code gebruikt.
// Niet uit manifest.json: met DRM is het manifest beschermd en mag de plugin het niet lezen.
const PLUGIN = path.basename(path.resolve(__dirname, "..")).replace(/\.sdPlugin$/i, "");
const ACTIONS = { [`${PLUGIN}.slot`]: "slot", [`${PLUGIN}.cycle`]: "cycle" };
// ---------- Thema's ----------
// Basis = Avocado: rustige, donkere neutrale tegels; groen en bruin alleen in de accenten (actieve streep,
// desktopcijfer, aandacht). De gratis editie heeft alleen dit thema. De Plus-editie levert extra thema's mee in
// themes\*.json (alleen lezen, past bij DRM); die worden over Avocado heen gelegd, dus een thema noemt alleen
// wat anders is. Gekozen via global setting "theme".
const BASE_THEME = {
  id: "avocado", name: "Avocado", background: "#141612", tile: ["#2a2d26", "#1f221c"], tileBorder: "#3a4033",
  inactiveBar: "#8a9478", empty: "#3a4033", activeFrame: "#b7d46a", activeBar: "#b7d46a", attention: "#c0814a", pinned: "#dceba0",
  dimOpacity: 0.45, arrow: "#dceba0", desktopTile: "#262a22", desktopActive: "#b7d46a", desktopNumber: "#eef2e4",
  desktopNumberActive: "#b7d46a", desktopLabel: "#9aa58a", desktopGone: "#4c5244", flashOk: "#b7d46a", flashClose: "#a9693f",
};
// Oude of andere thema-namen die nog in opgeslagen instellingen kunnen staan.
const THEME_ALIAS = { greenbrown: "avocado", "green-brown": "avocado", cyanpurple: "purplecyan", cyanmagenta: "purplecyan" };
const THEMES = {};
try {
  const dir = path.join(__dirname, "..", "themes");
  // De gratis editie heeft geen themes-map: dan alleen Avocado, zonder foutmelding in de log.
  for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.endsWith(".json")).sort()) {
    try { const t = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); const id = t.id || f.replace(/\.json$/, ""); THEMES[id] = { ...BASE_THEME, ...t, id }; }
    catch (e) { log(`theme ${f}: ${e.message}`); }
  }
} catch (e) { log(`themes: ${e.message}`); }
THEMES.avocado = { ...BASE_THEME, ...(THEMES.avocado || {}), id: "avocado" };
const THEME_ORDER = ["avocado", "classic", "jukebox", "calmblack", "purplecyan", "christmas", "yellowblack"];
const themeList = () => Object.values(THEMES).sort((a, b) => ((THEME_ORDER.indexOf(a.id) + 1) || 99) - ((THEME_ORDER.indexOf(b.id) + 1) || 99))
  .map((t) => ({ id: t.id, name: t.name || t.id }));
let THEME = THEMES.avocado;

const svg = (body) => "data:image/svg+xml;charset=utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="${THEME.background}"/>${body}</svg>`);
const arrowPath = (d) => `<path d="${d}" fill="none" stroke="${THEME.arrow}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`;
const ARROW = {};
let EMPTY = "";
function themeImages() {
  ARROW.next = svg(arrowPath("M58 40 L90 72 L58 104"));
  ARROW.previous = svg(arrowPath("M86 40 L54 72 L86 104"));
  EMPTY = svg("");
}
themeImages();

// ---------- Animaties op de knoppen (in plaats van het vinkje van Stream Deck) ----------
// Kleur: ok (groen) = gelukt/gewisseld, focus (geel) = app naar voren, close (rood) = sluiten.
// - flash: knop licht kort op.
// - closeDrop: knop licht rood op en valt naar beneden; daarna blijft hij leeg tot de nieuwe inhoud er is,
//   die van boven naar binnen valt.
// - Vlak na het sluiten schuiven andere app-knoppen ook met een val-animatie naar hun nieuwe inhoud.
const FLASH = { ok: "#66bb6a", focus: "#ffd54a", close: "#ef5350" };   // wordt per thema bijgewerkt (applyTheme)
const FRAME_MS = 40;
let BG = '<rect width="144" height="144" fill="#15161c"/>';
const latest = new Map();    // context -> laatst bedoelde beeld (wat de knop na een animatie moet tonen)
const anims = new Map();     // context -> token van de lopende animatie
const awaiting = new Map();  // context -> { base, timer } leeg na sluiten, wacht op nieuwe inhoud
let dropUntil = 0;           // tot wanneer veranderende app-knoppen "vallen"

const svgUrl = (body) => "data:image/svg+xml;charset=utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144">${body}</svg>`);
function layer(img, y = 0) {
  if (!img) return "";
  if (img.startsWith("data:image/svg+xml")) {
    const t = decodeURIComponent(img.slice(img.indexOf(",") + 1));
    const inner = t.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
    return `<g transform="translate(0,${y.toFixed(1)})">${inner}</g>`;
  }
  return `<image x="0" y="${y.toFixed(1)}" width="144" height="144" xlink:href="${img}"/>`;
}
const glow = (color, a) => `<rect x="5" y="5" width="134" height="134" rx="22" fill="${color}" fill-opacity="${(0.28 * a).toFixed(2)}" stroke="${color}" stroke-opacity="${a.toFixed(2)}" stroke-width="7"/>`;
// Geluidjes (bestanden in sounds/): open = app naar voren, switch = andere desktop, close = sluiten.
// Geluidsset: pop (open/switch/close.wav), chime en tick (chime_open.wav enz., zelf gesynthetiseerd) of off.
// - Voor alle knoppen tegelijk: global setting "sound" (standaard pop).
// - Per knop: setting "keySound" (same = zoals alle knoppen, of pop/chime/tick/off).
//   Migratie van de oude per-knop-setting "sound": false/off/chime/tick blijven per knop, oude "pop" wordt "same".
const SOUND = { focus: "open", ok: "switch", close: "close" };
const SOUND_SETS = ["pop", "chime", "tick", "off"];
const lastSound = {};
let globalSound = "pop";
const keySound = new Map();   // context -> eigen keuze (ontbreekt = zoals alle knoppen). Ook voor acties van een uitbreiding.
function keyChoice(s) {
  if (s.keySound !== undefined) return SOUND_SETS.includes(s.keySound) ? s.keySound : null;
  if (s.sound === false || s.sound === "off") return "off";
  if (s.sound === "chime" || s.sound === "tick") return s.sound;
  return null;
}
function trackSound(m) {
  if (m.event === "didReceiveGlobalSettings") {
    const v = m.payload && m.payload.settings && m.payload.settings.sound;
    globalSound = SOUND_SETS.includes(v) ? v : "pop";
    return;
  }
  if (m.event === "willDisappear") { keySound.delete(m.context); return; }
  const s = m.payload && m.payload.settings;
  if (s && (m.event === "willAppear" || m.event === "didReceiveSettings" || m.event === "keyDown")) {
    const v = keyChoice(s);
    if (v) keySound.set(m.context, v); else keySound.delete(m.context);
  }
}
function sound(name, ctx) {
  const set = (ctx && keySound.get(ctx)) || globalSound;
  if (set === "off") return;
  const file = set === "pop" ? name : `${set}_${name}`;
  const now = Date.now();
  if (now - (lastSound[file] || 0) < 300) return;   // bv. alles sluiten: één geluid, niet tien
  lastSound[file] = now;
  helperSend(`sound ${file}`);
}
const sendImg = (ctx, img) => send({ event: "setImage", context: ctx, payload: { image: img, target: 0 } });

function animate(ctx, frames, then) {
  const token = {};
  anims.set(ctx, token);
  let i = 0;
  const step = () => {
    if (anims.get(ctx) !== token) return;
    if (i < frames.length) { sendImg(ctx, frames[i++]); setTimeout(step, FRAME_MS); return; }
    anims.delete(ctx);
    if (then) then(); else if (latest.has(ctx)) sendImg(ctx, latest.get(ctx));
  };
  step();
}
const ease = (t) => t * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);

function flash(ctx, kind, getImg) {
  const base = (getImg && getImg()) || latest.get(ctx);
  if (!base) return;
  if (SOUND[kind]) sound(SOUND[kind], ctx);
  const f = svgUrl(BG + layer(base) + glow(FLASH[kind] || kind, 1));
  animate(ctx, [f, f, f, f, f]);   // ca. 0,2 s
}

// Nieuwe inhoud valt van boven naar binnen; de oude (als die er is) valt eruit.
function dropIn(ctx, img, old) {
  const frames = [];
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    frames.push(svgUrl(BG + (old ? layer(old, ease(t) * 150) : "") + layer(img, -144 * (1 - easeOut(t)))));
  }
  latest.set(ctx, img);
  animate(ctx, frames);
}

function closeDrop(ctx, getImg) {
  const base = (getImg && getImg()) || latest.get(ctx);
  dropUntil = Date.now() + 3500;
  sound("close", ctx);
  if (!base) return;
  const red = FLASH.close, frames = [];
  for (let i = 0; i < 4; i++) frames.push(svgUrl(BG + layer(base) + glow(red, 1)));          // 0,16 s rood
  for (let i = 1; i <= 12; i++) {                                                            // 0,48 s vallen
    const t = i / 12;
    frames.push(svgUrl(BG + `<g opacity="${(1 - t * 0.6).toFixed(2)}">` + layer(base, ease(t) * 160) + glow(red, 1 - t) + "</g>"));
  }
  animate(ctx, frames, () => {
    sendImg(ctx, EMPTY);
    const a = { base: latest.get(ctx) ?? base, timer: null };
    a.timer = setTimeout(() => { if (awaiting.get(ctx) === a) { awaiting.delete(ctx); const img = latest.get(ctx); if (img) dropIn(ctx, img); } }, 2500);
    awaiting.set(ctx, a);
  });
}

// Alle beeld-updates van de knoppen lopen hierlangs, zodat ze niet door een animatie heen schieten.
// drop = true voor app-knoppen: vlak na een sluit-actie valt de nieuwe inhoud er van boven in.
function showImg(ctx, img, prev, drop) {
  latest.set(ctx, img);
  const a = awaiting.get(ctx);
  if (a) {
    if (img !== a.base) { clearTimeout(a.timer); awaiting.delete(ctx); dropIn(ctx, img); }
    return;
  }
  if (anims.has(ctx)) return;   // na de animatie toont de knop vanzelf het laatste beeld
  if (drop && prev && prev !== img && Date.now() < dropUntil) { dropIn(ctx, img, prev); return; }
  sendImg(ctx, img);
}
const keyImg = (ctx) => () => keys.get(ctx)?.lastImg;

// Uitbreidingen (bv. de Plus-editie): bin/plus/index.js exporteert optioneel een functie die deze api krijgt.
// Hooks: event (elk bericht van Stream Deck, ook voor eigen acties; return true = afgehandeld),
// keyDown/keyUp (return true = standaardgedrag overslaan), helperMessage (onbekende helper-berichten),
// apps (krijgt de app-lijst, mag een aangepaste lijst teruggeven), render (na elke update van de knoppen).
const hooks = { event: [], keyDown: [], keyUp: [], helperMessage: [], apps: [], render: [], theme: [] };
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

ws.onopen = () => {
  send({ event: args.registerEvent, uuid: args.pluginUUID }); log("registered");
  send({ event: "getGlobalSettings", context: args.pluginUUID });   // geluid voor alle knoppen
};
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
        showImg(ctx, img, k.lastImg, true);
        k.lastImg = img;
      }
    });
  }
  runHooks("render");
}

// Thema toepassen: eigen beelden (pijlen, leeg, animaties), de helper (app-knoppen) en uitbreidingen hertekenen.
function applyTheme(id, force) {
  const t = THEMES[id] || THEMES[THEME_ALIAS[String(id).toLowerCase()]] || THEMES.avocado;
  if (t === THEME && !force) return;
  THEME = t;
  themeImages();
  BG = `<rect width="144" height="144" fill="${THEME.background}"/>`;
  FLASH.focus = THEME.activeFrame; FLASH.ok = THEME.flashOk || "#66bb6a"; FLASH.close = THEME.flashClose || "#ef5350";
  helperSend(`theme ${JSON.stringify(THEME)}`);
  for (const k of keys.values()) k.lastImg = null;
  render();
  runHooks("theme", THEME);
  log(`theme ${THEME.id}`);
}

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  trackSound(m);
  if (m.event === "didReceiveGlobalSettings") { applyTheme((m.payload && m.payload.settings && m.payload.settings.theme) || "avocado"); return; }
  // Instellingenpagina vraagt de thema's op (alleen zinvol in Plus, free heeft er één).
  if (m.event === "sendToPlugin" && m.payload && m.payload.cmd === "themes") {
    send({ event: "sendToPropertyInspector", action: m.action, context: m.context, payload: { themes: themeList(), theme: THEME.id } });
    return;
  }
  if (m.event === "willDisappear") {   // animaties en wachtstand van deze knop opruimen
    anims.delete(m.context); latest.delete(m.context);
    const a = awaiting.get(m.context); if (a) { clearTimeout(a.timer); awaiting.delete(m.context); }
  }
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
      flash(m.context, "focus", keyImg(m.context));
    } else if (k && k.appId) { helperSend(`focus ${k.appId}`); flash(m.context, "focus", keyImg(m.context)); }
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
  helper.stdin.write(`theme ${JSON.stringify(THEME)}\n`);   // eerst het thema, ook na een herstart van de helper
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
      plugin: PLUGIN, send, helperSend, log, render, svg, arrow: ARROW, flash, keyImg, closeDrop, showImg,
      keys, getApps: () => apps, getRecent: () => recent, getActive: () => active, getEmpty: () => EMPTY,
      getTheme: () => THEME, themeList,
    });
    log("extension loaded");
  } catch (e) { log("extension failed: " + e.message); }
}
startHelper();
