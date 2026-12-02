// Geluid (en in Plus het thema) in alle Property Inspectors. Laden ná het script van de pagina.
// - "Sound, all keys" (#soundAll): global setting "sound" (pop/chime/tick/off) voor alle knoppen tegelijk.
// - "Sound, this key" (#sound): per knop "keySound" (same = zoals alle knoppen, of pop/chime/tick/off).
//   Wordt aan elke setSettings van de pagina toegevoegd; bij wijzigen laat de pagina zelf opnieuw opslaan,
//   zodat de andere instellingen blijven staan.
// - "Theme, all keys" (#themeAll, alleen in Plus): global setting "theme"; de lijst komt van de plugin.
// Global settings worden altijd als geheel opgeslagen, dus sound en theme overschrijven elkaar niet.
(function () {
  const SETS = ["pop", "chime", "tick", "off"];
  const pageConnect = window.connectElgatoStreamDeckSocket;
  window.connectElgatoStreamDeckSocket = function (port, inUUID, registerEvent, info, actionInfo) {
    const ai = JSON.parse(actionInfo);
    const settings = (ai.payload || {}).settings || {};
    const key = document.getElementById("sound"), all = document.getElementById("soundAll"), theme = document.getElementById("themeAll");
    let globals = {};
    // Eigen keuze van deze knop; migratie van de oude setting "sound" (oude "pop" = zoals alle knoppen).
    key.value = settings.keySound !== undefined ? (SETS.includes(settings.keySound) ? settings.keySound : "same")
      : settings.sound === false || settings.sound === "off" ? "off"
      : settings.sound === "chime" || settings.sound === "tick" ? settings.sound : "same";
    all.value = "pop";
    const RealWS = window.WebSocket;
    let sock = null, rawSend = null;
    window.WebSocket = function (url, protocols) {
      sock = protocols ? new RealWS(url, protocols) : new RealWS(url);
      rawSend = sock.send.bind(sock);
      sock.send = (data) => {
        try {
          const m = JSON.parse(data);
          if (m.event === "setSettings") {
            const p = Object.assign({}, m.payload, { keySound: key.value });
            delete p.sound;   // oude setting opruimen
            m.payload = p; data = JSON.stringify(m);
          }
        } catch (e) { }
        rawSend(data);
      };
      // Na het registreren van de pagina de globale instellingen (en in Plus de themalijst) ophalen.
      sock.addEventListener("open", () => setTimeout(() => {
        rawSend(JSON.stringify({ event: "getGlobalSettings", context: inUUID }));
        if (theme) rawSend(JSON.stringify({ event: "sendToPlugin", action: ai.action, context: inUUID, payload: { cmd: "themes" } }));
      }, 0));
      sock.addEventListener("message", (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.event === "didReceiveGlobalSettings") {
            globals = Object.assign({}, (m.payload && m.payload.settings) || {});
            all.value = SETS.includes(globals.sound) ? globals.sound : "pop";
            if (theme && globals.theme && [...theme.options].some((o) => o.value === globals.theme)) theme.value = globals.theme;
          }
          if (theme && m.event === "sendToPropertyInspector" && m.payload && Array.isArray(m.payload.themes)) {
            const cur = globals.theme || m.payload.theme || theme.value;
            theme.innerHTML = "";
            for (const t of m.payload.themes) { const o = document.createElement("option"); o.value = t.id; o.textContent = t.name; theme.appendChild(o); }
            theme.value = cur;
          }
        } catch (e) { }
      });
      return sock;
    };
    try { pageConnect(port, inUUID, registerEvent, info, actionInfo); } finally { window.WebSocket = RealWS; }
    const saveGlobals = () => { if (rawSend) rawSend(JSON.stringify({ event: "setGlobalSettings", context: inUUID, payload: globals })); };
    key.addEventListener("change", () => {
      const other = document.querySelector("input, select:not(#sound):not(#soundAll):not(#themeAll)");
      if (other) other.dispatchEvent(new Event("change"));
      else if (sock) sock.send(JSON.stringify({ event: "setSettings", context: inUUID, payload: {} }));
    });
    all.addEventListener("change", () => { globals.sound = all.value; saveGlobals(); });
    if (theme) theme.addEventListener("change", () => { globals.theme = theme.value; saveGlobals(); });
  };
})();
