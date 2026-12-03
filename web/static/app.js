"use strict";
/* Fahrni Kalkulation – Oberfläche. Ohne Frameworks, alles lokal, keine externen Anfragen. */

const GROUPS = [
  { k: "Stangenmaterial / Profile", konto: "30100 Schwermetallprofile", c: "#5b7f95" },
  { k: "Leichtmetallbleche", konto: "30050 Leichtmetallbleche", c: "#8aa4b3" },
  { k: "Stahl-/CNS-Bleche", konto: "30000+30010 Stahl-/CNS-Bleche", c: "#6e7a82" },
  { k: "Systemprofile Fenster/Türen", konto: "30400 Systemprofile Fenster/Türen", c: "#0d5f7a" },
  { k: "Pfosten-Riegel", konto: "30420 Pfosten-Riegel Alu/Stahl", c: "#3c8fa8" },
  { k: "Befestigungsmaterial", konto: "32002 Befestigungsmaterial", c: "#9b8a6e" },
  { k: "Beschläge / Hilfsmaterial", konto: "32004+32090 Beschläge/Hilfsmaterial", c: "#b59a5b" },
  { k: "Elementfassade", konto: "30710 Alufluziprofile Elementfassade", c: "#4f6d5c" },
  { k: "Oberfläche", konto: "33200+33220 Oberfläche", c: "#a57a9a" },
  { k: "Verzinken", konto: "33210 Verzinken", c: "#8d8d8d" },
  { k: "Fremdbauteile", konto: "30620 Fremdbauteile", c: "#7c6aa8" },
  { k: "Glas", konto: "30200 Glas", c: "#4aa3c2" },
  { k: "Folien/Fugen/Iso", konto: "32042+32044 Fugen/Folien/Isolationen", c: "#c27a4a" },
  { k: "Sonnenschutz", konto: "30600 Sonnenschutz", c: "#d0a43c" },
  { k: "Autom. Türen", konto: "30610 Autom. Türen/Tore", c: "#5a5fa8" },
  { k: "Fremdmontage", konto: "33030 Fremdleistung Montage", c: "#a85a5a" },
  { k: "Diverses", konto: "Diverse Leistungen", c: "#7b8a6a" }];
const GC = Object.fromEntries(GROUPS.map(g => [g.k, g.c]));
const LABOR = [{ k: "blech", n: "Presswerk / Blech" }, { k: "fab", n: "Fabrikation Metallbau" }, { k: "mon", n: "Montage" }, { k: "glas", n: "Glaseinsatz" }];
const STATUS = { grobofferte: "Grobofferte", kalkulation: "Kalkulation", offeriert: "Offeriert", auftrag: "Auftrag", abgerechnet: "Abgerechnet", verloren: "Verloren" };
const STEPS = ["grobofferte", "kalkulation", "offeriert", "auftrag", "abgerechnet"];
const HEAD = [["besteller", "Besteller"], ["bauherr", "Bauherr"], ["eingabe", "Eingabeadresse"], ["bauleitung", "Bauführer / Bauleitung"],
  ["architekt", "Architekt"], ["planer", "Planer"], ["bkp", "BKP-Nr."], ["bkp_text", "BKP-Beschrieb"], ["kalkulator", "Kalkulation (Sachbearbeiter)"],
  ["verkauf", "Verkauf"], ["eingabedatum", "Eingabedatum"], ["montagebeginn", "Montagebeginn"]];

const $ = s => document.querySelector(s);
const root = $("#root");
const chf = (v, d = 0) => new Intl.NumberFormat("de-CH", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v || 0);
const n3 = v => new Intl.NumberFormat("de-CH", { maximumFractionDigits: 3 }).format(v || 0);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = ts => ts ? new Date(ts).toLocaleString("de-CH", { dateStyle: "short", timeStyle: "short" }) : "";
const shortGrp = g => { if (!g) return "Ohne Gruppe"; if (g.startsWith("Zuschläge")) return "Zuschläge"; if (g.startsWith("Diverses")) return "Diverses"; if (g.startsWith("Optionen")) return "Optionen"; if (g.includes("Schleusen")) return "Türen Schleusen DG"; if (g.startsWith("Türelemente")) return "Türelemente"; return g.split(/ aus | in |,/)[0]; };
function ortParts(o) { const s = o || ""; const h = (s.match(/(Haus [A-Z]|Sockel [A-Z]+)/) || [])[1] || (s.includes("Dachgeschoss") ? "Dachgeschoss" : "Übrige"); const f = (s.match(/Fassade (\w+)/) || [])[1] || "–"; return { haus: h, fas: f }; }

let ME = null, PROJ = null, POS = [], filt = { q: "", grp: "Alle", haus: "Alle", fas: "Alle", mode: "kacheln", man: false };
const canEdit = () => ME && (ME.role === "admin" || ME.role === "gl" || ME.role === "kalkulation");
const ROLES = { admin: "Administrator", gl: "Geschäftsleitung", kalkulation: "Kalkulation", verkauf: "Verkauf (lesen)", produktion: "Produktion (Stücklisten)", konstruktion: "Konstruktion (Stücklisten, TA lesen)" };
const SICHT = { eigene: "nur eigene", abteilung: "+ Abteilung", standort: "+ Standort", alle: "alle" };
let PEOPLE = null;
async function people() { if (!PEOPLE) PEOPLE = await api("GET", "/api/personen"); return PEOPLE; }
const personName = id => ((PEOPLE || []).find(x => x.id === id) || {}).name || "";
const canAssign = p => ME.role === "admin" || ME.role === "gl" || (canEdit() && (p.pl === ME.id || p.stv === ME.id));
// Dateinamen ohne Umlaute: manche Browser ignorieren sonst den Namen und speichern «download»
const fileSafe = n => String(n).replace(/[äöüÄÖÜ]/g, c => ({ ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue" }[c])).replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/[\\/:*?"<>|]/g, "-");
const uniq = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, "de"));

/* ---------- API ---------- */
async function api(method, url, body, isForm) {
  const opt = { method, headers: { "X-Requested-With": "fahrni" }, credentials: "same-origin" };
  if (body !== undefined) { if (isForm) opt.body = body; else { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); } }
  let r;
  try { r = await fetch(url, opt); }
  catch (e) { throw new Error("Keine Verbindung zum Kalkulationsprogramm. Läuft kalkulation.exe noch? Das Programmfenster muss offen bleiben, solange jemand arbeitet. Danach die Seite neu laden."); }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== "/api/login") { ME = null; showLogin(url === "/api/me" ? "" : data.error); throw new Error(data.error || "Bitte anmelden"); }
  if (!r.ok) { const e = new Error(data.error || "Fehler " + r.status); e.status = r.status; throw e; }
  return data;
}
let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, 3800); }
const fail = e => toast(e.message);

/* ---------- Anmeldung ---------- */
// Offizielles Logo (Blaue Kachel + FAHRNI façade systems), darunter die Unterzeile.
function logo(sub) { return `<div class="brand"><img src="logo.png" alt="FAHRNI façade systems" width="220" height="86"><small>${esc(sub)}</small></div>`; }
function showLogin(msg) {
  root.innerHTML = `<div class="login"><form class="card" id="lf">${logo("Kalkulation")}
   <div class="field"><label for="lu">Benutzername</label><input id="lu" autocomplete="username" required></div>
   <div class="field"><label for="lp">Passwort</label><input id="lp" type="password" autocomplete="current-password" required></div>
   <div class="err" id="le">${esc(msg || "")}</div><button class="btn primary">Anmelden</button>
   <p class="hint">Zugang nur für Mitarbeitende der Fahrni AG. Passwort vergessen? Wende dich an die Administration.</p></form></div>`;
  $("#lu").focus();
  $("#lf").onsubmit = async e => { e.preventDefault();
    try { ME = await api("POST", "/api/login", { username: $("#lu").value, password: $("#lp").value }); start(); }
    catch (err) { $("#le").textContent = err.message; } };
}
function showChangePw(forced) {
  root.innerHTML = `<div class="login"><form class="card" id="pf">${logo(forced ? "Bitte setze zuerst ein eigenes Passwort" : "Passwort ändern")}
   <div class="field"><label for="po">Bisheriges Passwort</label><input id="po" type="password" autocomplete="current-password" required></div>
   <div class="field"><label for="pn">Neues Passwort (mind. 10 Zeichen)</label><input id="pn" type="password" autocomplete="new-password" minlength="10" required></div>
   <div class="field"><label for="pn2">Neues Passwort wiederholen</label><input id="pn2" type="password" autocomplete="new-password" required></div>
   <div class="err" id="pe"></div><div class="row"><button class="btn primary">Passwort speichern</button>${forced ? "" : `<a class="btn" href="#/projekte">Abbrechen</a>`}</div></form></div>`;
  $("#pf").onsubmit = async e => { e.preventDefault();
    if ($("#pn").value !== $("#pn2").value) { $("#pe").textContent = "Die beiden neuen Passwörter sind nicht gleich."; return; }
    try { await api("POST", "/api/me/passwort", { old: $("#po").value, new: $("#pn").value }); ME.must_change = false; toast("Passwort geändert."); location.hash = "#/projekte"; start(); }
    catch (err) { $("#pe").textContent = err.message; } };
}

/* ---------- Gerüst ---------- */
function shell(active) {
  const p = PROJ;
  if (ME.role === "produktion" || ME.role === "konstruktion") return shellProd(active);
  const pl = p ? [["cockpit", "◔", "Projekt-Dashboard"], ["positionen", "01", "Positionen"], ["erfassung", "02", "Positionserfassung"], ["abschluss", "03", "Abschluss & Budget"], ["offerte", "04", "Offerte"], ["ta", "▦", "TA-Struktur"], ["sl", "▤", "Stücklisten"], ["sitzungen", "05", "Sitzungen"], ["ansaetze", "06", "Ansätze"], ["kopfdaten", "07", "Kopfdaten"], ["protokoll", "08", "Protokoll"]] : [];
  root.innerHTML = `<div class="app"><nav class="side" aria-label="Navigation">${logo("Kalkulation")}
   <div class="navlist"><a href="#/projekte" aria-current="${active === "projekte" ? "page" : "false"}"><span class="step">00</span>Projekte</a><a href="#/dashboard" aria-current="${active === "dashboard" ? "page" : "false"}"><span class="step">◔</span>Dashboard</a><a href="#/sitzungen" aria-current="${active === "sitzungen" && !p ? "page" : "false"}"><span class="step">☰</span>Sitzungen</a><a href="#/vorlage" aria-current="${active === "vorlage" ? "page" : "false"}"><span class="step">⧉</span>Projektvorlage</a>
   ${pl.length ? `<div class="sep"></div>` + pl.map(([k, s, n]) => `<a href="#/p/${p.id}/${k}" aria-current="${active === k ? "page" : "false"}"><span class="step">${s}</span>${n}</a>`).join("") : ""}
   ${ME.role === "admin" ? `<div class="sep"></div><a href="#/benutzer" aria-current="${active === "benutzer" ? "page" : "false"}"><span class="step">⚙</span>Benutzer</a>` : ""}</div>
   <div class="foot">${esc(ME.name)} · ${esc(ROLES[ME.role] || ME.role)}<br>
   <a href="#/passwort">Passwort ändern</a> · <a href="#" id="logout">Abmelden</a></div></nav>
   <main><div class="wrap" id="view"></div></main></div>`;
  $("#logout").onclick = async e => { e.preventDefault(); await api("POST", "/api/logout").catch(() => { }); ME = null; PEOPLE = null; showLogin(); };
  return $("#view");
}
function shellProd(active) {
  const p = PROJ;
  const k = ME.role === "konstruktion";
  root.innerHTML = `<div class="app"><nav class="side" aria-label="Navigation">${logo(k ? "Konstruktion" : "Produktion")}
   <div class="navlist"><a href="#/projekte" aria-current="${active === "projekte" ? "page" : "false"}"><span class="step">00</span>Projekte</a>
   ${p ? `<div class="sep"></div>${k ? `<a href="#/p/${p.id}/ta" aria-current="${active === "ta" ? "page" : "false"}"><span class="step">▦</span>TA-Struktur</a>` : ""}<a href="#/p/${p.id}/sl" aria-current="${active === "sl" ? "page" : "false"}"><span class="step">▤</span>Stücklisten</a>` : ""}</div>
   <div class="foot">${esc(ME.name)} · ${esc(ROLES[ME.role])}${ME.abteilung ? " · " + esc(ME.abteilung) : ""}<br><a href="#/passwort">Passwort ändern</a> · <a href="#" id="logout">Abmelden</a></div></nav>
   <main><div class="wrap" id="view"></div></main></div>`;
  $("#logout").onclick = async e => { e.preventDefault(); await api("POST", "/api/logout").catch(() => { }); ME = null; PEOPLE = null; showLogin(); };
  return $("#view");
}
function projHeader(right) {
  const p = PROJ, h = p.head || {};
  const idx = STEPS.indexOf(p.status);
  return `<div class="spread"><div><div class="crumbs"><a href="#/projekte">Projekte</a> / ${esc(p.kalk_nr || "ohne Nr.")}</div>
   <h1>${esc(p.name)}</h1><div class="muted">${esc([p.ort, h.bauherr && "Bauherr " + h.bauherr, h.bkp && "BKP " + h.bkp + " " + (h.bkp_text || "")].filter(Boolean).join(" · "))}</div>
   <div class="stepper" aria-label="Projektstand">${STEPS.map((s, i) => `<span class="${i < idx ? "done" : i === idx ? "now" : ""}">${STATUS[s]}</span>`).join("")}${p.status === "verloren" ? `<span class="now">Verloren</span>` : ""}</div></div>${right || ""}</div>`;
}
const S = () => PROJ.settings;
function calcP(p) { return Calc.calc(p, S()); }
function totals() {
  let br = 0, m2 = 0, stk = 0, man = 0, hrs = { blech: 0, fab: 0, mon: 0, glas: 0 };
  POS.forEach(p => { const c = calcP(p), q = +p.stk || 0; br += c.gp; man += c.manuell; m2 += c.m2; stk += q; for (const k in hrs) hrs[k] += (c.hrs[k] || 0) * q; });
  return { br, m2, stk, man, hrs };
}
function typen(list) { const m = new Map(); list.forEach(p => { const k = p.typ || "ohne Typ"; if (!m.has(k)) m.set(k, { typ: k, title: p.typtitle, grp: shortGrp(p.grp), items: [] }); m.get(k).items.push(p); }); return [...m.values()]; }
function elevation(text, typtitle) {
  const t = ((typtitle || "") + " " + (text || "")).toLowerCase(); let n = +(t.match(/(\d)-feldrig/) || [])[1] || (t.includes("tür") ? 2 : 1);
  const door = t.includes("tür"), slide = t.includes("schiebe"), w = 50, h = 50, fw = w / n;
  let s = `<svg width="${w}" height="${h}" viewBox="-2 -2 ${w + 4} ${h + 4}" aria-hidden="true"><rect x="0" y="0" width="${w}" height="${h}" fill="none" stroke="var(--muted)" stroke-width="2"/>`;
  for (let i = 1; i < n; i++) s += `<line x1="${i * fw}" y1="0" x2="${i * fw}" y2="${h}" stroke="var(--muted)" stroke-width="1.5"/>`;
  if (door) s += `<path d="M3 ${h} L${fw - 3} ${h / 2} L3 3" fill="none" stroke="var(--accent)" stroke-width="1.2"/>`;
  else if (slide) s += `<path d="M${fw * .25} ${h / 2} h${fw * .5} m-5 -4 l5 4 l-5 4" fill="none" stroke="var(--accent)" stroke-width="1.4"/>`;
  else if (/lüftung|rwa|dreh/.test(t)) s += `<path d="M${w - fw + 3} 3 L${w - 3} ${h / 2} L${w - fw + 3} ${h - 3}" fill="none" stroke="var(--accent)" stroke-width="1.2"/>`;
  return s + "</svg>";
}

/* ---------- Projekte ---------- */
async function vProjekte() {
  PROJ = null; const V = shell("projekte");
  V.innerHTML = `<p class="muted">Lade Projekte …</p>`;
  const archiv = sessionStorage.getItem("archiv") === "1";
  const [list] = await Promise.all([api("GET", "/api/projekte" + (archiv ? "?archiv=1" : "")), people()]);
  let q = "", st = "Alle", fs = sessionStorage.getItem("fs") || "", fa = sessionStorage.getItem("fa") || "", mine = sessionStorage.getItem("mine") === "1";
  const sts = uniq(list.map(p => p.standort)), abs = uniq(list.map(p => p.abteilung));
  if (!sts.includes(fs)) fs = ""; if (!abs.includes(fa)) fa = "";
  const sel = (id, lab, all, opts, cur) => `<select id="${id}" aria-label="${lab}"><option value="">${all}</option>${opts.map(o => `<option ${o === cur ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  V.innerHTML = `<div class="spread"><div><div class="eyebrow">Übersicht</div><h1>Projekte</h1></div>${canEdit() ? `<button class="btn primary" id="newp">+ Neues Projekt</button>` : ""}</div>
   <div class="filters"><input type="search" id="pq" placeholder="Projekt, Ort, Bauherr oder Kalk-Nr. suchen" aria-label="Projekte suchen">
   <div class="chips" id="stc">${["Alle", ...STEPS, "verloren"].map(s => `<button class="chip" data-s="${s}" aria-pressed="${s === "Alle"}">${s === "Alle" ? "Alle" : STATUS[s]}</button>`).join("")}</div>
   <div class="row">${sts.length ? sel("fs", "Standort", "Alle Standorte", sts, fs) : ""}${abs.length ? sel("fa", "Abteilung", "Alle Abteilungen", abs, fa) : ""}
   <label class="hint"><input type="checkbox" id="mine" ${mine ? "checked" : ""}> Nur wo ich PL oder Stv. bin</label>
   <label class="hint"><input type="checkbox" id="arch" ${archiv ? "checked" : ""}> Archivierte zeigen</label></div></div>
   <p class="hint" style="margin:-6px 0 10px">${ME.role === "admin" || ME.role === "gl" || ME.sicht === "alle" ? "Du siehst alle Projekte." : `Du siehst deine eigenen Projekte (PL, Stv. PL, selbst angelegt)${ME.sicht === "abteilung" && ME.abteilung ? " und alle der Abteilung " + esc(ME.abteilung) : ""}${ME.sicht === "standort" && ME.standort ? " und alle am Standort " + esc(ME.standort) : ""}.`}</p>
   <div class="proj" id="pl"></div>`;
  const draw = () => {
    const L = list.filter(p => (st === "Alle" || p.status === st) && (!fs || p.standort === fs) && (!fa || p.abteilung === fa) && (!mine || p.pl === ME.id || p.stv === ME.id) && (!q || (p.name + " " + p.ort + " " + p.kalk_nr + " " + personName(p.pl) + " " + personName(p.stv) + " " + JSON.stringify(p.head)).toLowerCase().includes(q)));
    $("#pl").innerHTML = L.length ? L.map(p => `<a class="tile" href="#/p/${p.id}/positionen" style="text-decoration:none;color:inherit">
      <div class="spread"><span class="pill ${p.status === "auftrag" || p.status === "abgerechnet" ? "good" : p.status === "verloren" ? "bad" : "acc"}">${STATUS[p.status]}</span>${p.archived ? `<span class="pill">Archiv</span>` : ""}<span class="mono muted">${esc(p.kalk_nr)}</span></div>
      <div><h2>${esc(p.name)}</h2><div class="muted">${esc([p.ort, (p.head || {}).bauherr].filter(Boolean).join(" · "))}</div></div>
      <div class="stats"><div><b>${p.positionen}</b><span>Positionen</span></div><div><b>${p.typen}</b><span>Typen</span></div><div><b>${chf(p.total.flaeche)}</b><span>m²</span></div></div>
      <div class="spread"><span class="total">CHF ${chf(p.total.netto)}</span>${p.positionen ? `<span class="pill ${p.total.db_chf < 0 ? "bad" : "good"}">DB ${p.total.db_pct.toFixed(1)}%</span>` : ""}</div>
      <span class="hint">${p.pl ? "PL " + esc(personName(p.pl)) : "ohne PL"}${p.stv ? " · Stv. " + esc(personName(p.stv)) : ""}${p.standort || p.abteilung ? " · " + esc([p.standort, p.abteilung].filter(Boolean).join(", ")) : ""}</span>
      <span class="hint">Zuletzt geändert ${when(p.updated_at)}${p.updated_by ? " von " + esc(p.updated_by) : ""}</span></a>`).join("")
      : `<div class="card empty muted">${list.length ? "Kein Projekt passt zum Filter." : "Noch keine Projekte. Lege das erste Projekt an und importiere danach das LV."}</div>`;
  };
  $("#pq").oninput = e => { q = e.target.value.toLowerCase(); draw(); };
  V.querySelectorAll("[data-s]").forEach(b => b.onclick = () => { st = b.dataset.s; V.querySelectorAll("[data-s]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); });
  $("#arch").onchange = e => { sessionStorage.setItem("archiv", e.target.checked ? "1" : "0"); vProjekte(); };
  $("#mine").onchange = e => { mine = e.target.checked; sessionStorage.setItem("mine", mine ? "1" : "0"); draw(); };
  if ($("#fs")) $("#fs").onchange = e => { fs = e.target.value; sessionStorage.setItem("fs", fs); draw(); };
  if ($("#fa")) $("#fa").onchange = e => { fa = e.target.value; sessionStorage.setItem("fa", fa); draw(); };
  if ($("#newp")) $("#newp").onclick = newProject;
  draw();
}
function newProject() {
  const d = $("#dlg");
  d.innerHTML = `<form method="dialog" id="npf" style="display:flex;flex-direction:column;gap:14px"><h2>Neues Projekt</h2>
   <div class="fields"><div class="field wide"><label for="np-name">Projekt / Objekt</label><input id="np-name" required placeholder="z. B. Neubau Wohnüberbauung Musterstrasse"></div>
   <div class="field"><label for="np-nr">Kalk-Nr.</label><input id="np-nr"></div><div class="field"><label for="np-ort">Ort</label><input id="np-ort"></div>
   <div class="field"><label for="np-bh">Bauherr</label><input id="np-bh"></div><div class="field"><label for="np-bkp">BKP-Nr.</label><input id="np-bkp" placeholder="221.4"></div>
   <div class="field"><label for="np-st">Status</label><select id="np-st"><option value="grobofferte">Grobofferte</option><option value="kalkulation" selected>Kalkulation</option></select></div></div>
   <p class="hint">Ansätze (Stundensätze, TB, DB) werden mit den Standardwerten vorbelegt und lassen sich im Projekt anpassen.</p>
   <div class="err" id="np-e"></div><div class="row"><button class="btn primary" value="ok">Projekt anlegen</button><button class="btn" value="cancel" formnovalidate>Abbrechen</button></div></form>`;
  d.showModal();
  $("#npf").onsubmit = async e => {
    if (e.submitter && e.submitter.value === "cancel") return;
    e.preventDefault();
    try {
      const p = await api("POST", "/api/projekte", { name: $("#np-name").value, kalk_nr: $("#np-nr").value, ort: $("#np-ort").value, status: $("#np-st").value, head: { bauherr: $("#np-bh").value, bkp: $("#np-bkp").value } });
      d.close(); location.hash = `#/p/${p.id}/positionen`;
    } catch (err) { $("#np-e").textContent = err.message; }
  };
}

/* ---------- Positionen ---------- */
function kpis() {
  const T = totals(), h = Object.values(T.hrs).reduce((a, b) => a + b, 0);
  return `<div class="kpis"><div class="kpi"><span class="eyebrow">Brutto exkl. MWST</span><span class="v">${chf(T.br)}</span><span class="s">${POS.length} Positionen · ${chf(T.stk)} Stk.${T.man ? ` · <span class="ovr" style="white-space:nowrap">✎ ${T.man} von Hand</span>` : ""}</span></div>
   <div class="kpi"><span class="eyebrow">Fläche</span><span class="v">${chf(T.m2)} m²</span><span class="s">${T.m2 ? "Ø " + chf(T.br / T.m2) + " CHF/m² brutto" : "–"}</span></div>
   <div class="kpi"><span class="eyebrow">Stunden intern</span><span class="v">${chf(h)} h</span><span class="s">Fabrikation ${chf(T.hrs.fab)} h · Montage ${chf(T.hrs.mon)} h</span></div>
   <div class="kpi" id="kpi-db"><span class="eyebrow">Deckungsbeitrag effektiv</span><span class="v">…</span><span class="s">nach Abzügen</span></div></div>`;
}
async function loadDB() {
  try { const t = await api("GET", `/api/projekte/${PROJ.id}/total`); const k = $("#kpi-db"); if (!k) return;
    k.classList.toggle("bad", t.total.db_chf < 0);
    k.innerHTML = `<span class="eyebrow">Deckungsbeitrag effektiv</span><span class="v">${chf(t.total.db_chf)}</span><span class="s">${t.total.db_pct.toFixed(1)}% vom Netto ${chf(t.total.netto)} (kalk. ${S().db}%)</span>`;
  } catch (e) { }
}
function vPositionen() {
  const V = shell("positionen");
  const grps = ["Alle", ...new Set(POS.map(p => shortGrp(p.grp)))];
  const hs = ["Alle", ...[...new Set(POS.map(p => ortParts(p.ort).haus))].sort()];
  V.innerHTML = projHeader(canEdit() ? `<div class="row"><button class="btn" id="impLV">LV importieren</button><button class="btn" id="impK">Excel-Kalkulation übernehmen</button><button class="btn primary" id="addP">+ Position</button>
    <input type="file" id="fLV" accept=".xlsx,.xls" hidden><input type="file" id="fK" accept=".xlsm,.xlsx" hidden></div>` : "") + kpis() + `<div id="pruef-top"></div>` + (POS.length ? `
   <div class="card" style="display:flex;flex-direction:column;gap:12px"><div class="filters">
    <input type="search" id="q" placeholder="Suche: Pos., Typ, Beschrieb, Haus …" value="${esc(filt.q)}" aria-label="Positionen suchen">
    <select id="fh" aria-label="Haus">${hs.map(h => `<option ${h === filt.haus ? "selected" : ""}>${esc(h)}</option>`).join("")}</select>
    <select id="ff" aria-label="Fassade">${["Alle", "Nord", "Ost", "Süd", "West"].map(h => `<option value="${h}" ${h === filt.fas ? "selected" : ""}>${h === "Alle" ? "Alle Fassaden" : h}</option>`).join("")}</select>
    <div class="seg" role="group" aria-label="Ansicht"><button data-m="kacheln" aria-pressed="${filt.mode === "kacheln"}">Kacheln</button><button data-m="liste" aria-pressed="${filt.mode === "liste"}">Liste</button></div>
    ${POS.some(p => Calc.manual(p)) ? `<button class="chip" id="fman" aria-pressed="${filt.man}" title="Nur Positionen mit von Hand eingegebenen Zahlen">✎ Nur von Hand geänderte</button>` : ""}</div>
    <div class="chips">${grps.map(g => `<button class="chip" data-g="${esc(g)}" aria-pressed="${g === filt.grp}">${esc(g)}</button>`).join("")}</div></div><div id="res"></div><div id="pruef"></div>`
    : `<div id="pruef"></div><div class="card empty"><h3>Noch keine Positionen</h3><p class="muted">Importiere das Leistungsverzeichnis des Kunden (Excel) oder übernimm eine bestehende Excel-Kalkulation.</p></div>`);
  loadDB(); loadPruef();
  if (canEdit()) {
    $("#impLV").onclick = () => $("#fLV").click(); $("#impK").onclick = () => $("#fK").click();
    $("#fLV").onchange = e => upload(e.target, "lv"); $("#fK").onchange = e => upload(e.target, "kalkulation");
    $("#addP").onclick = async () => { try { const p = await api("POST", `/api/projekte/${PROJ.id}/positionen`, { pos: "", typ: "NEU", typtitle: "Neue Position", text: "Neue Position", stk: 1, tb: 1, lines: [], labor: [] }); location.hash = `#/p/${PROJ.id}/erfassung/${p.id}`; } catch (e) { fail(e); } };
  }
  if (!POS.length) return;
  $("#q").oninput = e => { filt.q = e.target.value; res(); };
  $("#fh").onchange = e => { filt.haus = e.target.value; res(); };
  $("#ff").onchange = e => { filt.fas = e.target.value; res(); };
  if ($("#fman")) $("#fman").onclick = e => { filt.man = !filt.man; e.target.setAttribute("aria-pressed", filt.man); res(); };
  V.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { filt.mode = b.dataset.m; vPositionen(); });
  V.querySelectorAll("[data-g]").forEach(b => b.onclick = () => { filt.grp = b.dataset.g; V.querySelectorAll("[data-g]").forEach(x => x.setAttribute("aria-pressed", x === b)); res(); });
  res();
  function filtered() { const q = filt.q.trim().toLowerCase(); return POS.filter(p => { const o = ortParts(p.ort);
    return (filt.grp === "Alle" || shortGrp(p.grp) === filt.grp) && (filt.haus === "Alle" || o.haus === filt.haus) && (filt.fas === "Alle" || o.fas === filt.fas) && (!filt.man || Calc.manual(p) > 0)
      && (!q || (p.pos + " " + p.typ + " " + p.typtitle + " " + p.text + " " + p.ort).toLowerCase().includes(q)); }); }
  function res() {
    const L = filtered(), R = $("#res");
    if (!L.length) { R.innerHTML = `<div class="card muted">Keine Positionen für diesen Filter.</div>`; return; }
    if (filt.mode === "liste") {
      R.innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Pos.</th><th>Typ</th><th>Beschrieb</th><th>Ort</th><th class="n">B × H m</th><th class="n">Stk.</th><th class="n">m²</th><th class="n">EP CHF</th><th class="n">CHF/m²</th><th class="n">GP CHF</th></tr></thead><tbody>${
        L.map(p => { const c = calcP(p); return `<tr class="click" data-id="${p.id}"><td class="mono">${esc(p.pos)}${c.manuell ? ` <span class="pill ovr" title="${c.manuell} Zahl(en) von Hand eingegeben">✎ ${c.manuell}</span>` : ""}</td><td><b>${esc(p.typ)}</b></td><td>${esc(p.text)}</td><td class="muted">${esc(p.ort)}</td><td class="n">${p.b && p.h ? n3(p.b) + " × " + n3(p.h) : "–"}</td><td class="n">${n3(p.stk)}</td><td class="n">${c.m2 ? chf(c.m2, 1) : "–"}</td><td class="n${Calc.has((p.ovr || {}).ep) ? " ovr" : ""}" ${Calc.has((p.ovr || {}).ep) ? `title="Fixer EP von Hand, berechnet ${chf(c.ep_calc)}"` : ""}>${chf(c.ep)}</td><td class="n">${c.area ? chf(c.ep / c.area) : "–"}</td><td class="n">${chf(c.gp)}</td></tr>`; }).join("")
      }</tbody><tfoot><tr><td colspan="5">${L.length} Positionen</td><td class="n">${chf(L.reduce((a, p) => a + (+p.stk || 0), 0))}</td><td class="n">${chf(L.reduce((a, p) => a + calcP(p).m2, 0), 1)}</td><td></td><td></td><td class="n">${chf(L.reduce((a, p) => a + calcP(p).gp, 0))}</td></tr></tfoot></table></div>`;
      R.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => location.hash = `#/p/${PROJ.id}/erfassung/${tr.dataset.id}`);
      return;
    }
    R.innerHTML = `<div class="tiles">${typen(L).map(t => { const cs = t.items.map(calcP); const gp = cs.reduce((a, c) => a + c.gp, 0), stk = t.items.reduce((a, p) => a + (+p.stk || 0), 0), m2 = cs.reduce((a, c) => a + c.m2, 0);
      const eps = cs.map(c => c.ep), mn = Math.min(...eps), mx = Math.max(...eps), leer = t.items.filter(p => !p.lines.length && !p.labor.length && !Calc.has((p.ovr || {}).ep)).length, man = cs.reduce((a, c) => a + c.manuell, 0);
      return `<a class="tile" href="#/p/${PROJ.id}/erfassung/${t.items[0].id}" style="text-decoration:none;color:inherit"><div class="top"><div class="elev">${elevation(t.items[0].text, t.title)}</div><div style="min-width:0"><div class="code">${esc(t.typ)}</div><div class="title">${esc(t.title)}</div></div></div>
       <div class="row"><span class="pill">${esc(t.grp)}</span>${stk === 0 ? `<span class="pill warn">nicht im Total</span>` : ""}${leer ? `<span class="pill warn">${leer} offen</span>` : `<span class="pill good">kalkuliert</span>`}${man ? `<span class="pill ovr" title="Zahlen, die von Hand statt berechnet eingegeben sind">✎ ${man} von Hand</span>` : ""}</div>
       <div class="stats"><div><b>${t.items.length}</b><span>Pos.</span></div><div><b>${n3(stk)}</b><span>Stk.</span></div><div><b>${m2 ? chf(m2) : "–"}</b><span>m²</span></div></div>
       <div class="spread"><span class="total">CHF ${chf(gp)}</span><span class="mono muted" style="font-size:.78rem">EP ${mn === mx ? chf(mn) : chf(mn) + "–" + chf(mx)}</span></div></a>`; }).join("")}</div>`;
  }
}
async function upload(input, kind) {
  const f = input.files[0]; if (!f) return; const fd = new FormData(); fd.append("datei", f);
  toast(`«${f.name}» wird eingelesen …`);
  try {
    const r = await api("POST", `/api/projekte/${PROJ.id}/import/${kind}`, fd, true);
    toast(kind === "lv" ? `LV eingelesen: ${r.count} Positionen in ${r.typen} Typen.` : `Kalkulation übernommen: ${r.aktualisiert} Positionen ergänzt, ${r.neu} neu angelegt${r.manuell ? `, ${r.manuell} Handeingaben aus Excel erkannt und gelb markiert` : ""}.`);
    await loadProject(PROJ.id); vPositionen();
  } catch (e) { fail(e); } finally { input.value = ""; }
}

/* ---------- Prüfbericht Excel-Import ---------- */
// Vergleicht die Zahlen aus der zuletzt eingelesenen Excel-Kalkulation mit den laufend gerechneten Zahlen der App.
async function loadPruef() {
  const box = $("#pruef"), top = $("#pruef-top"); if (!box) return;
  let cs, t;
  try { [cs, t] = await Promise.all([api("GET", `/api/projekte/${PROJ.id}/importpruefung`), api("GET", `/api/projekte/${PROJ.id}/total`)]); } catch (e) { return; }
  if (!cs.length || !cs[0].data || !$("#pruef")) return;
  const R = pruefRows(cs[0].data, t.total);
  const nDiff = R.diffs, nWarn = R.warn;
  top.innerHTML = `<a class="pruef-banner ${nDiff ? "bad" : nWarn ? "warn" : "good"}" href="#pruef" id="pruef-jump"><b>${nDiff ? `⚠ ${nDiff} Differenz${nDiff > 1 ? "en" : ""} zur Excel-Kalkulation` : "✓ Zahlen stimmen mit der Excel-Kalkulation überein"}</b>
    <span>${esc(cs[0].datei)} · eingelesen ${when(cs[0].created_at)}${nWarn ? ` · ${nWarn} Hinweis${nWarn > 1 ? "e" : ""} zu prüfen` : ""}</span><span class="go">Prüfbericht ↓</span></a>`;
  $("#pruef-jump").onclick = e => { e.preventDefault(); box.scrollIntoView({ behavior: "smooth" }); const d = box.querySelector("details"); if (d) d.open = true; };
  box.innerHTML = pruefCard(cs, R);
  box.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => location.hash = `#/p/${PROJ.id}/erfassung/${tr.dataset.id}`);
  const pr = box.querySelector("#pruef-print"); if (pr) pr.onclick = () => printPruef(cs[0], R);
}
function pruefRows(x, T) {
  const ok = (a, b, tol = 1) => Math.abs((a || 0) - (b || 0)) < tol;
  const W = x.werte || {}, s = S(), zs = s.zuschlaege || [];
  const row = (label, ex, app, note, tol) => ({ label, ex, app, ok: ok(ex, app, tol), note: note || "" });
  // Positionen: EP der App gegen EP aus Devi Spalte M
  const epDiff = [], ohneRef = [];
  POS.forEach(p => { const c = calcP(p), q = +p.stk || 0;
    if (p.ep_ref == null) { if (q && c.gp) ohneRef.push({ p, c }); return; }
    if (!ok(c.ep, p.ep_ref)) epDiff.push({ p, c, d: c.ep - p.ep_ref, gp: (c.ep - p.ep_ref) * q }); });
  const epSum = epDiff.reduce((a, e) => a + e.gp, 0), ohneSum = ohneRef.reduce((a, e) => a + e.c.gp, 0);
  const brNote = [epDiff.length && `${epDiff.length} Position(en) mit anderem EP, Wirkung ${chf(epSum, 2)}`, ohneRef.length && `${ohneRef.length} Position(en) nicht aus dem Excel, ${chf(ohneSum, 2)}`].filter(Boolean).join("; ");
  const sum = [row("Brutto", W.brutto, T.brutto, brNote), row(`Rabatt ${x.prozent?.rabatt ?? ""} %`, W.rabatt, T.rabatt), ...(W.zt1 != null || T.abzug_rabatt ? [row("Abzug nach Rabatt", W.zt1 != null ? W.brutto - W.rabatt - W.zt1 : 0, T.abzug_rabatt, "fester Betrag vor Skonto und Bauabzügen, in der App unter Abschluss")].filter(r => r.ex || r.app) : []), row(`Skonto ${x.prozent?.skonto ?? ""} %`, W.skonto, T.skonto),
    row(`Bauabzüge ${x.prozent?.bauabzug ?? ""} %${T.pauschalabzug ? " und Abzug pauschal" : ""}`, W.zt2 != null ? W.zt2 - W.netto : W.bauabzug, (T.bauabzug || 0) + (T.pauschalabzug || 0), T.pauschalabzug ? `inkl. Abzug pauschal ${chf(T.pauschalabzug, 2)}` : ""),
    row("Netto exkl. MWST", W.netto, T.netto), row(`MWST ${x.prozent?.mwst ?? ""} %`, W.mwst, T.mwst), row("Netto inkl. MWST", W.inkl, T.inkl)];
  const pct = [["rabatt", "Rabatt"], ["skonto", "Skonto"], ["bauabzug", "Bauabzüge"], ["mwst", "MWST"]].filter(([k]) => x.prozent && x.prozent[k] != null && !ok(x.prozent[k], s[k], 0.0001))
    .map(([k, n]) => `${n}: im Excel ${x.prozent[k]} %, in der App ${s[k]} % (unter «Ansätze» geändert)`);
  // Konten
  const used = new Set();
  const zFor = k => zs.filter((z, i) => { const hit = k.konto ? (z.t || "").includes(k.konto) : (z.t || "").toLowerCase().includes((k.label || "").toLowerCase()); if (hit) used.add(i); return hit; });
  const konten = [], div = { label: "Diverse Leistungen Nr. 1–3", ex: 0, app: T.by_group?.Diverses || 0, notes: [] };
  (x.konten || []).forEach(k => {
    if (k.gruppe === "Diverses") { div.ex += k.chf; if (k.bem) div.notes.push(k.bem); return; }
    let app = k.gruppe === "=transport" ? T.transport : k.gruppe === "=finanz" ? T.finanz : (T.by_group?.[k.gruppe] || 0);
    const z = k.gruppe && !k.gruppe.startsWith("=") ? zFor(k) : []; app += z.reduce((a, q) => a + q.v, 0);
    if (!k.chf && !app) return;
    konten.push(row(k.label, k.chf, app, [k.bem, z.length && `inkl. Zuschlag ${z.map(q => chf(q.v, 2)).join(", ")}`, !k.gruppe && "keine Gruppe in der App"].filter(Boolean).join(" · ")));
  });
  if (div.ex || div.app) konten.push(row(div.label, div.ex, div.app, div.notes.join(" · ")));
  const rest = zs.filter((z, i) => !used.has(i));
  if (rest.length) konten.push(row("Zuschläge ohne Konto", 0, rest.reduce((a, z) => a + z.v, 0), rest.map(z => z.t).join(", ")));
  const groups = Object.keys(T.by_group || {}).filter(g => g !== "Diverses" && T.by_group[g] && !(x.konten || []).some(k => k.gruppe === g));
  groups.forEach(g => konten.push(row(g, 0, T.by_group[g], "Gruppe der App ohne Budget-Konto im Excel")));
  const matApp = Object.values(T.by_group || {}).reduce((a, v) => a + v, 0) + (T.zuschlaege || 0) + (T.transport || 0) + (T.finanz || 0);
  konten.push({ ...row("Zwischentotal Material + Fremdaufwand", W.material, matApp), sum: true });
  // Stunden
  const rates = s.rates || {}, std = (x.stunden || []).map(h => {
    const appCHF = h.key === "tb" ? T.tb : (T.arbeit_chf?.[h.key] || 0), appStd = h.key === "tb" ? (rates.tb ? T.tb / rates.tb : 0) : (T.hours?.[h.key] || 0);
    return { label: h.label, exStd: h.std, appStd, ex: h.chf, app: appCHF, ok: ok(h.chf, appCHF), note: !ok(h.ansatz, h.key === "tb" ? rates.tb : rates[h.key], 0.01) ? `Ansatz Excel ${chf(h.ansatz, 2)}, App ${chf(h.key === "tb" ? rates.tb : rates[h.key], 2)}` : "" };
  }).filter(h => h.ex || h.app || h.exStd || h.appStd);
  const res = [row("Total direkte Kosten", W.direkt, T.direkt), row("Deckungsbeitrag", W.db_chf, T.db_chf), { ...row("Deckungsbeitrag in %", W.db_pct, T.db_pct, "", 0.05), pct: true }];
  const hin = (x.hinweise || []).slice().sort((a, b) => (a.art === "warn" ? 0 : 1) - (b.art === "warn" ? 0 : 1));
  const all = [...sum, ...konten, ...std, ...res];
  return { x, sum, pct, konten, std, res, epDiff, ohneRef, epSum, ohneSum, hin, diffs: all.filter(r => !r.ok).length + epDiff.length, warn: hin.filter(h => h.art === "warn").length + pct.length };
}
function pruefTable(rows, head = "Excel") {
  return `<div class="tbl-wrap"><table class="pruef-t"><thead><tr><th>Bezeichnung</th><th class="n">${head} CHF</th><th class="n">App CHF</th><th class="n">Differenz</th><th></th><th>Bemerkung</th></tr></thead><tbody>${rows.map(r => {
    const f = v => r.pct ? (v || 0).toFixed(2) + " %" : chf(v, 2), d = (r.app || 0) - (r.ex || 0);
    return `<tr class="${r.ok ? "" : "diff"}${r.sum ? " sum" : ""}"><td>${esc(r.label)}</td><td class="n">${f(r.ex)}</td><td class="n">${f(r.app)}</td><td class="n">${r.ok ? "–" : (d > 0 ? "+" : "") + f(d)}</td><td>${r.ok ? `<span class="pill good">✓</span>` : `<span class="pill bad">≠</span>`}</td><td class="muted">${esc(r.note)}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function pruefCard(cs, R) {
  const c = cs[0], x = R.x;
  const std = R.std.length ? `<div class="tbl-wrap"><table class="pruef-t"><thead><tr><th>Arbeit</th><th class="n">Std. Excel</th><th class="n">Std. App</th><th class="n">Excel CHF</th><th class="n">App CHF</th><th class="n">Differenz</th><th></th><th>Bemerkung</th></tr></thead><tbody>${R.std.map(h =>
    `<tr class="${h.ok ? "" : "diff"}"><td>${esc(h.label)}</td><td class="n">${chf(h.exStd, 1)}</td><td class="n">${chf(h.appStd, 1)}</td><td class="n">${chf(h.ex, 2)}</td><td class="n">${chf(h.app, 2)}</td><td class="n">${h.ok ? "–" : (h.app > h.ex ? "+" : "") + chf(h.app - h.ex, 2)}</td><td>${h.ok ? `<span class="pill good">✓</span>` : `<span class="pill bad">≠</span>`}</td><td class="muted">${esc(h.note)}</td></tr>`).join("")}</tbody></table></div>` : "";
  const ep = R.epDiff.length ? `<h4>Positionen mit anderem Einheitspreis</h4><p class="hint">Klick auf eine Zeile öffnet die Position. Dort lässt sich der Wert korrigieren oder als Handeingabe fixieren.</p>
    <div class="tbl-wrap"><table class="pruef-t"><thead><tr><th>Pos.</th><th>Typ</th><th>Beschrieb</th><th class="n">Stk.</th><th class="n">EP Excel</th><th class="n">EP App</th><th class="n">Diff. EP</th><th class="n">Wirkung GP</th></tr></thead><tbody>${R.epDiff.map(e =>
      `<tr class="click diff" data-id="${e.p.id}"><td class="mono">${esc(e.p.pos)}</td><td><b>${esc(e.p.typ)}</b></td><td>${esc(e.p.text)}</td><td class="n">${n3(e.p.stk)}</td><td class="n">${chf(e.p.ep_ref, 2)}</td><td class="n">${chf(e.c.ep, 2)}</td><td class="n">${chf(e.d, 2)}</td><td class="n">${chf(e.gp, 2)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="7">Wirkung auf das Brutto</td><td class="n">${chf(R.epSum, 2)}</td></tr></tfoot></table></div>` : `<p class="hint">✓ Alle ${x.positionen} Positionen haben in der App denselben Einheitspreis wie im Excel.</p>`;
  const ohne = R.ohneRef.length ? `<h4>Positionen, die nicht aus dem Excel stammen</h4><div class="tbl-wrap"><table class="pruef-t"><thead><tr><th>Pos.</th><th>Typ</th><th>Beschrieb</th><th class="n">Stk.</th><th class="n">EP App</th><th class="n">GP App</th></tr></thead><tbody>${R.ohneRef.map(e =>
    `<tr class="click" data-id="${e.p.id}"><td class="mono">${esc(e.p.pos)}</td><td><b>${esc(e.p.typ)}</b></td><td>${esc(e.p.text)}</td><td class="n">${n3(e.p.stk)}</td><td class="n">${chf(e.c.ep, 2)}</td><td class="n">${chf(e.c.gp, 2)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="5">Zusätzlich im Brutto der App</td><td class="n">${chf(R.ohneSum, 2)}</td></tr></tfoot></table></div>` : "";
  const hin = R.hin.length || R.pct.length ? `<h4>Unklarheiten und Hinweise</h4><ul class="pruef-h">${R.pct.map(t => `<li class="warn"><span class="pill warn">Ansätze</span> ${esc(t)}</li>`).join("")}${R.hin.map(h =>
    `<li class="${h.art}"><span class="pill ${h.art === "warn" ? "warn" : ""}">${esc(h.thema)}</span> ${esc(h.text)}${h.zelle ? ` <span class="mono muted">${esc(h.zelle)}</span>` : ""}</li>`).join("")}</ul>` : "";
  return `<section class="card pruef"><details ${R.diffs || R.warn ? "open" : ""}><summary><div class="spread"><div><h3>Prüfbericht Excel-Import</h3>
    <div class="muted">${esc(c.datei)} · eingelesen ${when(c.created_at)}${c.created_by ? " von " + esc(c.created_by) : ""} · ${x.positionen} Positionen</div></div>
    <div class="row">${R.diffs ? `<span class="pill bad">${R.diffs} Differenz${R.diffs > 1 ? "en" : ""}</span>` : `<span class="pill good">✓ stimmt überein</span>`}${R.warn ? `<span class="pill warn">${R.warn} Hinweis${R.warn > 1 ? "e" : ""}</span>` : ""}<button class="btn small" id="pruef-print" type="button">Drucken / PDF</button></div></div></summary>
    <p class="hint">Links stehen die Zahlen, die beim Einlesen im Excel standen, rechts die aktuellen Zahlen der App. Wer eine Position oder einen Ansatz korrigiert, sieht das hier sofort: aus ≠ wird ✓.</p>
    <h4>Zusammenstellung</h4>${pruefTable(R.sum)}
    <h4>Konten der Kostenzusammenstellung</h4>${pruefTable(R.konten)}
    ${std ? `<h4>Arbeitsstunden</h4>${std}` : ""}
    <h4>Resultat</h4>${pruefTable(R.res)}
    ${ep}${ohne}${hin}
    ${cs.length > 1 ? `<p class="hint">Frühere Importe: ${cs.slice(1).map(o => esc(o.datei) + " (" + when(o.created_at) + ")").join(", ")}</p>` : ""}</details></section>`;
}
function printPruef(c, R) {
  const P = document.getElementById("print") || document.body.appendChild(Object.assign(document.createElement("div"), { id: "print" }));
  const tmp = document.createElement("div"); tmp.innerHTML = pruefCard([c], R);
  const d = tmp.querySelector("details"); d.open = true; tmp.querySelector("#pruef-print").remove();
  P.innerHTML = `<div class="pruef-print"><h1>${esc(PROJ.name)}</h1>${tmp.innerHTML}</div>`;
  P.querySelectorAll("details").forEach(x => x.open = true);
  window.print();
}

/* ---------- Positionserfassung ---------- */
let saveTimer = null, dirty = false, EDIT = null, refreshErf = null;
function vErfassung(posId) {
  const V = shell("erfassung");
  if (!POS.length) { V.innerHTML = projHeader() + `<div class="card empty muted">Noch keine Positionen. Importiere zuerst das LV unter «Positionen».</div>`; return; }
  const p = POS.find(x => x.id === +posId) || POS[0];
  EDIT = p;
  const sib = POS.filter(x => x.typ === p.typ), ro = !canEdit(), dis = ro ? "disabled" : "";
  const gOpts = sel => GROUPS.map(g => `<option ${g.k === sel ? "selected" : ""}>${g.k}</option>`).join("") + (GC[sel] ? "" : `<option selected>${esc(sel)}</option>`);
  const lOpts = sel => LABOR.map(g => `<option value="${g.k}" ${g.k === sel ? "selected" : ""}>${g.n}</option>`).join("");
  const same = sib.filter(s => s.id !== p.id && s.b === p.b && s.h === p.h);
  const idx = POS.indexOf(p);
  V.innerHTML = `
   <div class="spread"><div><div class="crumbs"><a href="#/projekte">Projekte</a> / <a href="#/p/${PROJ.id}/positionen">${esc(PROJ.name)}</a></div>
    <h1>${esc(p.typ)} · Pos. ${esc(p.pos)}</h1><div class="muted">${esc(p.typtitle)}</div></div>
    <div class="row"><span class="saved" id="saved">${p.updated_by ? "Gespeichert " + when(p.updated_at) + " von " + esc(p.updated_by) : ""}</span>
    <a class="btn" href="#/p/${PROJ.id}/erfassung/${POS[Math.max(0, idx - 1)].id}">← Vorherige</a><a class="btn" href="#/p/${PROJ.id}/erfassung/${POS[Math.min(POS.length - 1, idx + 1)].id}">Nächste →</a></div></div>
   <div><div class="eyebrow" style="margin-bottom:6px">${sib.length} Positionen vom Typ ${esc(p.typ)}</div><div class="poslist">${sib.map(s => `<a class="btn small" style="text-decoration:none;${s.id === p.id ? "border-color:var(--accent);background:var(--accent-soft)" : ""}" href="#/p/${PROJ.id}/erfassung/${s.id}"><b class="mono">${esc(s.pos)}</b> ${esc(s.ort || "–")} · ${n3(s.stk)} Stk.</a>`).join("")}</div></div>
   <div id="conflict"></div>
   <div class="erf"><div style="display:flex;flex-direction:column;gap:16px;min-width:0">
    <section class="card"><div class="sec-h"><h3>Grunddaten</h3>${ro ? `<span class="pill">nur lesen</span>` : ""}</div><div class="fields">
     <div class="field"><label for="f-pos">Pos.</label><input id="f-pos" value="${esc(p.pos)}" ${dis}></div>
     <div class="field"><label for="f-typ">Typ</label><input id="f-typ" value="${esc(p.typ)}" ${dis}></div>
     <div class="field wide"><label for="f-typtitle">Typ-Bezeichnung</label><input id="f-typtitle" value="${esc(p.typtitle)}" ${dis}></div>
     <div class="field wide"><label for="f-text">Beschrieb</label><input id="f-text" value="${esc(p.text)}" ${dis}></div>
     <div class="field"><label for="f-b">Breite m</label><input class="n" id="f-b" type="number" step="0.005" value="${p.b ?? ""}" ${dis}></div>
     <div class="field"><label for="f-h">Höhe m</label><input class="n" id="f-h" type="number" step="0.005" value="${p.h ?? ""}" ${dis}></div>
     <div class="field"><label for="f-stk">Stück</label><input class="n" id="f-stk" type="number" step="1" value="${p.stk}" ${dis}></div>
     <div class="field"><label>Fläche / Umfang</label><div class="ro" id="f-area"></div></div>
     <div class="field"><label for="f-tb">TB/AVOR-Stufe</label><select id="f-tb" ${dis}>${[1, 2, 3].map(k => `<option value="${k}" ${+p.tb === k ? "selected" : ""}>Stufe ${k} · ${S().tb[k]}%</option>`).join("")}</select></div>
     <div class="field wide"><label for="f-ort">Ort / Bemerkung</label><input id="f-ort" value="${esc(p.ort)}" ${dis}></div></div></section>
    <section class="card"><div class="sec-h"><h3>Material &amp; Fremdleistungen</h3>${ro ? "" : `<button class="btn small" id="addL">+ Zeile</button>`}</div>
     <div class="tbl-wrap"><table><thead><tr><th>Gruppe</th><th>Bezeichnung</th><th class="n">Menge</th><th class="n">EP CHF</th><th class="n">Faktor</th><th class="n">Total</th><th></th></tr></thead><tbody>${
      p.lines.map((l, i) => `<tr><td style="white-space:nowrap"><span class="gdot" style="background:${GC[l.g] || "#888"}"></span><select data-l="${i}" data-f="g" aria-label="Gruppe" style="width:170px" ${dis}>${gOpts(l.g)}</select></td>
       <td><input data-l="${i}" data-f="t" value="${esc(l.t)}" aria-label="Bezeichnung" title="${esc(l.t)}" style="min-width:150px" ${dis}></td><td><input class="n" data-l="${i}" data-f="m" value="${esc(l.fx || l.m)}" aria-label="Menge" title="Zahl, oder =m2 bzw. =U für Fläche/Umfang" ${dis}></td>
       <td><input class="n" data-l="${i}" data-f="ep" type="number" step="any" value="${l.ep}" aria-label="Einzelpreis" ${dis}></td><td><input class="n" data-l="${i}" data-f="f" type="number" step="any" value="${l.f}" aria-label="Faktor" style="min-width:50px" ${dis}></td>
       <td class="n">${ovrCell("l", i, ro)}</td><td>${ro ? "" : `<button class="btn ghost small" data-dl="${i}" aria-label="Zeile löschen">✕</button>`}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">Noch kein Material erfasst.</td></tr>`
     }</tbody><tfoot><tr><td colspan="5">Material total</td><td class="n" id="tmat"></td><td></td></tr></tfoot></table></div>
     <p class="hint">Menge «=m2» übernimmt die Fläche B × H, «=U» den Umfang 2 × (B + H) und rechnet bei geänderten Massen mit. Gruppen entsprechen den Budget-Konten.<br>Wer im Feld «Total» eine Zahl eintippt, ersetzt die Rechnung. Das Feld wird <span class="ovr">gelb</span>, der berechnete Wert bleibt im Tooltip sichtbar, ↺ setzt zurück.</p></section>
    <section class="card"><div class="sec-h"><h3>Arbeit</h3>${ro ? "" : `<button class="btn small" id="addA">+ Zeile</button>`}</div>
     <div class="tbl-wrap"><table><thead><tr><th>Bereich</th><th>Tätigkeit</th><th class="n">Stk.</th><th class="n">Std./Stk.</th><th class="n">Stk.</th><th class="n">Min./Stk.</th><th class="n" title="Stundenfaktor, z. B. 0.8 aus den Excel-Ansätzen">Faktor</th><th class="n">Stunden</th><th></th></tr></thead><tbody>${
      p.labor.map((x, i) => `<tr><td><select data-a="${i}" data-f="k" aria-label="Bereich" style="width:auto" ${dis}>${lOpts(x.k)}</select></td><td><input data-a="${i}" data-f="t" value="${esc(x.t)}" aria-label="Tätigkeit" ${dis}></td>
       <td><input class="n" data-a="${i}" data-f="stk" type="number" step="any" value="${x.stk}" aria-label="Stück für Stunden" ${dis}></td><td><input class="n" data-a="${i}" data-f="std" type="number" step="any" value="${x.std}" aria-label="Stunden pro Stück" ${dis}></td>
       <td><input class="n" data-a="${i}" data-f="stk2" type="number" step="any" value="${x.stk2}" aria-label="Stück für Minuten" ${dis}></td><td><input class="n" data-a="${i}" data-f="min" type="number" step="any" value="${x.min}" aria-label="Minuten pro Stück" ${dis}></td>
       <td><input class="n${x.f != null && +x.f !== 1 ? " warnf" : ""}" data-a="${i}" data-f="f" type="number" step="any" value="${x.f ?? 1}" aria-label="Stundenfaktor" style="min-width:54px" ${dis}></td>
       <td class="n">${ovrCell("a", i, ro)}</td><td>${ro ? "" : `<button class="btn ghost small" data-da="${i}" aria-label="Zeile löschen">✕</button>`}</td></tr>`).join("") || `<tr><td colspan="9" class="muted">Noch keine Arbeit erfasst.</td></tr>`
     }</tbody></table></div></section>
    ${ro ? "" : `<div class="row"><button class="btn" id="delP" style="color:var(--bad)">Position löschen</button></div>`}
   </div>
   <aside class="aside"><div class="card" id="wf"></div>
    ${ro ? "" : `<div class="card"><h3 style="margin-bottom:8px">Auf andere Positionen übertragen</h3><p class="hint" style="margin:0 0 10px">Material, Arbeit und TB-Stufe dieser Position auf Positionen vom gleichen Typ kopieren.</p>
     <div style="display:flex;flex-direction:column;gap:8px"><button class="btn" id="copySame" ${same.length ? "" : "disabled"}>Auf ${same.length} mit gleichen Massen</button>
     <button class="btn" id="copyAll" ${sib.length > 1 ? "" : "disabled"}>Auf alle ${sib.length - 1} weiteren vom Typ ${esc(p.typ)}</button></div></div>`}</aside></div>`;
  if (ro) { upd(); return; }
  const bind = (id, k, num) => $("#" + id).oninput = e => { p[k] = num ? (e.target.value === "" ? null : +e.target.value) : e.target.value; if (k === "stk" && p.stk == null) p.stk = 0; changed(); };
  bind("f-pos", "pos"); bind("f-typ", "typ"); bind("f-typtitle", "typtitle"); bind("f-text", "text"); bind("f-b", "b", 1); bind("f-h", "h", 1); bind("f-stk", "stk", 1); bind("f-ort", "ort");
  $("#f-tb").onchange = e => { p.tb = +e.target.value; changed(); };
  V.querySelectorAll("[data-l]").forEach(el => el.oninput = el.onchange = () => { const l = p.lines[+el.dataset.l], f = el.dataset.f;
    if (f === "g") { l.g = el.value; el.previousElementSibling.style.background = GC[el.value]; }
    else if (f === "t") l.t = el.value;
    else if (f === "m") { const q = qty(el.value); l.fx = q.fx; l.m = q.m; }
    else l[f] = +el.value;
    changed(); });
  V.querySelectorAll("[data-a]").forEach(el => el.oninput = el.onchange = () => { const x = p.labor[+el.dataset.a], f = el.dataset.f; x[f] = (f === "k" || f === "t") ? el.value : +el.value; if (f === "f" && x.f === 1) delete x.f; changed(); });
  // Handeingabe direkt im Feld Total bzw. Stunden
  V.querySelectorAll("[data-ov]").forEach(el => el.oninput = () => { const [kind, i] = el.dataset.ov.split(":"), o = kind === "l" ? p.lines[+i] : p.labor[+i];
    const v = el.value.trim().replace(/'/g, "").replace(",", ".");
    if (v === "") delete o.ovr; else if (!isNaN(+v)) o.ovr = { ...(o.ovr || {}), v: +v, by: undefined, at: undefined, note: o.ovr?.note };
    changed(); });
  V.querySelectorAll("[data-ovr]").forEach(b => b.onclick = () => { const [kind, i] = b.dataset.ovr.split(":"); delete (kind === "l" ? p.lines[+i] : p.labor[+i]).ovr; save(p, true); });
  V.querySelectorAll("[data-dl]").forEach(b => b.onclick = () => { p.lines.splice(+b.dataset.dl, 1); save(p, true); });
  V.querySelectorAll("[data-da]").forEach(b => b.onclick = () => { p.labor.splice(+b.dataset.da, 1); save(p, true); });
  $("#addL").onclick = () => { p.lines.push({ g: "Glas", t: "", m: 1, ep: 0, f: 1 }); save(p, true); };
  $("#addA").onclick = () => { p.labor.push({ k: "fab", t: "", stk: 1, std: 0, stk2: 0, min: 0 }); save(p, true); };
  $("#delP").onclick = () => confirmDlg(`Position ${p.pos} «${p.text}» löschen?`, "Position löschen", async () => {
    try { await api("DELETE", `/api/positionen/${p.id}`); await loadProject(PROJ.id); location.hash = `#/p/${PROJ.id}/positionen`; } catch (e) { fail(e); } });
  const copy = async to => { if (dirty) await save(p); try { const r = await api("POST", `/api/positionen/${p.id}/uebertragen`, { to: to.map(s => s.id) }); toast(`Kalkulation auf ${r.count} Positionen übertragen.`); await loadProject(PROJ.id); vErfassung(p.id); } catch (e) { fail(e); } };
  $("#copySame").onclick = () => copy(same);
  $("#copyAll").onclick = () => confirmDlg(`Kalkulation von Pos. ${p.pos} auf alle ${sib.length - 1} weiteren Positionen vom Typ ${p.typ} übertragen? Auch Positionen mit anderen Massen werden überschrieben.`, "Übertragen", () => copy(sib.filter(s => s.id !== p.id)));
  upd(); refreshErf = upd;
  function changed() { dirty = true; const s = $("#saved"); s.textContent = "Ungespeicherte Änderungen …"; s.classList.add("dirty"); upd(); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(p), 900); }
  function upd() {
    const c = calcP(p);
    $("#f-area").textContent = c.area ? `${chf(c.area, 2)} m² · U ${chf(2 * (p.b + p.h), 2)} m` : "–";
    p.lines.forEach((l, i) => paintOvr(V, "l:" + i, l.ovr, Calc.lineCalc(l, p), 2));
    p.labor.forEach((x, i) => paintOvr(V, "a:" + i, x.ovr, Calc.hoursCalc(x), 3));
    $("#tmat").textContent = chf(c.mat, 2);
    const byG = {}; p.lines.forEach(l => byG[l.g] = (byG[l.g] || 0) + Calc.lineTotal(l, p));
    const segs = Object.entries(byG).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), tot = c.hk || 1;
    const ref = p.ep_ref != null ? (Math.abs(c.ep - p.ep_ref) < 1 ? `<span class="pill good">✓ wie Excel</span>` : `<span class="pill warn">Excel ${chf(p.ep_ref)}</span>`) : "";
    const O = p.ovr || {};
    const prow = (k, label, v, calcd, cls, dec) => { const o = O[k], on = Calc.has(o);
      return `<div class="l ${cls}${on ? " ovr" : ""}" ${on ? `title="${esc(ovrTip(o, chf(calcd, dec)))}"` : ""}><span>${label}${on ? ` <span class="calcd">· berechnet ${chf(calcd, dec)}</span>` : ""}</span><span>${chf(v, dec)}${ro ? "" : ` <button class="ovrbtn" data-pk="${k}" aria-label="${esc(label)} von Hand setzen" title="Von Hand setzen">✎</button>${on ? `<button class="ovrbtn" data-pr="${k}" aria-label="${esc(label)} zurücksetzen" title="Zurück zum berechneten Wert">↺</button>` : ""}`}</span></div>`; };
    const nm = c.manuell;
    $("#wf").innerHTML = `<div class="spread" style="margin-bottom:8px"><h3>Preisaufbau</h3><div class="row" style="gap:6px">${nm ? `<span class="pill ovr">✎ ${nm} von Hand</span>` : ""}${ref}</div></div>
     <div class="bar" aria-hidden="true">${segs.map(([g, v]) => `<i style="width:${v / tot * 100}%;background:${GC[g] || "#888"}"></i>`).join("")}<i style="width:${c.lab / tot * 100}%;background:var(--fg)"></i></div>
     <div class="legend" style="margin:8px 0 10px">${segs.slice(0, 5).map(([g]) => `<span><span class="gdot" style="background:${GC[g] || "#888"}"></span>${esc(g)}</span>`).join("")}<span><span class="gdot" style="background:var(--fg)"></span>Arbeit</span></div>
     <div class="wf"><div class="l"><span>Material &amp; Fremdleistungen</span><span>${chf(c.mat, 2)}</span></div>
      ${LABOR.filter(l => c.hrs[l.k] > 0).map(l => `<div class="l ind"><span>${l.n} ${n3(c.hrs[l.k])} h × ${S().rates[l.k]}</span><span>${chf(c.hrs[l.k] * S().rates[l.k], 2)}</span></div>`).join("")}
      <div class="l"><span>Arbeit intern</span><span>${chf(c.lab, 2)}</span></div><div class="l sub"><span>Herstellkosten direkt</span><span>${chf(c.hk, 2)}</span></div>
      ${prow("transport", `+ Transport / Kran ${S().transport}%`, c.tr, c.calcd.tr, "ind", 2)}${prow("tb", `+ TB/AVOR Stufe ${p.tb} · ${S().tb[p.tb]}%`, c.tb, c.calcd.tb, "ind", 2)}
      <div class="l sub"><span>Selbstkosten</span><span>${chf(c.sk, 2)}</span></div>${prow("db", Calc.has(O.ep) ? "+ Deckungsbeitrag (aus fixem EP)" : `+ Deckungsbeitrag ${S().db}%`, c.db, c.calcd.db, "ind", 2)}
      ${(() => { const on = Calc.has(O.ep); return `<div class="ep${on ? " ovr" : ""}" ${on ? `title="${esc(ovrTip(O.ep, chf(c.ep_calc)))}"` : ""} style="${on ? "border-radius:6px;padding:6px 8px" : ""}"><span class="muted">EP pro Stück${on ? `<br><span class="calcd">berechnet ${chf(c.ep_calc)}</span>` : ""}</span><span><b>${chf(c.ep)}</b>${ro ? "" : ` <button class="ovrbtn" data-pk="ep" aria-label="EP von Hand setzen" title="Fixen EP setzen">✎</button>${on ? `<button class="ovrbtn" data-pr="ep" aria-label="EP zurücksetzen" title="Zurück zum berechneten EP">↺</button>` : ""}`}</span></div>`; })()}
      <div class="l"><span>CHF / m²</span><span>${c.area ? chf(c.ep / c.area, 2) : "–"}</span></div>
      <div class="l sub"><span>GP · ${n3(p.stk)} Stk.</span><span>${chf(c.gp)}</span></div></div>
      ${nm ? `<p class="hint"><span class="legend-ovr"><i></i>Gelb = von Hand eingegeben.</span> Fahre mit der Maus darüber für den berechneten Wert, wer und wann.</p>` : ""}`;
    if (ro) return;
    const names = { transport: "Transport / Kran", tb: "TB/AVOR", db: "Deckungsbeitrag", ep: "EP pro Stück (fixer Preis)" }, calcOf = { transport: c.calcd.tr, tb: c.calcd.tb, db: c.calcd.db, ep: c.ep_calc };
    $("#wf").querySelectorAll("[data-pk]").forEach(b => b.onclick = () => { const k = b.dataset.pk;
      ovrDlg(names[k], calcOf[k], O[k], (v, note) => { p.ovr = p.ovr || {}; p.ovr[k] = { v, note }; save(p, true); }); });
    $("#wf").querySelectorAll("[data-pr]").forEach(b => b.onclick = () => { delete p.ovr[b.dataset.pr]; save(p, true); });
  }
}
// Mengeneingabe: Formel bleibt gespeichert und rechnet bei neuen Massen mit.
function qty(v) { const s = String(v).trim().toLowerCase();
  if (s === "=m2") return { fx: "=m2", m: 0 };
  if (s === "=u") return { fx: "=U", m: 0 };
  return { fx: "", m: +s.replace(/'/g, "").replace(",", ".") || 0 }; }
// Feld, das gerechnet wird, aber von Hand überschrieben werden darf (Total Material, Stunden).
function ovrCell(kind, i, ro) {
  const k = kind + ":" + i;
  if (ro) return `<span data-ovv="${k}"></span>`;
  return `<div class="ovrcell"><input class="n" data-ov="${k}" inputmode="decimal" aria-label="${kind === "l" ? "Total" : "Stunden"}, Zahl eintippen ersetzt die Rechnung"><button class="ovrbtn" data-ovr="${k}" aria-label="Zurück zum berechneten Wert" title="Zurück zum berechneten Wert" hidden>↺</button></div>`;
}
function paintOvr(V, k, o, calcd, dec) {
  const on = Calc.has(o), fmt = v => dec === 3 ? n3(v) : chf(v, dec);
  const tip = on ? ovrTip(o, fmt(calcd)) : "Berechnet. Eine Zahl eintippen ersetzt die Rechnung.";
  const sp = V.querySelector(`[data-ovv="${k}"]`);
  if (sp) { sp.textContent = fmt(on ? o.v : calcd); sp.className = on ? "ovr" : ""; sp.title = tip; return; }
  const el = V.querySelector(`[data-ov="${k}"]`); if (!el) return;
  if (document.activeElement !== el) el.value = on ? String(o.v) : (dec === 3 ? +calcd.toFixed(3) : calcd.toFixed(2));
  el.classList.toggle("ovr", on); el.title = tip;
  el.nextElementSibling.hidden = !on;
}
function ovrTip(o, calcd) {
  return `Von Hand eingegeben${o.by ? " von " + o.by : ""}${o.at ? ", " + when(o.at) : ""}. Berechnet wäre ${calcd}.${o.note ? " Notiz: " + o.note : ""}`;
}
function ovrDlg(name, calcd, cur, ok) {
  const d = $("#dlg"), on = Calc.has(cur);
  d.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:14px;min-width:min(360px,80vw)"><h3>${esc(name)} von Hand setzen</h3>
   <p class="muted" style="margin:0">Berechnet: <b class="mono">${chf(calcd, 2)}</b>. Der eingetippte Wert ersetzt die Rechnung und wird gelb markiert. Er bleibt, bis du ihn zurücksetzt.</p>
   <div class="field"><label for="ov-v">Wert CHF</label><input class="n" id="ov-v" inputmode="decimal" value="${on ? cur.v : ""}" required></div>
   <div class="field"><label for="ov-n">Begründung (empfohlen)</label><input id="ov-n" value="${esc(cur?.note || "")}" placeholder="z. B. Field Test ohne Zuschläge"></div>
   <div class="row"><button class="btn primary" value="ok">Übernehmen</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  d.onclose = () => { d.onclose = null; if (d.returnValue !== "ok") return; const v = +$("#ov-v").value.replace(/'/g, "").replace(",", ".");
    if (!isNaN(v)) ok(v, $("#ov-n").value.trim()); };
  d.showModal(); setTimeout(() => $("#ov-v").select(), 0);
}
async function save(p, rerender) {
  clearTimeout(saveTimer);
  try {
    const out = await api("PUT", `/api/positionen/${p.id}`, p);
    Object.assign(p, out); dirty = false;
    const s = $("#saved"); if (s) { s.textContent = "Gespeichert " + when(out.updated_at); s.classList.remove("dirty"); }
    if (rerender) vErfassung(p.id); else if (EDIT === p && refreshErf && !dirty) refreshErf(); // Wer/Wann der Handeingaben nachführen
  } catch (e) {
    if (e.status === 409) { const c = $("#conflict"); if (c) c.innerHTML = `<div class="notice bad"><b>Nicht gespeichert:</b> ${esc(e.message)} <button class="btn small" id="reload">Neu laden</button></div>`;
      $("#reload").onclick = async () => { dirty = false; await loadProject(PROJ.id); vErfassung(p.id); }; }
    else fail(e);
  }
}
function confirmDlg(text, label, ok) {
  const d = $("#dlg"); d.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:14px"><p>${esc(text)}</p><div class="row"><button class="btn primary" value="ok">${esc(label)}</button><button class="btn" value="no">Abbrechen</button></div></form>`;
  d.onclose = () => { if (d.returnValue === "ok") ok(); d.onclose = null; }; d.showModal();
}

/* ---------- Abschluss ---------- */
async function vAbschluss(dbi) {
  const V = shell("abschluss"); V.innerHTML = projHeader() + `<p class="muted">Rechne …</p>`;
  const s = S(), DBs = s.detailbudgets || [], D = dbi != null && dbi !== "" ? DBs[+dbi] : null;
  const ro = (!canEdit() || D) ? "disabled" : "";
  const { total: T } = await api("GET", `/api/projekte/${PROJ.id}/total` + (D ? `?ids=${D.ids.join(",") || "0"}` : ""));
  const dbBar = `<div class="card" style="display:flex;flex-direction:column;gap:10px"><div class="spread"><div class="eyebrow">Budget für</div><div class="row"><button class="btn small" id="prt" title="Druckt das gewählte Budget. Im Druckfenster «Als PDF speichern» wählen für eine PDF-Datei.">Drucken / PDF</button>${canEdit() ? `${D ? `<a class="btn small" href="#/p/${PROJ.id}/detailbudget/${dbi}">Auswahl ändern</a><button class="btn small ghost" id="dbDel">Löschen</button>` : ""}<a class="btn small primary" href="#/p/${PROJ.id}/detailbudget/neu">+ Detailbudget</a>` : ""}</div></div>
    <div class="chips"><a class="chip" href="#/p/${PROJ.id}/abschluss" aria-pressed="${!D}">Ganzes Projekt</a>${DBs.map((d, i) => `<a class="chip" href="#/p/${PROJ.id}/abschluss/${i}" aria-pressed="${D === d}">${esc(d.name)} · ${(d.produkt || d.zeile) && !d.name.includes(prodName({ produkt: d.produkt, zeile: d.zeile })) ? esc(prodName({ produkt: d.produkt, zeile: d.zeile })) + " · " : ""}${d.ids.length} Pos.</a>`).join("")}</div>
    ${D ? `<p class="hint" style="margin:0">Detailbudget «${esc(D.name)}»: ${d_count(D)} Positionen${D.note ? " · " + esc(D.note) : ""}. Konditionen wie im ganzen Projekt, ohne Projekt-Zuschläge und Pauschalabzug.</p>` : ""}</div>`;
  const rows = GROUPS.map(g => ({ ...g, v: T.by_group[g.k] || 0 })).filter(g => g.v);
  const max = Math.max(1, ...rows.map(g => g.v), ...Object.values(T.arbeit_chf));
  const pct = v => T.netto ? (v / T.netto * 100).toFixed(1) + "%" : "";
  const line = (l, v, c) => `<tr><td>${l}</td><td class="n">${chf(v)}</td><td class="n">${pct(v)}</td><td style="width:30%"><div class="bar" style="height:8px"><i style="width:${Math.max(0, v / max * 100)}%;background:${c}"></i></div></td></tr>`;
  const matFremd = rows.reduce((a, g) => a + g.v, 0) + T.zuschlaege + T.transport + T.finanz;
  const f = (k, label, step, cls) => `<div class="field"><label for="s-${k}">${label}</label><input class="n ${cls || ""}" id="s-${k}" type="number" step="${step || 0.1}" value="${s[k]}" ${ro}></div>`;
  V.innerHTML = projHeader() + dbBar + (D && (D.produkt || D.zeile) ? einkaufCard(D) : "") + `<div class="erf"><div style="display:flex;flex-direction:column;gap:16px;min-width:0">
   <section class="card"><h3 style="margin-bottom:12px">${D ? `Detailbudget «${esc(D.name)}»` : "Budget-Kontrolle"} · Kosten nach Konto</h3><div class="tbl-wrap"><table><thead><tr><th>Konto</th><th class="n">CHF</th><th class="n">% Netto</th><th></th></tr></thead><tbody>
    ${rows.map(g => line(`<span class="gdot" style="background:${g.c}"></span>${g.konto}`, g.v, g.c)).join("")}
    ${(D ? [] : s.zuschlaege || []).map(z => line(`<span class="ovr" title="${esc(ovrTip({ by: z.by, at: z.at, note: z.note }, "0"))}">✎ Zuschlag: ${esc(z.t)}</span>`, z.v, "var(--ovr-line)")).join("")}
    ${line("36150+36300 Transport / Kran", T.transport, "var(--muted)")}${line(`36900 Betrieb + Finanzkosten ${s.finanz}%`, T.finanz, "var(--muted)")}
    <tr><td><b>1) Material + Fremdaufwand</b></td><td class="n"><b>${chf(matFremd)}</b></td><td class="n">${pct(matFremd)}</td><td></td></tr>
    ${LABOR.map(l => line(`${l.n} · ${chf(T.hours[l.k] || 0)} h × ${s.rates[l.k]}`, T.arbeit_chf[l.k] || 0, "var(--fg)")).join("")}
    ${line(`TB / AVOR · ${chf(T.tb / (s.rates.tb || 1))} h × ${s.rates.tb}`, T.tb, "var(--accent)")}</tbody>
    <tfoot><tr><td>Total direkte Kosten</td><td class="n">${chf(T.direkt)}</td><td class="n">${pct(T.direkt)}</td><td></td></tr>
    <tr><td>Deckungsbeitrag (Netto − direkte Kosten)</td><td class="n" style="color:${T.db_chf < 0 ? "var(--bad)" : "var(--good)"}">${chf(T.db_chf)}</td><td class="n">${T.db_pct.toFixed(1)}%</td><td></td></tr></tfoot></table></div>
    ${T.db_chf < 0 ? `<div class="notice bad" style="margin-top:12px"><b>Achtung:</b> Kalkuliert sind ${s.db}% Deckungsbeitrag. Nach den Abzügen bleibt ein negativer DB von CHF ${chf(T.db_chf)}.</div>` : ""}</section>
   ${D ? "" : `<section class="card"><div class="sec-h"><h3>Manuelle Zuschläge (Budget)</h3>${ro ? "" : `<button class="btn small" id="addZ">+ Zuschlag</button>`}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Bezeichnung</th><th class="n">CHF</th><th>Begründung</th><th>Wer / wann</th><th></th></tr></thead><tbody>${(s.zuschlaege || []).map((z, i) => `<tr><td><input data-z="${i}" data-f="t" value="${esc(z.t)}" aria-label="Bezeichnung" ${ro}></td><td><input class="n ovr" data-z="${i}" data-f="v" type="number" step="any" value="${z.v}" aria-label="Betrag" ${ro}></td><td><input data-z="${i}" data-f="note" value="${esc(z.note || "")}" aria-label="Begründung" placeholder="Wofür?" ${ro}></td><td class="muted" style="font-size:.8rem;white-space:nowrap">${esc(z.by || "")}${z.at ? "<br>" + when(z.at) : ""}</td><td>${ro ? "" : `<button class="btn ghost small" data-dz="${i}" aria-label="Zuschlag löschen">✕</button>`}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Keine. Hier kommen Kosten hin, die keiner Position gehören, z. B. Werkzeugkosten.</td></tr>`}</tbody></table></div></section>`}</div>
   <aside class="aside"><section class="card"><h3 style="margin-bottom:10px">Offertsumme</h3>
    <div class="fields" style="margin-bottom:12px">${f("rabatt", "Rabatt %")}${D ? "" : f("abzug_rabatt", "Abzug nach Rabatt CHF", 1, s.abzug_rabatt ? "ovr" : "")}${f("skonto", "Skonto %")}${f("bauabzug", "Bauabzüge %", 0.0001)}${D ? "" : f("pauschalabzug", "Abzug CHF", 1, s.pauschalabzug ? "ovr" : "")}${f("mwst", "MWST %")}</div>
    <div class="wf"><div class="l"><span>Brutto</span><span>${chf(T.brutto, 2)}</span></div><div class="l ind"><span>− Rabatt ${s.rabatt}%</span><span>${chf(T.rabatt, 2)}</span></div>
     ${!D && T.abzug_rabatt ? `<div class="l ind ovr" ${s.abzug_rabatt_note ? `title="${esc(s.abzug_rabatt_note)}"` : ""}><span>− Abzug nach Rabatt${s.abzug_rabatt_note ? ` <span class="calcd">· ${esc(s.abzug_rabatt_note)}</span>` : ""}</span><span>${chf(T.abzug_rabatt, 2)}</span></div>` : ""}
     <div class="l ind"><span>− Skonto ${s.skonto}%</span><span>${chf(T.skonto, 2)}</span></div><div class="l ind"><span>− Bauabzüge ${n3(s.bauabzug)}%</span><span>${chf(T.bauabzug, 2)}</span></div>
     ${D ? "" : `<div class="l ind${T.pauschalabzug ? " ovr" : ""}" ${s.pauschalabzug_note ? `title="${esc(s.pauschalabzug_note)}"` : ""}><span>− Abzug pauschal${s.pauschalabzug_note ? ` <span class="calcd">· ${esc(s.pauschalabzug_note)}</span>` : ""}</span><span>${chf(T.pauschalabzug, 2)}</span></div>`}<div class="l sub"><span>Netto exkl. MWST</span><span>${chf(T.netto, 2)}</span></div>
     <div class="l ind"><span>+ MWST ${s.mwst}%</span><span>${chf(T.mwst, 2)}</span></div><div class="ep"><span class="muted">Netto inkl. MWST</span><b style="font-size:1.6rem">${chf(T.inkl, 2)}</b></div></div></section></aside></div>${D ? "" : manList(T)}`;
  V.querySelectorAll("[data-goto]").forEach(tr => tr.onclick = () => location.hash = `#/p/${PROJ.id}/erfassung/${tr.dataset.goto}`);
  $("#prt").onclick = () => printBudget(D, T);
  if (D && $("#dbDel")) $("#dbDel").onclick = () => confirmDlg(`Detailbudget «${D.name}» löschen? Die Positionen bleiben unverändert.`, "Löschen", async () => { DBs.splice(+dbi, 1); await saveProject(); location.hash = `#/p/${PROJ.id}/abschluss`; });
  if (ro) return;
  ["rabatt", "abzug_rabatt", "skonto", "bauabzug", "pauschalabzug", "mwst"].forEach(k => $("#s-" + k) && ($("#s-" + k).onchange = e => { s[k] = +e.target.value; if (k === "pauschalabzug" && !s[k]) delete s.pauschalabzug_note; if (k === "abzug_rabatt" && !s[k]) delete s.abzug_rabatt_note; saveProject().then(vAbschluss); }));
  V.querySelectorAll("[data-z]").forEach(el => el.onchange = () => { const z = s.zuschlaege[+el.dataset.z]; z[el.dataset.f] = el.dataset.f === "v" ? +el.value : el.value; delete z.by; delete z.at; saveProject().then(vAbschluss); });
  V.querySelectorAll("[data-dz]").forEach(b => b.onclick = () => { s.zuschlaege.splice(+b.dataset.dz, 1); saveProject().then(vAbschluss); });
  $("#addZ").onclick = () => { s.zuschlaege = s.zuschlaege || []; s.zuschlaege.push({ t: "Neuer Zuschlag", v: 0 }); saveProject().then(vAbschluss); };
}
// Übersicht aller von Hand eingegebenen Zahlen im Projekt, mit Wirkung aufs Brutto.
function manList(T) {
  const rows = [], gpOf = p => calcP(p).gp;
  POS.forEach(p => {
    const base = gpOf(p), c = calcP(p), O = p.ovr || {};
    const eff = mut => { const q = JSON.parse(JSON.stringify(p)); mut(q); return base - gpOf(q); };
    const add = (was, calcd, o, mut, dec) => rows.push({ p, was, calcd, o, w: eff(mut), dec });
    const lab = { transport: "Transport / Kran", tb: "TB/AVOR", db: "Deckungsbeitrag", ep: "EP fix" };
    for (const k of ["ep", "transport", "tb", "db"]) if (Calc.has(O[k])) add(lab[k], k === "ep" ? c.ep_calc : c.calcd[k === "transport" ? "tr" : k], O[k], q => delete q.ovr[k], 2);
    p.lines.forEach((l, i) => Calc.has(l.ovr) && add(`Total «${l.t || l.g}»`, Calc.lineCalc(l, p), l.ovr, q => delete q.lines[i].ovr, 2));
    p.labor.forEach((x, i) => Calc.has(x.ovr) && add(`Stunden «${x.t || x.k}»`, Calc.hoursCalc(x), x.ovr, q => delete q.labor[i].ovr, 3));
  });
  const s = S(), zs = s.zuschlaege || [], zsum = zs.reduce((a, z) => a + (+z.v || 0), 0);
  const fmt = (v, d) => d === 3 ? n3(v) + " h" : chf(v, 2);
  const n = rows.length + zs.length + (s.pauschalabzug ? 1 : 0) + (s.abzug_rabatt ? 1 : 0);
  if (!n) return `<section class="card"><div class="sec-h"><h3>Von Hand eingegebene Zahlen</h3><span class="pill good">keine</span></div><p class="hint" style="margin:0">Alle Zahlen sind berechnet.</p></section>`;
  return `<section class="card"><div class="sec-h"><h3>Von Hand eingegebene Zahlen</h3><span class="pill ovr">✎ ${n}</span></div>
   <p class="hint" style="margin:0 0 10px">Diese Zahlen sind eingetippt statt berechnet und überall <span class="ovr">gelb</span> markiert. Wirkung = Unterschied zum berechneten Wert im Brutto (Positionen) bzw. in den Kosten (Zuschläge) und im Netto (Abzug).</p>
   <div class="tbl-wrap"><table><thead><tr><th>Pos.</th><th>Was</th><th class="n">Berechnet</th><th class="n">Von Hand</th><th class="n">Wirkung CHF</th><th>Wer / wann</th><th>Begründung</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="click" data-goto="${r.p.id}"><td class="mono">${esc(r.p.pos)}</td><td>${esc(r.was)}</td><td class="n muted">${fmt(r.calcd, r.dec)}</td><td class="n"><span class="ovr">${fmt(r.o.v, r.dec)}</span></td><td class="n">${chf(r.w)}</td><td class="muted" style="font-size:.8rem;white-space:nowrap">${esc(r.o.by || "")}${r.o.at ? "<br>" + when(r.o.at) : ""}</td><td style="font-size:.85rem">${esc(r.o.note || "")}</td></tr>`).join("")}
    ${zs.map(z => `<tr><td class="muted">Budget</td><td>Zuschlag «${esc(z.t)}»</td><td class="n muted">0.00</td><td class="n"><span class="ovr">${chf(z.v, 2)}</span></td><td class="n">${chf(z.v)}</td><td class="muted" style="font-size:.8rem;white-space:nowrap">${esc(z.by || "")}${z.at ? "<br>" + when(z.at) : ""}</td><td style="font-size:.85rem">${esc(z.note || "")}</td></tr>`).join("")}
    ${s.abzug_rabatt ? `<tr><td class="muted">Budget</td><td>Abzug nach Rabatt</td><td class="n muted">0.00</td><td class="n"><span class="ovr">${chf(s.abzug_rabatt, 2)}</span></td><td class="n">${chf(-s.abzug_rabatt)}</td><td></td><td style="font-size:.85rem">${esc(s.abzug_rabatt_note || "")}</td></tr>` : ""}
    ${s.pauschalabzug ? `<tr><td class="muted">Budget</td><td>Abzug pauschal</td><td class="n muted">0.00</td><td class="n"><span class="ovr">${chf(s.pauschalabzug, 2)}</span></td><td class="n">${chf(-s.pauschalabzug)}</td><td></td><td style="font-size:.85rem">${esc(s.pauschalabzug_note || "")}</td></tr>` : ""}</tbody>
    <tfoot><tr><td colspan="4">Wirkung Positionen aufs Brutto</td><td class="n">${chf(T.manuell_wirkung ?? rows.reduce((a, r) => a + r.w, 0))}</td><td colspan="2"></td></tr>${zs.length ? `<tr><td colspan="4">Zuschläge in den Kosten</td><td class="n">${chf(zsum)}</td><td colspan="2"></td></tr>` : ""}</tfoot></table></div></section>`;
}
function d_count(D) { const have = new Set(POS.map(p => p.id)); return D.ids.filter(id => have.has(id)).length; }
// Detailbudget zusammenstellen: Filter setzen, «alle gefilterten» übernehmen, einzelne Positionen an- oder abwählen.
function vDetail(dbi) {
  const V = shell("abschluss"), s = S(); s.detailbudgets = s.detailbudgets || [];
  const isNew = dbi === "neu", D = isNew ? { name: "", ids: [], note: "" } : { ...s.detailbudgets[+dbi], ids: [...s.detailbudgets[+dbi].ids] };
  const sel = new Set(D.ids), F = { q: "", edv: "", haus: "Alle", fas: "Alle", grp: "Alle", typ: "Alle", prod: D.produkt || "Alle", zeile: D.zeile || "" };
  const prods = ["Alle", ...GROUPS.map(g => g.k).filter(k => POS.some(p => p.lines.some(l => l.g === k)))];
  const P = () => ({ produkt: F.prod === "Alle" ? "" : F.prod, zeile: F.zeile.trim() }), hasP = () => { const x = P(); return !!(x.produkt || x.zeile); };
  const hs = ["Alle", ...[...new Set(POS.map(p => ortParts(p.ort).haus))].sort()];
  const grps = ["Alle", ...new Set(POS.map(p => shortGrp(p.grp)))], typs = ["Alle", ...new Set(POS.map(p => p.typ || "ohne Typ"))];
  const opt = (arr, cur, all) => arr.map(x => `<option value="${esc(x)}" ${x === cur ? "selected" : ""}>${esc(x === "Alle" ? all : x)}</option>`).join("");
  V.innerHTML = projHeader() + `<div class="card" style="display:flex;flex-direction:column;gap:14px">
    <div class="spread"><h3>${isNew ? "Neues Detailbudget" : "Detailbudget bearbeiten"}</h3><div class="row"><a class="btn" href="#/p/${PROJ.id}/abschluss${isNew ? "" : "/" + dbi}">Abbrechen</a><button class="btn primary" id="dbSave">Speichern</button></div></div>
    <div class="fields"><div class="field wide"><label for="db-name">Name</label><input id="db-name" value="${esc(D.name)}" placeholder="z. B. Haus A, Etappe 1, Fassade Süd"></div></div>
    <div class="eyebrow">1. Produkt (optional) · für Einkaufs-Zielpreise</div>
    <div class="filters"><select id="db-p" aria-label="Produkt / Materialgruppe">${opt(prods, F.prod, "Alle Produkte (ganzes Budget)")}</select>
     <input type="search" id="db-z" list="db-zl" value="${esc(F.zeile)}" placeholder="Bezeichnung enthält, z. B. Dichtung, Schraube" aria-label="Bezeichnung enthält"><datalist id="db-zl"></datalist></div>
    <p class="hint" style="margin:-6px 0 0">Mit Produkt zählen nur dessen Materialkosten (Menge × EP × Faktor), z. B. alles Glas oder die Oberfläche nur der Türen. Das ergibt den Zielpreis für die Anfrage beim Lieferanten.</p>
    <div class="eyebrow">2. Positionen filtern</div>
    <div class="filters"><input type="search" id="db-q" placeholder="Suche: Pos., Typ, Beschrieb …" aria-label="Positionen suchen">
     ${POS.some(p => p.edv) ? `<input type="search" id="db-e" placeholder="EDV-Nr. wie im Excel, z. B. 15-20, 30-35" aria-label="EDV-Nummern von bis" style="min-width:250px">` : ""}
     <select id="db-h" aria-label="Haus">${opt(hs, F.haus, "Alle Häuser")}</select>
     <select id="db-f" aria-label="Fassade">${opt(["Alle", "Nord", "Ost", "Süd", "West"], F.fas, "Alle Fassaden")}</select>
     <select id="db-g" aria-label="Gruppe">${opt(grps, F.grp, "Alle Gruppen")}</select>
     <select id="db-t" aria-label="Typ">${opt(typs, F.typ, "Alle Typen")}</select></div>
    <div class="eyebrow">3. Übernehmen</div>
    <div class="row"><button class="btn" id="db-add">Alle gefilterten hinzufügen</button><button class="btn" id="db-rem">Alle gefilterten entfernen</button><button class="btn ghost" id="db-clr">Auswahl leeren</button></div>
    <div id="db-sum" class="spread" style="background:var(--accent-soft);border-radius:12px;padding:10px 14px"></div></div>
   <div id="db-list"></div>`;
  const filtered = () => { const q = F.q.trim().toLowerCase(); return POS.filter(p => { const o = ortParts(p.ort);
    return (!hasP() || prodOf(p, P()).chf) && edvOk(p) && (F.haus === "Alle" || o.haus === F.haus) && (F.fas === "Alle" || o.fas === F.fas) && (F.grp === "Alle" || shortGrp(p.grp) === F.grp) && (F.typ === "Alle" || (p.typ || "ohne Typ") === F.typ)
      && (!q || (p.pos + " " + p.typ + " " + p.typtitle + " " + p.text + " " + p.ort).toLowerCase().includes(q)); }); };
  const edvR = () => F.edv.split(/[,;\s]+/).map(x => x.match(/^(\d+)(?:-(\d+))?$/)).filter(Boolean).map(m => [+m[1], +(m[2] || m[1])]);
  const edvOk = p => { const R = edvR(); return !R.length || R.some(([a, b]) => p.edv >= a && p.edv <= b); };
  const desc = () => [F.edv.trim() && "EDV " + F.edv.trim(), P().produkt, P().zeile && "«" + P().zeile + "»", F.haus !== "Alle" && F.haus, F.fas !== "Alle" && "Fassade " + F.fas, F.grp !== "Alle" && F.grp, F.typ !== "Alle" && "Typ " + F.typ, F.q && "«" + F.q + "»"].filter(Boolean).join(", ");
  function sum() { const L = POS.filter(p => sel.has(p.id)), gp = L.reduce((a, p) => a + calcP(p).gp, 0);
    if (hasP()) { const x = prodSum(L, P()); $("#db-sum").innerHTML = `<span><b>${L.length}</b> Positionen gewählt · Menge ${n3(x.qty)}</span><b>Zielpreis Einkauf ${esc(prodName(P()))} CHF ${chf(x.chf)}</b>`; return; }
    $("#db-sum").innerHTML = `<span><b>${L.length}</b> Positionen gewählt · ${chf(L.reduce((a, p) => a + calcP(p).m2, 0))} m²</span><b>Brutto CHF ${chf(gp)}</b>`; }
  function zl() { const c = {}; POS.forEach(p => p.lines.forEach(l => { if ((F.prod === "Alle" || l.g === F.prod) && l.t) c[l.t] = (c[l.t] || 0) + 1; }));
    $("#db-zl").innerHTML = Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t]) => `<option value="${esc(t)}">`).join(""); }
  const MAXROWS = 400; // grosse Projekte: Tabelle zeigt die ersten 400, «alle gefilterten» wirkt trotzdem auf alle
  function list() { const LA = filtered(), L = LA.slice(0, MAXROWS), all = LA.length && LA.every(p => sel.has(p.id));
    $("#db-list").innerHTML = `<div class="tbl-wrap"><table><thead><tr><th style="width:36px"><input type="checkbox" id="db-all" ${all ? "checked" : ""} aria-label="Alle gefilterten an- oder abwählen"></th>${POS.some(p => p.edv) ? "<th class=\"n\">EDV</th>" : ""}<th>Pos.</th><th>Typ</th><th>Beschrieb</th><th>Ort</th><th class="n">Stk.</th>${hasP() ? `<th class="n">Menge</th><th class="n">${esc(prodName(P()))} CHF</th>` : ""}<th class="n">GP CHF</th></tr></thead><tbody>${
      L.map(p => { const x = hasP() ? prodOf(p, P()) : null; return `<tr class="click" data-sel="${p.id}" style="${sel.has(p.id) ? "background:var(--accent-soft)" : ""}"><td><input type="checkbox" ${sel.has(p.id) ? "checked" : ""} aria-label="Pos. ${esc(p.pos)} wählen"></td>${POS.some(q => q.edv) ? `<td class="n muted">${p.edv || ""}</td>` : ""}<td class="mono">${esc(p.pos)}</td><td><b>${esc(p.typ)}</b></td><td>${esc(p.text)}</td><td class="muted">${esc(p.ort)}</td><td class="n">${n3(p.stk)}</td>${x ? `<td class="n">${n3(x.qty)}</td><td class="n"><b>${chf(x.chf)}</b></td>` : ""}<td class="n">${chf(calcP(p).gp)}</td></tr>`; }).join("") || `<tr><td colspan="9" class="muted">Keine Positionen für diesen Filter.</td></tr>`}</tbody></table></div>${LA.length > MAXROWS ? `<p class="hint">Angezeigt sind die ersten ${MAXROWS} von ${LA.length} gefilterten Positionen. «Alle gefilterten hinzufügen» nimmt alle ${LA.length}. Zum Anschauen den Filter enger setzen.</p>` : ""}`;
    $("#db-all").onchange = e => { LA.forEach(p => e.target.checked ? sel.add(p.id) : sel.delete(p.id)); list(); sum(); };
    V.querySelectorAll("[data-sel]").forEach(tr => tr.onclick = () => { const id = +tr.dataset.sel; sel.has(id) ? sel.delete(id) : sel.add(id); list(); sum(); }); }
  $("#db-q").oninput = e => { F.q = e.target.value; list(); };
  if ($("#db-e")) $("#db-e").oninput = e => { F.edv = e.target.value; list(); };
  $("#db-p").onchange = e => { F.prod = e.target.value; zl(); list(); sum(); };
  $("#db-z").oninput = e => { F.zeile = e.target.value; list(); sum(); };
  [["db-h", "haus"], ["db-f", "fas"], ["db-g", "grp"], ["db-t", "typ"]].forEach(([id, k]) => $("#" + id).onchange = e => { F[k] = e.target.value; list(); });
  $("#db-add").onclick = () => { filtered().forEach(p => sel.add(p.id)); if (!D.note && desc()) D.note = "Filter: " + desc(); if (!$("#db-name").value && desc()) $("#db-name").value = desc(); list(); sum(); };
  $("#db-rem").onclick = () => { filtered().forEach(p => sel.delete(p.id)); list(); sum(); };
  $("#db-clr").onclick = () => { sel.clear(); list(); sum(); };
  $("#dbSave").onclick = async () => { const name = $("#db-name").value.trim(); if (!name) { toast("Bitte einen Namen eingeben."); $("#db-name").focus(); return; }
    if (!sel.size) { toast("Bitte mindestens eine Position wählen."); return; }
    const out = { name, ids: POS.filter(p => sel.has(p.id)).map(p => p.id), note: D.note, ...P() };
    if (!out.produkt) delete out.produkt; if (!out.zeile) delete out.zeile;
    let idx; if (isNew) { s.detailbudgets.push(out); idx = s.detailbudgets.length - 1; } else { s.detailbudgets[+dbi] = out; idx = +dbi; }
    await saveProject(); location.hash = `#/p/${PROJ.id}/abschluss/${idx}`; };
  zl(); list(); sum();
}
// Einkauf: Materialkosten einer Baugruppe (Materialgruppe und/oder Bezeichnung) je Position, inkl. Stückzahl.
const prodMatch = (l, P) => (!P.produkt || l.g === P.produkt) && (!P.zeile || (l.t || "").toLowerCase().includes(P.zeile.toLowerCase()));
const prodName = P => [P.produkt, P.zeile && "«" + P.zeile + "»"].filter(Boolean).join(" ") || "Material";
function prodOf(p, P) { let chf = 0, qty = 0; const st = +p.stk || 0;
  p.lines.forEach(l => { if (prodMatch(l, P)) { chf += Calc.lineTotal(l, p) * st; qty += Calc.qty(l, p) * st; } }); return { chf, qty }; }
function prodSum(L, P) { return L.reduce((a, p) => { const x = prodOf(p, P); a.chf += x.chf; a.qty += x.qty; return a; }, { chf: 0, qty: 0 }); }
// Karte im Abschluss: Zielpreis Einkauf, aufgeteilt nach Bezeichnung, mit Excel-Liste für die Lieferantenanfrage.
function einkaufData(D) {
  const P = { produkt: D.produkt || "", zeile: D.zeile || "" }, ids = new Set(D.ids), L = POS.filter(p => ids.has(p.id)), T = prodSum(L, P);
  const by = {}; L.forEach(p => p.lines.forEach(l => { if (!prodMatch(l, P)) return; const k = !l.t || l.t === l.g ? l.g : l.g + " · " + l.t, st = +p.stk || 0;
    const b = by[k] = by[k] || { k, n: 0, qty: 0, chf: 0 }; b.n++; b.qty += Calc.qty(l, p) * st; b.chf += Calc.lineTotal(l, p) * st; }));
  return { P, L, T, rows: Object.values(by).sort((a, b) => b.chf - a.chf) };
}
function einkaufCard(D) {
  const { P, L, T, rows } = einkaufData(D);
  const q = new URLSearchParams({ g: P.produkt, t: P.zeile, ids: D.ids.join(",") });
  return `<section class="card" style="border:2px solid var(--accent)"><div class="spread"><div><div class="eyebrow">Zielpreis Einkauf</div><h3>${esc(prodName(P))}</h3></div>
    <div style="text-align:right"><b style="font-size:1.8rem">CHF ${chf(T.chf)}</b><div class="muted" style="font-size:.85rem">${rows.length === 1 && T.qty ? `Menge ${n3(T.qty)} · Ø CHF ${chf(T.chf / T.qty, 2)} pro Einheit` : `${rows.length} Bezeichnungen · ${L.length} Positionen`}</div></div></div>
    <div class="tbl-wrap" style="margin-top:10px"><table><thead><tr><th>Bezeichnung</th><th class="n">Zeilen</th><th class="n">Menge</th><th class="n">Ø EP</th><th class="n">CHF</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.k)}</td><td class="n">${r.n}</td><td class="n">${n3(r.qty)}</td><td class="n">${r.qty ? chf(r.chf / r.qty, 2) : ""}</td><td class="n">${chf(r.chf)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Keine passenden Materialzeilen.</td></tr>`}</tbody></table></div>
    <div class="row" style="margin-top:12px"><a class="btn primary" href="/api/projekte/${PROJ.id}/einkauf.xlsx?${q}" download>Excel für Lieferantenanfrage</a>
    <span class="hint" style="margin:0">Blatt «Anfrage» ohne Preise zum Versenden, Blatt «Zielpreis intern» mit den kalkulierten Preisen je Position.</span></div></section>`;
}
/* ---------- Drucken / PDF ---------- */
// Baut ein schlichtes A4-Dokument in #print und öffnet das Druckfenster des Browsers.
// Dort wählt man den Drucker oder «Als PDF speichern».
async function printBudget(D, T) {
  try { await people(); } catch (e) { /* Name des PL fehlt dann im Ausdruck */ }
  const s = S(), p = PROJ, h = p.head || {};
  const rows = GROUPS.map(g => ({ ...g, v: T.by_group[g.k] || 0 })).filter(g => g.v);
  const pct = v => T.netto ? (v / T.netto * 100).toFixed(1) + " %" : "";
  const tr = (l, v, cls) => `<tr${cls ? ` class="${cls}"` : ""}><td>${l}</td><td class="n">${chf(v)}</td><td class="n">${pct(v)}</td></tr>`;
  const matFremd = rows.reduce((a, g) => a + g.v, 0) + T.zuschlaege + T.transport + T.finanz;
  const zs = D ? [] : (s.zuschlaege || []);
  const title = D ? `Detailbudget «${D.name}»` : "Budget";
  const meta = [["Projekt", p.name], ["Kalk-Nr.", p.kalk_nr], ["Ort", p.ort], ["Bauherr", h.bauherr], ["BKP", [h.bkp, h.bkp_text].filter(Boolean).join(" ")],
    ["Projektleiter", personName(p.pl)], ["Stand", new Date().toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" })], ["Gedruckt von", ME.name]].filter(r => r[1]);
  let html = `<header class="pr-head"><img src="logo.png" alt="FAHRNI façade systems"><div><div class="pr-eyebrow">Fahrni Kalkulation · Status ${esc(STATUS[p.status] || "")}</div><h1>${esc(title)}</h1></div></header>
   <table class="pr-meta">${meta.map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join("")}</table>
   ${D ? `<p class="pr-note">${d_count(D)} Positionen${D.note ? " · " + esc(D.note) : ""}. Konditionen wie im ganzen Projekt, ohne Projekt-Zuschläge und Pauschalabzug.</p>` : ""}
   <h2>Offertsumme</h2><table class="pr-t pr-sum"><tbody>
    <tr><td>Brutto exkl. MWST</td><td class="n">${chf(T.brutto, 2)}</td></tr>
    <tr class="ind"><td>− Rabatt ${s.rabatt} %</td><td class="n">${chf(T.rabatt, 2)}</td></tr>
    ${!D && T.abzug_rabatt ? `<tr class="ind ovr"><td>− Abzug nach Rabatt${s.abzug_rabatt_note ? " · " + esc(s.abzug_rabatt_note) : ""}</td><td class="n">${chf(T.abzug_rabatt, 2)}</td></tr>` : ""}
    <tr class="ind"><td>− Skonto ${s.skonto} %</td><td class="n">${chf(T.skonto, 2)}</td></tr>
    <tr class="ind"><td>− Bauabzüge ${n3(s.bauabzug)} %</td><td class="n">${chf(T.bauabzug, 2)}</td></tr>
    ${D ? "" : `<tr class="ind${T.pauschalabzug ? " ovr" : ""}"><td>− Abzug pauschal${s.pauschalabzug_note ? " · " + esc(s.pauschalabzug_note) : ""}</td><td class="n">${chf(T.pauschalabzug, 2)}</td></tr>`}
    <tr class="sub"><td>Netto exkl. MWST</td><td class="n">${chf(T.netto, 2)}</td></tr>
    <tr class="ind"><td>+ MWST ${s.mwst} %</td><td class="n">${chf(T.mwst, 2)}</td></tr>
    <tr class="tot"><td>Netto inkl. MWST</td><td class="n">${chf(T.inkl, 2)}</td></tr></tbody></table>
   <h2>Kosten nach Konto</h2><table class="pr-t"><thead><tr><th>Konto</th><th class="n">CHF</th><th class="n">% Netto</th></tr></thead><tbody>
    ${rows.map(g => tr(esc(g.konto), g.v)).join("")}
    ${zs.map(z => tr(`✎ Zuschlag: ${esc(z.t)}${z.note ? " · " + esc(z.note) : ""}`, z.v, "ovr")).join("")}
    ${tr("36150+36300 Transport / Kran", T.transport)}${tr(`36900 Betrieb + Finanzkosten ${s.finanz} %`, T.finanz)}
    ${tr("<b>1) Material + Fremdaufwand</b>", matFremd, "sub")}
    ${LABOR.map(l => tr(`${l.n} · ${chf(T.hours[l.k] || 0)} h × ${s.rates[l.k]}`, T.arbeit_chf[l.k] || 0)).join("")}
    ${tr(`TB / AVOR · ${chf(T.tb / (s.rates.tb || 1))} h × ${s.rates.tb}`, T.tb)}
    ${tr("Total direkte Kosten", T.direkt, "ft")}<tr class="ft${T.db_chf < 0 ? " bad" : ""}"><td>Deckungsbeitrag (Netto − direkte Kosten)</td><td class="n">${chf(T.db_chf)}</td><td class="n">${T.db_pct.toFixed(1)} %</td></tr></tbody></table>
   ${T.db_chf < 0 ? `<p class="pr-warn">Achtung: Kalkuliert sind ${s.db} % Deckungsbeitrag. Nach den Abzügen bleibt ein negativer DB von CHF ${chf(T.db_chf)}.</p>` : ""}`;
  if (D && (D.produkt || D.zeile)) {
    const E = einkaufData(D);
    html += `<h2>Zielpreis Einkauf · ${esc(prodName(E.P))}</h2><table class="pr-t"><thead><tr><th>Bezeichnung</th><th class="n">Zeilen</th><th class="n">Menge</th><th class="n">Ø EP</th><th class="n">CHF</th></tr></thead><tbody>
     ${E.rows.map(r => `<tr><td>${esc(r.k)}</td><td class="n">${r.n}</td><td class="n">${n3(r.qty)}</td><td class="n">${r.qty ? chf(r.chf / r.qty, 2) : ""}</td><td class="n">${chf(r.chf)}</td></tr>`).join("")}
     <tr class="ft"><td>Total</td><td></td><td class="n">${E.rows.length === 1 ? n3(E.T.qty) : ""}</td><td></td><td class="n">${chf(E.T.chf)}</td></tr></tbody></table>`;
  }
  if (D) {
    const ids = new Set(D.ids), L = POS.filter(q => ids.has(q.id));
    let sum = 0;
    html += `<h2 class="pr-break">Positionen im Detailbudget</h2><table class="pr-t pr-pos"><thead><tr><th>Pos.</th><th>Typ</th><th>Bezeichnung</th><th>Ort</th><th class="n">Stk.</th><th class="n">EP CHF</th><th class="n">GP CHF</th></tr></thead><tbody>
     ${L.map(q => { const c = calcP(q); sum += c.gp; return `<tr><td class="mono">${esc(q.pos)}</td><td>${esc(q.typ || "")}</td><td>${esc(q.typtitle || q.text || "")}</td><td>${esc(q.ort || "")}</td><td class="n">${q.stk}</td><td class="n${c.manuell ? " ovr" : ""}">${c.manuell ? "✎ " : ""}${chf(c.ep)}</td><td class="n">${chf(c.gp)}</td></tr>`; }).join("")}
     <tr class="ft"><td colspan="6">Total Brutto</td><td class="n">${chf(sum)}</td></tr></tbody></table>`;
  }
  html += `<p class="pr-foot">Fahrni Kalkulation · ${esc(p.kalk_nr || "")} ${esc(p.name)} · ${esc(title)}. <span class="ovr">✎</span> = von Hand eingegebene Zahl.</p>`;
  const el = $("#print"); el.innerHTML = html;
  const old = document.title; document.title = [D ? "Detailbudget " + D.name : "Budget", p.kalk_nr, p.name].filter(Boolean).join(" ");
  const done = () => { document.title = old; el.innerHTML = ""; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  const img = el.querySelector("img");
  const go = () => window.print();
  if (img && !img.complete) { img.onload = img.onerror = go; } else go();
}

/* ---------- Dashboard ---------- */
// Diagramme ohne fremde Bibliothek: Balken als HTML, Werte im Tooltip und als Beschriftung.
const DONE = ["auftrag", "abgerechnet"];
const nPr = n => n === 1 ? "1 Projekt" : n + " Projekte";
const kchf = v => Math.abs(v) >= 1e6 ? chf(v / 1e6, 2) + " Mio." : Math.abs(v) >= 1e4 ? chf(v / 1e3) + "k" : chf(v);
function tile(label, value, sub) { return `<div class="dtile"><div class="dl">${esc(label)}</div><div class="dv">${value}</div>${sub ? `<div class="ds">${sub}</div>` : ""}</div>`; }
// rows: { l: Beschriftung, v: Wert, t: Wert-Text, tip, href, neg }
function hbars(rows, empty = "Keine Daten.") {
  rows = rows.filter(r => r.v);
  if (!rows.length) return `<p class="muted">${esc(empty)}</p>`;
  const max = Math.max(...rows.map(r => Math.abs(r.v))), hasNeg = rows.some(r => r.v < 0);
  return `<div class="hb${hasNeg ? " hb-neg" : ""}" role="table">${rows.map(r => {
    const w = Math.max(.5, Math.abs(r.v) / max * (hasNeg ? 50 : 100));
    const bar = `<span class="hb-bar${r.v < 0 ? " neg" : ""}" style="width:${w}%;${hasNeg ? (r.v < 0 ? `margin-left:${50 - w}%` : "margin-left:50%") : ""}"></span>`;
    const lab = r.href ? `<a href="${r.href}">${esc(r.l)}</a>` : esc(r.l);
    return `<div class="hb-row" role="row" data-tip="${esc(r.tip || r.l + ": " + r.t)}"><span class="hb-l" role="cell">${lab}</span><span class="hb-track" role="presentation">${bar}</span><span class="hb-v" role="cell">${r.v < 0 ? "⚠ " : ""}${esc(r.t)}</span></div>`;
  }).join("")}</div>`;
}
// cols: { l: Beschriftung unten, v, t, tip }
function vcols(cols, empty = "Keine Daten.") {
  if (!cols.some(c => c.v)) return `<p class="muted">${esc(empty)}</p>`;
  const max = Math.max(...cols.map(c => c.v));
  return `<div class="vc">${cols.map(c => `<div class="vc-col" data-tip="${esc(c.tip || c.l + ": " + c.t)}"><span class="vc-v">${c.v ? esc(c.t) : ""}</span><span class="vc-bar" style="height:${c.v ? Math.max(2, c.v / max * 100) : 0}%"></span><span class="vc-l">${esc(c.l)}</span></div>`).join("")}</div>`;
}
function chartCard(title, sub, body, wide) { return `<section class="card dchart${wide ? " wide" : ""}"><h3>${esc(title)}</h3>${sub ? `<p class="hint">${sub}</p>` : ""}${body}</section>`; }
function tipLayer(V) {
  let tip = $("#dtip"); if (!tip) { tip = document.createElement("div"); tip.id = "dtip"; tip.setAttribute("role", "tooltip"); document.body.appendChild(tip); }
  tip.hidden = true;
  V.onmousemove = e => { const t = e.target.closest("[data-tip]"); if (!t) { tip.hidden = true; return; }
    tip.textContent = t.dataset.tip; tip.hidden = false; const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8); tip.style.left = x + "px"; tip.style.top = (e.clientY + 16) + "px"; };
  V.onmouseleave = () => tip.hidden = true;
}
function hoursOf(T, s) {
  const r = LABOR.map(l => ({ l: l.n, v: T.hours?.[l.k] || 0 }));
  r.push({ l: "TB / AVOR", v: s?.rates?.tb ? T.tb / s.rates.tb : 0 });
  return r;
}

async function vDashboard() {
  PROJ = null; const V = shell("dashboard");
  V.innerHTML = `<p class="muted">Lade Dashboard …</p>`;
  const [all, offers] = await Promise.all([api("GET", "/api/projekte?archiv=1"), api("GET", "/api/offerten"), people()]);
  let f = { sto: "", sel: "aktiv" };
  try { f = { ...f, ...JSON.parse(sessionStorage.getItem("dash") || "{}") }; } catch (e) { }
  const stos = uniq(all.map(p => p.standort).filter(Boolean));
  const SEL = { aktiv: ["Offen (Grobofferte bis Offeriert)", ["grobofferte", "kalkulation", "offeriert"]], offeriert: ["Offeriert", ["offeriert"]], auftrag: ["Aufträge (Auftrag, Abgerechnet)", DONE], alle: ["Alle ausser Verloren", ["grobofferte", "kalkulation", "offeriert", "auftrag", "abgerechnet"]] };
  const draw = () => {
    sessionStorage.setItem("dash", JSON.stringify(f));
    const P = all.filter(p => !f.sto || p.standort === f.sto), vis = new Set(P.map(p => p.id));
    const by = st => P.filter(p => p.status === st), net = L => L.reduce((a, p) => a + p.total.netto, 0);
    const open = P.filter(p => ["grobofferte", "kalkulation", "offeriert"].includes(p.status)), done = P.filter(p => DONE.includes(p.status)), lost = by("verloren");
    const hit = done.length + lost.length ? done.length / (done.length + lost.length) * 100 : null;
    const hitV = net(done) + net(lost) ? net(done) / (net(done) + net(lost)) * 100 : null;
    const S2 = P.filter(p => SEL[f.sel][1].includes(p.status));
    const sN = net(S2), sDB = S2.reduce((a, p) => a + p.total.db_chf, 0);
    // Offerten der letzten 12 Monate
    const now = new Date(), months = [];
    for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"), l: d.toLocaleDateString("de-CH", { month: "short" }).replace(".", ""), y: d.getFullYear(), v: 0, n: 0 }); }
    offers.filter(o => vis.has(o.project_id)).forEach(o => { const m = months.find(m => m.k === String(o.created_at).slice(0, 7)); if (m) { m.v += o.netto; m.n++; } });
    const groups = {}; S2.forEach(p => Object.entries(p.total.by_group || {}).forEach(([k, v]) => groups[k] = (groups[k] || 0) + v));
    const hrs = {}; S2.forEach(p => hoursOf(p.total, p.settings).forEach(h => hrs[h.l] = (hrs[h.l] || 0) + h.v));
    const top = [...S2].sort((a, b) => b.total.netto - a.total.netto).slice(0, 10);
    const pname = p => [p.kalk_nr, p.name].filter(Boolean).join(" · ");
    V.innerHTML = `<div class="spread"><div><h1>Dashboard</h1><div class="muted">Alle Projekte, die du sehen darfst, auch archivierte. Beträge netto exkl. MWST.</div></div></div>
     <div class="row dfilter"><label class="field"><span class="hint">Standort</span><select id="d-sto"><option value="">Alle Standorte</option>${stos.map(x => `<option ${x === f.sto ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
      <label class="field"><span class="hint">Auswahl für die Diagramme unten</span><select id="d-sel">${Object.entries(SEL).map(([k, v]) => `<option value="${k}" ${k === f.sel ? "selected" : ""}>${esc(v[0])}</option>`).join("")}</select></label></div>
     <div class="dtiles">${tile("Offen in Bearbeitung", "CHF " + kchf(net(open)), nPr(open.length))}${tile("Davon offeriert", "CHF " + kchf(net(by("offeriert"))), nPr(by("offeriert").length))}
      ${tile("Aufträge", "CHF " + kchf(net(done)), nPr(done.length))}${tile("Trefferquote", hit == null ? "–" : hit.toFixed(0) + " %", hitV == null ? "noch keine Entscheide" : `nach Betrag ${hitV.toFixed(0)} % · ${done.length} gewonnen, ${lost.length} verloren`)}
      ${tile("Ø DB " + SEL[f.sel][0].split(" (")[0], sN ? (sDB / sN * 100).toFixed(1) + " %" : "–", sN ? "CHF " + kchf(sDB) + " auf " + nPr(S2.length) : "")}</div>
     <div class="dgrid">
      ${chartCard("Volumen nach Status", "Summe netto pro Projektstand, Anzahl Projekte im Tooltip.", hbars(Object.keys(STATUS).map(k => ({ l: STATUS[k], v: net(by(k)), t: kchf(net(by(k))), tip: `${STATUS[k]}: CHF ${chf(net(by(k)))} · ${nPr(by(k).length)}` }))))}
      ${chartCard("Offerten pro Monat", "Eingefrorene Offertstände der letzten 12 Monate, netto.", vcols(months.map(m => ({ l: m.l, v: m.v, t: kchf(m.v), tip: `${m.l} ${m.y}: ${m.n} Offerte(n), CHF ${chf(m.v)}` })), "Noch keine Offerte erstellt."))}
      ${chartCard("Grösste Projekte", esc(SEL[f.sel][0]) + ", Top 10 nach Netto. Klick öffnet das Projekt.", hbars(top.map(p => ({ l: pname(p), v: p.total.netto, t: kchf(p.total.netto), href: `#/p/${p.id}/cockpit`, tip: `${pname(p)} · ${STATUS[p.status]} · CHF ${chf(p.total.netto)}` }))))}
      ${chartCard("Deckungsbeitrag je Projekt", esc(SEL[f.sel][0]) + ", gleiche Projekte. ⚠ = negativer DB.", hbars(top.map(p => ({ l: pname(p), v: p.total.db_pct || (p.total.netto ? 0.0001 : 0), t: p.total.db_pct.toFixed(1) + " %", href: `#/p/${p.id}/cockpit`, tip: `${pname(p)}: DB CHF ${chf(p.total.db_chf)} = ${p.total.db_pct.toFixed(1)} % vom Netto` }))))}
      ${chartCard("Stunden nach Bereich", esc(SEL[f.sel][0]) + ", kumuliert. Hilft bei der Planung der Kapazität.", hbars(Object.entries(hrs).map(([l, v]) => ({ l, v, t: chf(v) + " h" }))))}
      ${chartCard("Material und Fremdleistungen nach Konto", esc(SEL[f.sel][0]) + ", kumuliert.", hbars(GROUPS.map(g => ({ l: g.konto, v: groups[g.k] || 0, t: kchf(groups[g.k] || 0), tip: `${g.konto}: CHF ${chf(groups[g.k] || 0)}` })).sort((a, b) => b.v - a.v)))}
     </div>`;
    $("#d-sto").onchange = e => { f.sto = e.target.value; draw(); };
    $("#d-sel").onchange = e => { f.sel = e.target.value; draw(); };
  };
  draw(); tipLayer(V);
}

async function vCockpit() {
  const V = shell("cockpit"), p = PROJ, s = S();
  V.innerHTML = projHeader() + `<p class="muted">Rechne …</p>`;
  const [{ total: T }, offers] = await Promise.all([api("GET", `/api/projekte/${p.id}/total`), api("GET", `/api/projekte/${p.id}/offerten`)]);
  const pct = v => T.netto ? (v / T.netto * 100).toFixed(1) + " %" : "";
  const mat = Object.values(T.by_group || {}).reduce((a, v) => a + v, 0) + T.zuschlaege;
  const labor = LABOR.map(l => ({ l: l.n, v: T.arbeit_chf?.[l.k] || 0 }));
  const split = [{ l: "Material und Fremdleistungen", v: mat }, ...labor, { l: "TB / AVOR", v: T.tb }, { l: "Transport / Kran", v: T.transport }, { l: "Betrieb + Finanzkosten", v: T.finanz }, { l: "Deckungsbeitrag", v: T.db_chf }]
    .map(r => ({ ...r, t: kchf(r.v) + " · " + pct(r.v), tip: `${r.l}: CHF ${chf(r.v)} = ${pct(r.v)} vom Netto` }));
  const hrs = hoursOf(T, s), hT = hrs.reduce((a, h) => a + h.v, 0);
  const typ = new Map(); POS.forEach(q => { const k = q.typ || "ohne Typ"; const c = calcP(q); const e = typ.get(k) || { l: k + (q.typtitle ? " · " + q.typtitle : ""), v: 0, n: 0 }; e.v += c.gp; e.n += +q.stk || 0; typ.set(k, e); });
  const typs = [...typ.values()].sort((a, b) => b.v - a.v), rest = typs.slice(12).reduce((a, e) => a + e.v, 0);
  const typRows = typs.slice(0, 12).map(e => ({ l: e.l, v: e.v, t: kchf(e.v), tip: `${e.l}: ${chf(e.n)} Stk., CHF ${chf(e.v)} brutto` }));
  if (rest) typRows.push({ l: `Übrige ${typs.length - 12} Typen`, v: rest, t: kchf(rest) });
  V.innerHTML = projHeader() + `<div class="dtiles">${tile("Netto exkl. MWST", "CHF " + kchf(T.netto), "inkl. MWST CHF " + kchf(T.inkl))}
    ${tile("Deckungsbeitrag", T.netto ? T.db_pct.toFixed(1) + " %" : "–", "CHF " + kchf(T.db_chf) + (s.db ? ` · kalkuliert ${s.db} %` : ""))}
    ${tile("Stunden total", chf(hT) + " h", hrs.filter(h => h.v).map(h => h.l.split(" ")[0] + " " + chf(h.v)).join(" · "))}
    ${tile("Positionen", chf(POS.length), `${chf(T.stueck)} Stk. · ${chf(T.flaeche)} m²`)}
    ${tile("Offertstände", offers.length ? "Nr. " + offers[0].nr : "–", offers.length ? `letzte am ${esc(when(offers[0].created_at))}` : "noch keine Offerte erstellt")}</div>
   <div class="dgrid">
    ${chartCard("Wohin das Netto geht", "Kosten und Deckungsbeitrag in CHF und Anteil vom Netto.", hbars(split))}
    ${chartCard("Stunden nach Bereich", "Kalkulierte Stunden für das ganze Projekt.", hbars(hrs.map(h => ({ ...h, t: chf(h.v) + " h" }))))}
    ${chartCard("Brutto nach Typ", "Die 12 grössten Typen, Rest zusammengefasst.", hbars(typRows))}
    ${chartCard("Material und Fremdleistungen nach Konto", "", hbars(GROUPS.map(g => ({ l: g.konto, v: T.by_group?.[g.k] || 0, t: kchf(T.by_group?.[g.k] || 0) + " · " + pct(T.by_group?.[g.k] || 0), tip: `${g.konto}: CHF ${chf(T.by_group?.[g.k] || 0)}` })).sort((a, b) => b.v - a.v)))}
    ${offers.length > 1 ? chartCard("Verlauf der Offertstände", "Netto je eingefrorener Offerte.", vcols([...offers].reverse().map(o => ({ l: "Nr. " + o.nr, v: o.netto, t: kchf(o.netto), tip: `Offerte Nr. ${o.nr} vom ${when(o.created_at)}: CHF ${chf(o.netto)}` }))), true) : ""}
   </div>`;
  tipLayer(V);
}

/* ---------- Sitzungsprotokoll (Aufgaben & Pendenzen) ---------- */
// Aufbau wie das Fahrni-Formular «Sitzungsprotokoll / Aufgaben & Pendenzen»: 7 Kapitel mit Standardpunkten.
const SITZ_KAP = [
  ["Planung", ["Planverzeichnis / Transmittalsheet (AU 2.03.52)", "Externe Pläne", "Ansichtspläne", "Schnittpläne / Freigabepläne", "Werkstattpläne / Stücklisten", "Bauphysikalische / Statische Nachweise", "Teststand", "Nachweise", "Datenblätter", "Bemusterung"]],
  ["Beschaffung", ["Unterkonstruktionsteile", "Stahlbau", "Profile Fahrni (inkl. OFL)", "Profile Systemlieferanten (inkl. OFL)", "Türen / Schiebetüren", "Bleche / Verkleidungen (inkl. OFL)", "Glas", "Sonnenschutz", "Geländer", "Koolshade", "Antriebe und Motoren", "Faltwände", "Beschläge", "Gummiprofile", "Isolation", "Folien / Silikon / SIKA", "Zubehör Zusammenbau", "Zubehör Baustelle", "Transport", "Montage"]],
  ["Produktion", ["Stabbearbeitung", "Blech", "Zusammenbau", "Koolshade", "Extern"]],
  ["Montage", ["Baustellenlogistik / Verpackung", "Fortschritt", "Kran- und Hebemittel", "Vorabnahme mit Nachunternehmer (AU 2.02.88)", "Abnahme Kunde nach SIA 118 (AU 2.02.90)"]],
  ["Qualitätsmanagement", ["PQM-Plan (AU 2.02.81 / AU 2.02.91 / AU 2.02.92 / AU 2.02.93 / AU 2.02.94)", "SSG-System (AU 2.03.15 und AU 2.03.54)", "Kleber und Etiketten (AU 2.03.55 / AU 2.03.56 / AU 2.03.57)", "QS-Kontrollen Baustelle (CE-N° / Datenblätter / Doku)", "Mängel"]],
  ["Externe Besuche", ["Prototyp", "Expediting (Intern/Extern)"]],
  ["Diverses", ["", ""]]];
const SITZ_DEF = () => ({
  vorlagen: [{ name: "Auftragsabwicklung (Aufgaben & Pendenzen)", kap: SITZ_KAP.map(([t, items]) => ({ t, items })) },
    { name: "Allgemeine Sitzung", kap: [["Traktanden", [""]], ["Pendenzen aus letzter Sitzung", [""]], ["Informationen", [""]], ["Entscheide", [""]], ["Diverses", [""]]].map(([t, items]) => ({ t, items })) },
    { name: "Kalkulation / Verkauf", kap: [["Unterlagen und Ausschreibung", ["Pläne / LV vollständig", "Fragen an Bauherr / Planer", "Eingabetermin"]], ["Kalkulation", ["Systeme / Produkte", "Ansätze / Konditionen", "Lieferantenanfragen"]], ["Offerte", ["Vorbehalte", "Varianten", "Abgabe"]], ["Diverses", [""]]].map(([t, items]) => ({ t, items })) },
    { name: "AVOR / Produktion", kap: [["Planung", ["Werkstattpläne", "Stücklisten", "Freigaben"]], ["Material", ["Bestellungen", "Liefertermine"]], ["Produktion", ["Kapazität", "Termine"]], ["Diverses", [""]]].map(([t, items]) => ({ t, items })) },
    { name: "Montage", kap: [["Baustelle", ["Logistik / Installation", "Kran- und Hebemittel", "Sicherheit"]], ["Fortschritt", ["Termine", "Personal"]], ["Abnahmen", ["Vorabnahme Nachunternehmer", "Abnahme Kunde nach SIA 118", "Mängel"]], ["Diverses", [""]]].map(([t, items]) => ({ t, items })) }],
  bausteine: [{ k: "pendent", t: "Pendent, Antwort ausstehend." }, { k: "vorabzug", t: "Vorabzüge (genau) für Anfragen Einkauf?" }, { k: "freigabe", t: "Freigabe durch Bauherr / Architekt ausstehend." },
    { k: "termin", t: "Termin an der nächsten Sitzung festlegen." }, { k: "info", t: "Zur Kenntnisnahme, keine Aktion nötig." }, { k: "erledigt", t: "Erledigt gemäss Besprechung." }] });
let SV = null;
async function sitzVorlagen() { if (!SV) { const v = await api("GET", "/api/sitzung-vorlagen"); SV = v && v.vorlagen ? v : SITZ_DEF(); if (!SV.bereiche) SV.bereiche = [...BEREICHE]; } return SV; }
async function saveSV() { await api("PUT", "/api/sitzung-vorlagen", SV); }
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const dch = v => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.slice(8, 10) + "." + v.slice(5, 7) + "." + v.slice(2, 4) : (v || "");
const BEREICHE = ["Auftragsabwicklung", "Kalkulation", "Verkauf", "Administration", "Buchhaltung", "TB", "Entwicklung", "Technik", "GL", "EGL", "VR", "Beschaffung", "Produktion", "PKS", "PAS", "Blech AVOR", "Intern", "Allgemein", "Verschiedenes"];
const OFFEN_DEF = ["Allgemein", "Intern", "Verschiedenes"];
function vorlageFor(bereich, project) {
  const V = SV.vorlagen, by = n => V.find(v => v.name.toLowerCase() === (n || "").toLowerCase());
  return by(bereich) || (project ? V.find(v => v.name.startsWith("Auftragsabwicklung")) : null) || by("Allgemeine Sitzung") || V[0];
}
function sitzNeu(prev, vorl, ctx) {
  if (!prev) return { vorlage: vorl.name, titel: "Aufgaben & Pendenzen", bereich: ctx.bereich, offen: !!ctx.offen, projektnummer: ctx.project?.kalk_nr || "", ort: "Lyss", datum: today(), zeit: "",
    firma: "Fahrni Fassadensysteme AG", intern: ME.name, extern: "", entschuldigt: "", ende: "", protokoll: ME.name, verteiler: ctx.project ? "Projektteam" : ctx.bereich, naechste: "",
    kap: vorl.kap.map(k => ({ t: k.t, items: k.items.map(x => ({ t: x, n: "", wer: "", wann: "", ok: "", rot: false, std: true })) })) };
  // Offene Punkte gehen mit, erledigte Standardpunkte werden leer, erledigte eigene Punkte fallen weg.
  return { ...prev, datum: today(), zeit: "", ende: "", entschuldigt: "",
    kap: prev.kap.map(k => ({ t: k.t, items: k.items.filter(i => !i.ok || i.std).map(i => i.ok ? { t: i.t, n: "", wer: "", wann: "", ok: "", rot: false, std: true } : { ...i }) })) };
}
// Eine Serie sind die Protokolle eines Projekts oder, ohne Projekt, eines Bereichs.
async function sitzCreate(ctx, vorl, prevId) {
  const prev = prevId ? (await api("GET", `/api/sitzungen/${prevId}`)).data : null;
  const d = sitzNeu(prev, vorl, ctx);
  const x = await api("POST", "/api/sitzungen", { project_id: ctx.project?.id || 0, bereich: d.bereich, offen: !!d.offen, datum: d.datum, data: d });
  toast(prev ? `Protokoll Nr. ${x.nr} angelegt. Offene Punkte sind übernommen.` : `Protokoll Nr. ${x.nr} angelegt.`);
  return x;
}
function bereichList() { return uniq([...(SV.bereiche || BEREICHE)]); }
async function addBereich(b) { if (b && !bereichList().some(x => x.toLowerCase() === b.toLowerCase())) { SV.bereiche = [...bereichList(), b]; try { await saveSV(); } catch (e) { /* Liste bleibt lokal */ } } }

// Übersicht aller Protokolle (mit und ohne Projekt).
async function vSitzListe() {
  PROJ = null; const V = shell("sitzungen"), ro = !canEdit();
  V.innerHTML = `<p class="muted">Lade Sitzungen …</p>`;
  const [list] = await Promise.all([api("GET", "/api/sitzungen"), sitzVorlagen()]);
  let f = sessionStorage.getItem("sitzBereich") || "", q = "";
  const draw = () => {
    const L = list.filter(m => (!f || m.bereich === f) && (!q || (m.bereich + " " + m.projekt).toLowerCase().includes(q.toLowerCase())));
    const used = uniq(list.map(m => m.bereich));
    V.innerHTML = `<div class="spread"><div><h1>Sitzungen</h1><div class="muted">Protokolle zu Projekten und zu Bereichen wie GL, Buchhaltung oder Produktion. Du siehst die Protokolle deiner Projekte, deiner Abteilung, deine eigenen und die offenen.</div></div>
      ${ro ? "" : `<button class="btn primary" id="sneu">Neue Sitzung</button>`}</div>
     <div class="row dfilter"><label class="field"><span class="hint">Bereich</span><select id="sf-b"><option value="">Alle Bereiche</option>${used.map(b => `<option ${b === f ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></label>
      <label class="field"><span class="hint">Suchen</span><input id="sf-q" value="${esc(q)}" placeholder="Bereich oder Projekt"></label></div>
     <div class="tbl-wrap"><table><thead><tr><th>Datum</th><th>Bereich</th><th>Nr.</th><th>Projekt</th><th>Sichtbar</th><th>Zuletzt</th></tr></thead><tbody>
      ${L.map(m => `<tr class="click" data-h="${m.project_id ? `#/p/${m.project_id}/sitzungen/${m.id}` : `#/sitzungen/${m.id}`}"><td class="mono">${esc(dch(m.datum))}</td><td><b>${esc(m.bereich || "–")}</b></td><td>${m.nr}</td><td>${esc(m.projekt || "")}</td>
        <td class="hint">${m.project_id ? "Projektteam" : m.offen ? "alle" : "Bereich / GL"}</td><td class="hint">${esc(m.updated_by)} · ${esc(when(m.updated_at))}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Noch keine Sitzung erfasst.</td></tr>`}</tbody></table></div>`;
    V.querySelectorAll("tr[data-h]").forEach(r => r.onclick = () => location.hash = r.dataset.h);
    $("#sf-b").onchange = e => { f = e.target.value; sessionStorage.setItem("sitzBereich", f); draw(); };
    $("#sf-q").oninput = e => { q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $("#sf-q"); i.focus(); i.selectionStart = i.selectionEnd = pos; };
    if (!ro) $("#sneu").onclick = () => neuDialog(list);
  };
  draw();
}
async function neuDialog(list) {
  let projs = [];
  try { projs = await api("GET", "/api/projekte"); } catch (e) { /* ohne Projektliste */ }
  const dl = $("#dlg");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(480px,86vw)"><h3>Neue Sitzung</h3>
    <div class="field"><label for="nb">Bereich</label><input id="nb" list="nbl" required placeholder="z. B. GL, Buchhaltung, Produktion"><datalist id="nbl">${bereichList().map(b => `<option value="${esc(b)}">`).join("")}</datalist><span class="hint">Ein neuer Name wird in die Liste der Bereiche aufgenommen.</span></div>
    <div class="field"><label for="np">Projekt (optional)</label><select id="np"><option value="">Ohne Projekt</option>${projs.map(p => `<option value="${p.id}">${esc([p.kalk_nr, p.name].filter(Boolean).join(" · "))}</option>`).join("")}</select></div>
    <div class="field"><label for="nv">Vorlage</label><select id="nv">${SV.vorlagen.map((v, i) => `<option value="${i}">${esc(v.name)}</option>`).join("")}</select></div>
    <label><input type="checkbox" id="no"> Für alle sichtbar (sonst nur Bereich, GL und du)</label>
    <p class="hint" id="nhint"></p>
    <div class="row"><button class="btn primary" value="ok">Anlegen</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  const sync = () => {
    const b = $("#nb").value.trim(), pid = +$("#np").value, pr = projs.find(p => p.id === pid);
    $("#nv").value = String(SV.vorlagen.indexOf(vorlageFor(b, pr)));
    $("#no").checked = OFFEN_DEF.includes(b); $("#no").disabled = !!pr;
    const prev = list.find(m => pr ? m.project_id === pid : !m.project_id && m.bereich.toLowerCase() === b.toLowerCase());
    $("#nhint").textContent = prev ? `Es gibt schon Protokoll Nr. ${prev.nr} vom ${dch(prev.datum)}. Das neue übernimmt dessen offene Punkte und Struktur.` : "";
  };
  $("#nb").oninput = sync; $("#np").onchange = sync;
  dl.onclose = async () => {
    if (dl.returnValue !== "ok") return;
    const b = $("#nb").value.trim(); if (!b) return;
    const pid = +$("#np").value, pr = projs.find(p => p.id === pid);
    const prev = list.find(m => pr ? m.project_id === pid : !m.project_id && m.bereich.toLowerCase() === b.toLowerCase());
    try { await addBereich(b); const x = await sitzCreate({ project: pr, bereich: b, offen: !pr && $("#no").checked }, SV.vorlagen[+$("#nv").value], prev?.id);
      location.hash = pr ? `#/p/${pr.id}/sitzungen/${x.id}` : `#/sitzungen/${x.id}`; } catch (e) { fail(e); }
  };
  dl.showModal();
}
// Protokolle eines Projekts (Menü im Projekt).
async function vSitzungen(mid) {
  const p = PROJ;
  const [list] = await Promise.all([api("GET", `/api/projekte/${p.id}/sitzungen`), sitzVorlagen()]);
  if (!mid && list.length) { location.replace(`#/p/${p.id}/sitzungen/${list[0].id}`); return; }
  const V = shell("sitzungen"), ro = !canEdit();
  if (!mid) {
    V.innerHTML = projHeader() + `<div class="card" style="margin-top:16px"><h3>Sitzungsprotokoll / Aufgaben & Pendenzen</h3><p class="muted" style="margin:8px 0 14px">Noch kein Protokoll zu diesem Projekt. Wähle Bereich und Vorlage. Kapitel und Punkte kannst du danach frei ändern.</p>
      ${ro ? "" : `<div class="row"><label class="field"><span class="hint">Bereich</span><input id="sb" list="sbl" value="Auftragsabwicklung"><datalist id="sbl">${bereichList().map(b => `<option value="${esc(b)}">`).join("")}</datalist></label>
       <label class="field"><span class="hint">Vorlage</span><select id="svorl">${SV.vorlagen.map((v, i) => `<option value="${i}" ${v === vorlageFor("Auftragsabwicklung", p) ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><button class="btn primary" id="sneu" style="align-self:flex-end">Erstes Protokoll anlegen</button></div>`}</div>`;
    if (!ro) {
      $("#sb").oninput = e => $("#svorl").value = String(SV.vorlagen.indexOf(vorlageFor(e.target.value, p)));
      $("#sneu").onclick = async () => { try { const b = $("#sb").value.trim() || "Auftragsabwicklung"; await addBereich(b); const x = await sitzCreate({ project: p, bereich: b }, SV.vorlagen[+$("#svorl").value]); location.hash = `#/p/${p.id}/sitzungen/${x.id}`; } catch (e) { fail(e); } };
    }
    return;
  }
  const M = await api("GET", `/api/sitzungen/${mid}`);
  sitzEditor(V, M, list, { hash: `#/p/${p.id}/sitzungen/`, head: projHeader, project: p });
}
// Protokoll ohne Projekt (Menü «Sitzungen»).
async function vSitzung(mid) {
  PROJ = null; const V = shell("sitzungen");
  const [M] = await Promise.all([api("GET", `/api/sitzungen/${mid}`), sitzVorlagen()]);
  if (M.project_id) { location.replace(`#/p/${M.project_id}/sitzungen/${M.id}`); return; }
  const list = (await api("GET", "/api/sitzungen")).filter(m => !m.project_id && m.bereich === M.bereich);
  sitzEditor(V, M, list, { hash: "#/sitzungen/", head: () => `<div class="crumbs"><a href="#/sitzungen">Sitzungen</a> / ${esc(M.bereich)}</div><h1>${esc(M.bereich)}</h1>` });
}
function sitzEditor(V, M, list, o) {
  const ro = !canEdit(), d = M.data, dis = ro ? "disabled" : "", isLast = list[0]?.id === M.id;
  d.bereich = d.bereich || M.bereich; d.offen = M.offen;
  let onlyFilled = sessionStorage.getItem("sitzVoll") === "1";
  const kuerzel = () => uniq((d.intern + "," + d.extern).split(/[,;\/]+/).map(x => x.trim()));
  const hf = (k, l, cls = "") => `<div class="field ${cls}"><label for="s-${k}">${l}</label><input id="s-${k}" data-s="${k}" value="${esc(d[k] || "")}" ${dis}${k === "datum" ? ` type="date"` : ""}${k === "bereich" ? ` list="s-bl"` : ""}></div>`;
  const row = (ki, ii, it) => {
    const has = it.n || it.wer || it.wann || it.ok || it.rot || !it.std;
    return `<tr class="sp-row${it.ok ? " ok" : ""}${it.rot ? " rot" : ""}" data-k="${ki}" data-i="${ii}" ${onlyFilled && !has ? "hidden" : ""}><td class="mono">${ki + 1}.${ii + 1}</td>
      <td><input class="sp-t" data-f="t" value="${esc(it.t)}" placeholder="Punkt" ${dis} aria-label="Beschrieb ${ki + 1}.${ii + 1}"><textarea class="sp-n" data-f="n" rows="${Math.max(1, (it.n || "").split("\n").length)}" placeholder="Notiz … («/» für Textbausteine)" ${dis} aria-label="Notiz ${ki + 1}.${ii + 1}">${esc(it.n)}</textarea></td>
      <td><input class="sp-w" data-f="wer" value="${esc(it.wer)}" list="s-kz" ${dis} aria-label="Wer"></td><td><input class="sp-w" data-f="wann" value="${esc(it.wann)}" placeholder="TT.MM. / KW" ${dis} aria-label="Wann"></td>
      <td class="c"><label class="sp-ok" title="${it.ok ? "Erledigt am " + esc(dch(it.ok)) : "Als erledigt markieren"}"><input type="checkbox" data-f="ok" ${it.ok ? "checked" : ""} ${dis}> <span>${it.ok ? esc(dch(it.ok)) : ""}</span></label></td>
      <td class="c">${ro ? "" : `<button type="button" class="btn small sp-rot" data-act="rot" aria-pressed="${!!it.rot}" title="Wichtig (rot)">!</button> <button type="button" class="btn small" data-act="del" title="Punkt entfernen" aria-label="Punkt entfernen">×</button>`}</td></tr>`;
  };
  const next = async () => { try { await save(); const vorl = vorlageFor(d.bereich, o.project); const x = await sitzCreate({ project: o.project, bereich: d.bereich, offen: d.offen }, vorl, list[0]?.id); location.hash = o.hash + x.id; } catch (e) { fail(e); } };
  const draw = () => {
    V.innerHTML = o.head() + `<div class="spread" style="margin-top:14px"><div class="chips">${list.map(x => `<a class="chip" href="${o.hash}${x.id}" aria-pressed="${M.id === x.id}">Nr. ${x.nr} · ${esc(dch(x.datum))}</a>`).join("")}</div>
      <div class="row">${ro ? "" : `<button class="btn" id="sneu">Nächstes Protokoll</button>`}<button class="btn" id="spend">Pendenzenliste drucken / PDF</button><button class="btn primary" id="sprt">Protokoll drucken / PDF</button></div></div>
     <form class="card" id="sf" style="margin-top:12px"><div class="spread"><h3>Sitzungsprotokoll Nr. ${M.nr} / ${esc(d.titel || "Aufgaben & Pendenzen")}</h3><span class="saved" id="ssaved">${M.updated_by ? "Zuletzt gespeichert von " + esc(M.updated_by) : ""}</span></div>
      ${isLast ? "" : `<p class="hint" style="color:var(--warn)">Das ist ein älteres Protokoll. Neue Einträge gehören ins neuste.</p>`}
      <div class="fields sp-head">${hf("titel", "Titel (nach «Sitzungsprotokoll Nr.»)", "wide")}${hf("bereich", "Bereich", "wide")}${hf("projektnummer", o.project ? "Projektnummer" : "Nummer / Referenz")}${hf("ort", "Örtlichkeit")}${hf("datum", "Datum")}${hf("zeit", "Zeit")}
       ${hf("intern", "Teilnehmer intern (Kürzel, mit Komma)", "wide")}${hf("extern", "Teilnehmer extern (Name / Firma)", "wide")}${hf("entschuldigt", "Entschuldigt", "wide")}
       ${o.project ? "" : `<div class="field wide"><label>Sichtbar für</label><label style="padding-top:8px"><input type="checkbox" id="s-offen" ${d.offen ? "checked" : ""} ${dis}> alle Benutzer (sonst Abteilung «${esc(d.bereich)}», GL und wer es angelegt hat)</label></div>`}</div>
      <datalist id="s-kz">${kuerzel().map(k => `<option value="${esc(k)}">`).join("")}</datalist><datalist id="s-bl">${bereichList().map(b => `<option value="${esc(b)}">`).join("")}</datalist>
      <div class="row" style="margin:14px 0 4px"><label class="hint"><input type="checkbox" id="svoll" ${onlyFilled ? "checked" : ""}> Nur Punkte mit Eintrag zeigen</label><span class="hint">Rot = wichtig. Erledigt setzt das heutige Datum. In einer Notiz «/» tippen für Textbausteine.</span></div>
      <div class="tbl-wrap"><table class="sp-t-tab"><thead><tr><th>Ref.</th><th>Beschrieb / Notiz</th><th>Wer</th><th>Wann</th><th>Erledigt</th><th></th></tr></thead>
       ${d.kap.map((k, ki) => `<tbody><tr class="sp-kap" data-kap="${ki}"><td>${ki + 1}.</td><td colspan="3"><input class="sp-t sp-kt" data-kt="${ki}" value="${esc(k.t)}" ${dis} aria-label="Kapitel ${ki + 1}"></td><td class="hint">${k.items.filter(i => !i.ok && (i.n || i.wer)).length} offen</td><td class="c">${ro ? "" : `<button type="button" class="btn small" data-add="${ki}">+ Punkt</button>${k.items.length ? "" : ` <button type="button" class="btn small" data-delk="${ki}" aria-label="Kapitel entfernen">×</button>`}`}</td></tr>
        ${k.items.map((it, ii) => row(ki, ii, it)).join("")}</tbody>`).join("")}</table></div>
      ${ro ? "" : `<div class="row" style="margin-top:8px"><button type="button" class="btn small" id="skap">+ Kapitel</button><button type="button" class="btn small" id="svsave">Struktur als Vorlage speichern</button><button type="button" class="btn small" id="sbst">Textbausteine, Bereiche und Vorlagen</button></div>`}
      <div class="fields sp-head" style="margin-top:14px">${hf("ende", "Sitzung Ende")}${hf("protokoll", "Protokollführer")}${hf("verteiler", "Verteiler")}${hf("naechste", "Nächste Sitzung")}</div>
      ${ro || !isLast ? "" : `<div class="row" style="margin-top:14px"><button type="button" class="btn" id="sdel" style="color:var(--bad)">Protokoll löschen</button></div>`}</form>`;
    $("#sprt").onclick = () => printSitzung(M, d, false, o.project);
    $("#spend").onclick = () => printSitzung(M, d, true, o.project);
    $("#sf").onsubmit = e => e.preventDefault();
    $("#svoll").onchange = e => { onlyFilled = e.target.checked; sessionStorage.setItem("sitzVoll", onlyFilled ? "1" : "0"); draw(); };
    if (ro) return;
    $("#sneu").onclick = next;
    if ($("#sdel")) $("#sdel").onclick = () => confirmDlg(`Protokoll Nr. ${M.nr} löschen?`, "Löschen", async () => { try { await api("DELETE", `/api/sitzungen/${M.id}`); location.hash = o.project ? `#/p/${o.project.id}/sitzungen` : "#/sitzungen"; } catch (e) { fail(e); } });
    const f = $("#sf");
    f.oninput = e => {
      const t = e.target;
      if (t.dataset.s) d[t.dataset.s] = t.value;
      if (t.dataset.kt != null) d.kap[+t.dataset.kt].t = t.value;
      if (t.tagName === "TEXTAREA") slashMenu(t);
      const r = t.closest(".sp-row");
      if (r && t.dataset.f && t.dataset.f !== "ok") { d.kap[+r.dataset.k].items[+r.dataset.i][t.dataset.f] = t.value; if (t.tagName === "TEXTAREA") t.rows = Math.max(1, t.value.split("\n").length); }
      dirtySave();
    };
    f.onchange = e => {
      const t = e.target, r = t.closest(".sp-row");
      if (t.id === "s-offen") { d.offen = t.checked; dirtySave(); }
      if (t.dataset.s === "bereich") addBereich(t.value.trim());
      if (r && t.dataset.f === "ok") { const it = d.kap[+r.dataset.k].items[+r.dataset.i]; it.ok = t.checked ? today() : ""; r.classList.toggle("ok", !!it.ok); t.nextElementSibling.textContent = dch(it.ok); dirtySave(); }
      if (t.dataset.s === "intern" || t.dataset.s === "extern") $("#s-kz").innerHTML = kuerzel().map(k => `<option value="${esc(k)}">`).join("");
    };
    f.onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.id === "skap") { d.kap.push({ t: "Neues Kapitel", items: [{ t: "", n: "", wer: "", wann: "", ok: "", rot: false, std: false }] }); dirtySave(); draw(); return; }
      if (b.dataset.delk != null) { d.kap.splice(+b.dataset.delk, 1); dirtySave(); draw(); return; }
      if (b.id === "svsave") return saveAsVorlage(d);
      if (b.id === "sbst") return editBausteine();
      if (b.dataset.add != null) { const k = d.kap[+b.dataset.add]; k.items.push({ t: "", n: "", wer: "", wann: "", ok: "", rot: false, std: false }); dirtySave(); draw(); const rows = V.querySelectorAll(`.sp-row[data-k="${b.dataset.add}"] .sp-t`); rows[rows.length - 1]?.focus(); return; }
      const r = b.closest(".sp-row"); if (!r) return;
      const k = d.kap[+r.dataset.k], it = k.items[+r.dataset.i];
      if (b.dataset.act === "rot") { it.rot = !it.rot; r.classList.toggle("rot", it.rot); b.setAttribute("aria-pressed", it.rot); dirtySave(); }
      if (b.dataset.act === "del") { const go = () => { k.items.splice(+r.dataset.i, 1); dirtySave(); draw(); }; it.n || it.wer ? confirmDlg(`Punkt ${+r.dataset.k + 1}.${+r.dataset.i + 1} «${it.t}» mit Notiz entfernen?`, "Entfernen", go) : go(); }
    };
  };
  let timer, busy = null;
  const dirtySave = () => { $("#ssaved").textContent = "Ungespeicherte Änderungen …"; clearTimeout(timer); timer = setTimeout(save, 700); };
  async function save() {
    clearTimeout(timer); timer = null; if (busy) await busy;
    busy = (async () => {
      try { const x = await api("PUT", `/api/sitzungen/${M.id}`, { version: M.version, bereich: d.bereich || M.bereich, offen: !!d.offen, datum: d.datum, data: d }); M.version = x.version; if ($("#ssaved")) $("#ssaved").textContent = "Gespeichert"; }
      catch (e) { if (e.status === 409) { toast("Jemand anderes hat das Protokoll inzwischen geändert. Die aktuelle Version wird geladen."); route(); } else fail(e); }
    })();
    await busy; busy = null;
  }
  window.addEventListener("hashchange", () => { if (timer) save(); }, { once: true });
  draw();
}
// Textbausteine wie in Notion: «/» in einer Notiz öffnet die Liste, Tippen filtert, Enter oder Klick fügt ein.
function slashMenu(ta) {
  const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s)\/([\wäöüÄÖÜ-]*)$/);
  let menu = $("#slash");
  if (!m || !SV) { if (menu) menu.remove(); return; }
  const q = m[2].toLowerCase(), hits = SV.bausteine.filter(b => b.k.toLowerCase().includes(q) || b.t.toLowerCase().includes(q)).slice(0, 8);
  if (!hits.length) { if (menu) menu.remove(); return; }
  if (!menu) { menu = document.createElement("div"); menu.id = "slash"; menu.setAttribute("role", "listbox"); document.body.appendChild(menu); }
  const r = ta.getBoundingClientRect();
  menu.style.left = r.left + "px"; menu.style.top = (r.bottom + 4) + "px";
  let sel = 0;
  const paint = () => menu.innerHTML = hits.map((b, i) => `<div role="option" aria-selected="${i === sel}" data-i="${i}"><b>/${esc(b.k)}</b> ${esc(b.t)}</div>`).join("");
  paint();
  const put = b => { const pos = ta.selectionStart, start = pos - m[2].length - 1; ta.value = ta.value.slice(0, start) + b.t + ta.value.slice(pos); ta.selectionStart = ta.selectionEnd = start + b.t.length; menu.remove(); ta.onkeydown = null; ta.dispatchEvent(new Event("input", { bubbles: true })); ta.focus(); };
  menu.onmousedown = e => { const o = e.target.closest("[data-i]"); if (o) { e.preventDefault(); put(hits[+o.dataset.i]); } };
  ta.onkeydown = e => {
    if (!document.body.contains(menu)) { ta.onkeydown = null; return; }
    if (e.key === "ArrowDown") { sel = (sel + 1) % hits.length; paint(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (sel + hits.length - 1) % hits.length; paint(); e.preventDefault(); }
    else if (e.key === "Enter" || e.key === "Tab") { put(hits[sel]); e.preventDefault(); }
    else if (e.key === "Escape") { menu.remove(); ta.onkeydown = null; }
  };
  ta.onblur = () => setTimeout(() => menu.remove(), 150);
}
function saveAsVorlage(d) {
  const dl = $("#dlg");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(420px,80vw)"><h3>Struktur als Vorlage speichern</h3>
    <p class="hint">Gespeichert werden Kapitel und Punkte, ohne Notizen. Die Vorlage steht danach in allen Projekten zur Auswahl.</p>
    <div class="field"><label for="vn">Name der Vorlage</label><input id="vn" value="${esc(d.bereich || d.vorlage || "")}" required></div>
    <div class="row"><button class="btn primary" value="ok">Speichern</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  dl.onclose = async () => { if (dl.returnValue !== "ok") return; const name = $("#vn").value.trim(); if (!name) return;
    const v = { name, kap: d.kap.map(k => ({ t: k.t, items: k.items.map(i => i.t) })) };
    const i = SV.vorlagen.findIndex(x => x.name === name); if (i >= 0) SV.vorlagen[i] = v; else SV.vorlagen.push(v);
    try { await saveSV(); toast(`Vorlage «${name}» gespeichert.`); } catch (e) { fail(e); } };
  dl.showModal();
}
function editBausteine() {
  const dl = $("#dlg");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(620px,86vw)"><h3>Textbausteine, Bereiche und Vorlagen</h3>
    <p class="hint">Eine Zeile pro Baustein: Kürzel, Doppelpunkt, Text. In einer Notiz «/Kürzel» tippen und mit Enter einfügen. Gilt für alle Benutzer.</p>
    <textarea id="bst" rows="12" style="font:inherit;padding:8px;border:1px solid var(--line);border-radius:8px">${esc(SV.bausteine.map(b => b.k + ": " + b.t).join("\n"))}</textarea>
    <div class="field"><label for="bber">Bereiche (einer pro Zeile)</label><textarea id="bber" rows="6" style="font:inherit;padding:8px;border:1px solid var(--line);border-radius:8px">${esc(bereichList().join("\n"))}</textarea></div>
    <div class="field"><label>Vorlagen (Häkchen entfernen = löschen)</label>${SV.vorlagen.map((v, i) => `<label><input type="checkbox" data-v="${i}" checked> ${esc(v.name)} <span class="hint">${v.kap.length} Kapitel</span></label>`).join("")}</div>
    <div class="row"><button class="btn primary" value="ok">Speichern</button><button class="btn" value="no">Abbrechen</button></div></form>`;
  dl.onclose = async () => { if (dl.returnValue !== "ok") return;
    SV.bausteine = $("#bst").value.split("\n").map(l => { const i = l.indexOf(":"); return i > 0 ? { k: l.slice(0, i).trim().replace(/\s+/g, "-"), t: l.slice(i + 1).trim() } : null; }).filter(b => b && b.k && b.t);
    const ber = uniq($("#bber").value.split("\n").map(x => x.trim())); if (ber.length) SV.bereiche = ber;
    const keep = [...dl.querySelectorAll("[data-v]")].filter(c => c.checked).map(c => SV.vorlagen[+c.dataset.v]);
    if (keep.length) SV.vorlagen = keep;
    try { await saveSV(); toast("Textbausteine, Bereiche und Vorlagen gespeichert."); } catch (e) { fail(e); } };
  dl.showModal();
}

function printSitzung(M, d, pend, proj) {
  const p = proj || { name: "" }, line = v => esc(v || "").replace(/\n/g, "<br>");
  const open = it => !it.ok && (it.n || it.wer || it.wann || it.rot || !it.std);
  let body = "";
  d.kap.forEach((k, ki) => {
    const items = k.items.map((it, ii) => ({ it, ref: `${ki + 1}.${ii + 1}` })).filter(x => !pend || open(x.it));
    if (pend && !items.length) return;
    body += `<tr class="sp-pk"><td>${ki + 1}.</td><td>${esc(k.t)}</td><td></td><td></td><td></td></tr>`;
    body += items.map(({ it, ref }) => `<tr${it.ok ? ` class="sp-pok"` : ""}><td class="c">${ref}</td><td>${esc(it.t)}${it.n ? `<div class="${it.rot ? "sp-pr" : "sp-pb"}">${line(it.n)}</div>` : it.rot ? `<div class="sp-pr">wichtig</div>` : ""}</td><td>${esc(it.wer)}</td><td>${esc(it.wann)}</td><td class="c">${it.ok ? "✓ " + esc(dch(it.ok)) : ""}</td></tr>`).join("");
    if (!pend) body += `<tr class="sp-gap"><td></td><td></td><td></td><td></td><td></td></tr>`;
  });
  const title = `Sitzungsprotokoll Nr. ${M.nr} / ${pend ? "Pendenzenliste" : (d.titel || "Aufgaben & Pendenzen")}`;
  const html = `<div class="sp">
   <table class="sp-title"><tr><td>${esc(title)}</td><td class="sp-logo"><img src="logo.png" alt="FAHRNI façade systems"></td></tr></table>
   <table class="sp-kopf"><colgroup><col style="width:24mm"><col style="width:38%"><col style="width:28%"><col></colgroup><tr><th>${proj ? "Projektname:" : "Bereich:"}</th><td>${esc(proj ? p.name : d.bereich)}</td><th>${proj ? "Projektnummer:" : "Nummer:"}</th><td>${esc(d.projektnummer)}</td></tr>
    ${proj && d.bereich ? `<tr><th>Bereich:</th><td colspan="3">${esc(d.bereich)}</td></tr>` : ""}<tr><th>Örtlichkeit:</th><td>${esc(d.ort)}</td><th>Datum/Zeit:</th><td class="sp-blue">${esc(dch(d.datum))}${d.zeit ? " / " + esc(d.zeit) : ""}</td></tr>
    <tr><th rowspan="2">Teilnehmer:</th><td><b>Intern</b><br><b>${esc(d.firma)}</b></td><td><b>Extern</b><br><b>Name / Firmenname</b></td><td><b>Entschuldigt</b><br><b>Name / Firmenname</b></td></tr>
    <tr><td>${line(d.intern)}</td><td>${line(d.extern)}</td><td>${line(d.entschuldigt)}</td></tr></table>
   <table class="sp-items"><thead><tr><th>Ref.</th><th>Beschrieb</th><th>Wer</th><th>Wann</th><th>Erledigt</th></tr></thead><tbody>${body || `<tr><td></td><td>Keine offenen Punkte.</td><td></td><td></td><td></td></tr>`}</tbody></table>
   <table class="sp-fuss"><tr><th>Sitzung Ende / Protokollführer:</th><td>${esc([d.ende, d.protokoll].filter(Boolean).join(" / "))}</td></tr><tr><th>Verteiler:</th><td>${esc(d.verteiler)}</td></tr><tr><th>Nächste Sitzung:</th><td>${esc(d.naechste)}</td></tr></table>
   <p class="sp-copy">© Copyright by Fahrni Fassadensysteme AG · ${esc(proj ? p.name : d.bereich)} · ${esc(title)}</p></div>`;
  const el = $("#print"); el.innerHTML = html;
  const old = document.title; document.title = [title.replace(" / ", " "), proj ? p.name : d.bereich].join(" ");
  const done = () => { document.title = old; el.innerHTML = ""; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  const img = el.querySelector("img");
  if (img && !img.complete) img.onload = img.onerror = () => window.print(); else window.print();
}

/* ---------- Offerte ---------- */
// Brief und Zusammenstellung wie die bisherigen Fahrni-Offerten. Interne Zahlen kommen nicht hinein.
const OFF_FIELDS = [["sachbearbeiter", "Es schreibt Ihnen", 0], ["bereich", "Geschäftsbereich", 0], ["kontakt", "Kontakt (E-Mail, Telefon)", 2], ["ort", "Ort vor dem Datum", 0],
  ["empfaenger", "Empfänger (Adresse)", 4], ["objekt", "Objekt", 0], ["betreff", "Betrifft", 0], ["anrede", "Anrede", 0], ["brieftext", "Brieftext", 6], ["gruss", "Gruss", 0],
  ["unterschrift1", "Unterschrift links", 0], ["funktion1", "Funktion links", 0], ["unterschrift2", "Unterschrift rechts (optional)", 0], ["funktion2", "Funktion rechts", 0],
  ["bemerkungen", "Bemerkungen unter der Zusammenstellung (optional, z. B. Konditionen, Vorbehalte, Gültigkeit)", 3]];
function offerDefaults(o) {
  const p = PROJ, h = p.head || {};
  if (!o.empfaenger) o.empfaenger = h.besteller || h.bauherr || h.eingabe || "";
  if (!o.objekt) o.objekt = [p.name, p.ort].filter(Boolean).join(", ");
  if (!o.betreff) o.betreff = "Offerte" + (h.bkp_text ? " " + h.bkp_text : "");
  if (!o.sachbearbeiter) o.sachbearbeiter = ME.name;
  if (!o.unterschrift1) o.unterschrift1 = ME.name;
  return o;
}
async function vOfferte() {
  const V = shell("offerte"), ro = !canEdit();
  const s = S(); s.offerte = offerDefaults(s.offerte || {});
  const o = s.offerte;
  const [list, E] = await Promise.all([api("GET", `/api/projekte/${PROJ.id}/offerten`), api("GET", `/api/projekte/${PROJ.id}/offerte-entwurf`)]), T = E.summe;
  const fld = ([k, l, rows]) => `<div class="field${rows ? " wide" : ""}"><label for="o-${k}">${esc(l)}</label>${rows ? `<textarea id="o-${k}" data-o="${k}" rows="${rows}" ${ro ? "disabled" : ""}>${esc(o[k] || "")}</textarea>` : `<input id="o-${k}" data-o="${k}" value="${esc(o[k] || "")}" ${ro ? "disabled" : ""}>`}</div>`;
  V.innerHTML = projHeader() + `<div class="grid2 offer">
   <form class="card" id="of"><div class="spread"><h3>Brief und Textbausteine</h3><span class="saved" id="osaved"></span></div>
    <p class="hint">Seite 1 ist der Brief, danach folgt die Zusammenstellung der Positionen mit Anzahl, Einheitspreis und Zwischentotal. Kosten, Stunden und Deckungsbeitrag erscheinen nicht.</p>
    <div class="fields of-fields">${OFF_FIELDS.map(fld).join("")}</div>
    <div class="row" style="margin-top:12px"><label><input type="checkbox" id="o-mm" ${o.mit_massen ? "checked" : ""} ${ro ? "disabled" : ""}> Breite × Höhe in der Beschreibung</label>
     <label><input type="checkbox" id="o-mo" ${o.mit_ort ? "checked" : ""} ${ro ? "disabled" : ""}> Ort / Bemerkung der Position</label></div></form>
   <div><div class="card"><h3>Offertsumme</h3><table class="kv"><tr><td>Positionen</td><td class="n">${E.positionen?.length || 0}${E.weggelassen ? ` (${E.weggelassen} mit Stück 0 weggelassen)` : ""}</td></tr><tr><td>Netto exkl. MWST</td><td class="n">CHF ${chf(T.netto, 2)}</td></tr><tr><td>Netto inkl. MWST</td><td class="n"><b>CHF ${chf(T.inkl, 2)}</b></td></tr></table>
     <div class="row" style="margin-top:14px"><button class="btn" id="oprev">Entwurf drucken / PDF</button>${ro ? "" : `<button class="btn primary" id="omake">Offerte erstellen</button>`}</div>
     <p class="hint" style="margin-top:8px">Im Druckfenster wählst du den Drucker oder «Als PDF speichern». «Offerte erstellen» friert den heutigen Stand mit einer Nummer ein und setzt das Projekt auf «Offeriert». Spätere Änderungen an Positionen ändern diese Offerte nicht mehr.</p></div>
    <div class="card" style="margin-top:14px"><h3>Offertstände</h3>${list.length ? `<table class="kv of-list"><thead><tr><th>Nr.</th><th>Datum</th><th>Von</th><th class="n">inkl. MWST</th><th></th></tr></thead><tbody>
     ${list.map(x => `<tr><td>${x.nr}</td><td>${esc(when(x.created_at))}</td><td>${esc(x.created_by)}</td><td class="n">${chf(x.inkl, 2)}</td><td><button class="btn small" data-oid="${x.id}" style="white-space:nowrap">Drucken / PDF</button></td></tr>`).join("")}</tbody></table>`
     : `<p class="muted">Noch keine Offerte erstellt.</p>`}</div></div></div>`;
  $("#oprev").onclick = async () => { try { if (!ro) await saveOffer(); printOffer(await api("GET", `/api/projekte/${PROJ.id}/offerte-entwurf`), true); } catch (e) { fail(e); } };
  V.querySelectorAll("[data-oid]").forEach(b => b.onclick = async () => { try { const x = await api("GET", `/api/projekte/${PROJ.id}/offerten/${b.dataset.oid}`); printOffer(x.data, false); } catch (e) { fail(e); } });
  if (ro) return;
  let timer;
  const changed = () => { V.querySelectorAll("[data-o]").forEach(i => o[i.dataset.o] = i.value); o.mit_massen = $("#o-mm").checked; o.mit_ort = $("#o-mo").checked;
    $("#osaved").textContent = "Ungespeicherte Änderungen …"; clearTimeout(timer); timer = setTimeout(saveOffer, 800); };
  $("#of").oninput = changed; $("#of").onchange = changed; $("#of").onsubmit = e => e.preventDefault();
  async function saveOffer() {
    clearTimeout(timer);
    const out = await api("PUT", `/api/projekte/${PROJ.id}`, PROJ).catch(e => { fail(e); throw e; });
    PROJ = out; PROJ.settings.offerte = o; if ($("#osaved")) $("#osaved").textContent = "Gespeichert";
  }
  $("#omake").onclick = () => confirmDlg(`Offerte Nr. ${(list[0]?.nr || 0) + 1} mit dem heutigen Stand erstellen? Das Projekt wird auf «Offeriert» gesetzt.`, "Offerte erstellen", async () => {
    try { await saveOffer(); const x = await api("POST", `/api/projekte/${PROJ.id}/offerten`); await loadProject(PROJ.id); await vOfferte(); toast(`Offerte Nr. ${x.nr} erstellt.`); printOffer(x.data, false); } catch (e) { fail(e); } });
}
function renderOffer(d, draft) {
  const t = d.text || {}, m = d.summe, lines = v => esc(v || "").replace(/\n/g, "<br>");
  const para = v => (v || "").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(x => `<p>${lines(x)}</p>`).join("");
  const dt = new Date(d.datum + "T12:00:00").toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric" });
  const money = (v, cls = "") => `<td class="cur${cls}">CHF</td><td class="n${cls}">${chf(v, 2)}</td>`;
  const kontakt = (t.kontakt || "").split("\n").map(x => x.trim()).filter(Boolean);
  const sig = (n, f) => n ? `<div class="of-sig"><div>${esc(n)}</div><small>${esc(f || "")}</small></div>` : "";
  const nr = d.nr ? `Offerte Nr. ${d.nr}` : "ENTWURF";
  let html = `${draft ? `<div class="of-draft">ENTWURF · nicht versenden</div>` : ""}
   <div class="of-page1"><img class="of-kopf" src="brief-kopf.png" alt="fahrni fassadensysteme ag">
   <div class="of-top"><div class="of-to">${lines(t.empfaenger)}</div>
    <div class="of-from"><div class="of-who">${t.sachbearbeiter ? `<p>Es schreibt Ihnen:<br>${esc(t.sachbearbeiter)}</p>` : ""}${t.bereich ? `<p>Geschäftsbereich:<br>${esc(t.bereich)}</p>` : ""}
     ${kontakt.length ? `<p>Kontakt:<br>${kontakt.map(esc).join("<br>")}</p>` : ""}<p class="of-date">${esc(t.ort || "")}${t.ort ? ", " : ""}${dt}</p></div>
     <img class="of-adr" src="brief-adresse.png" alt="Fahrni Fassadensysteme AG, Bernstrasse 84, 3250 Lyss"></div></div>
   <table class="of-ref"><tr><th>Objekt:</th><td>${esc(t.objekt || d.projekt)}</td></tr><tr><th>Betrifft:</th><td>${esc(t.betreff)}${d.nr ? ` · ${nr}` : ""}</td></tr></table>
   <p>${esc(t.anrede)}</p>${para(t.brieftext)}<p class="of-gruss">${esc(t.gruss)}</p>
   <div class="of-sigs">${sig(t.unterschrift1, t.funktion1)}${sig(t.unterschrift2, t.funktion2)}</div></div>
   <div class="of-page2">
   <table class="of-pos"><thead><tr class="of-rep"><td colspan="7"><img class="of-kopf" src="brief-kopf.png" alt=""></td></tr><tr class="of-h2"><td colspan="7"><h2>Zusammenstellung:</h2></td></tr><tr><th>Pos</th><th>Beschreibung</th><th class="n">Anzahl</th><th colspan="2" class="n">Einheitspreis</th><th colspan="2" class="n">Zwischentotal</th></tr></thead><tbody>`;
  let sum = 0;
  for (const x of d.positionen) {
    sum += x.gp;
    const mass = t.mit_massen && x.b && x.h ? `B × H ${chf(x.b, 3)} × ${chf(x.h, 3)} m` : "";
    const head = x.titel || x.typ || "";
    const txt = [head && x.text !== head ? x.text : "", mass, t.mit_ort ? x.ort : ""].filter(Boolean);
    const anz = Number.isInteger(x.stk) ? chf(x.stk) : n3(x.stk); // EP gilt pro Stück
    html += `<tr><td class="b">${esc(x.pos)}</td><td><b>${esc(head || x.text || "")}</b>${txt.length ? "<br>" + txt.map(lines).join("<br>") : ""}</td><td class="n b">${anz}</td>${money(x.ep, " b")}${money(x.gp, " b")}</tr>`;
  }
  const minus = sum < 0;
  html += `<tr class="of-total"><td></td><td><b>${minus ? "Total Minderleistungen" : "Total"}</b></td><td></td><td></td><td class="n b">${minus ? "./." : ""}</td>${money(Math.abs(sum), " b")}</tr></tbody></table>`;
  // Abzüge wie im Brief: jede Stufe mit Zwischentotal, leere Stufen weglassen.
  const rows = [[`Brutto${m.brutto < 0 ? " (Minderpreis)" : ""}`, "", Math.abs(m.brutto)]];
  let z = m.brutto, k = 0;
  const step = (label, pct, v) => { if (!v) return; rows.push([label, pct, Math.abs(v), "ab"]); z -= v; rows.push([`Zwischentotal ${++k}`, "", Math.abs(z), "zt"]); };
  step("Rabatt", m.rabatt_pct, m.rabatt); step("Abzug pauschal", "", m.abzug_rabatt); step("Skonto", m.skonto_pct, m.skonto); step("Bauabzüge", m.bauabzug_pct, m.bauabzug); step("Abzug pauschal", "", m.pauschalabzug);
  if (rows.length > 1) rows.pop(); // letztes Zwischentotal ist das Netto
  rows.push(["Netto exkl. MWST", "", Math.abs(m.netto), "zt"], ["MWST", m.mwst_pct, Math.abs(m.mwst), "ab"], ["Netto inkl. MWST", "", Math.abs(m.inkl), "tot"]);
  const pct = v => v === "" || v == null ? "" : (+v).toLocaleString("de-CH", { maximumFractionDigits: 4, minimumFractionDigits: v % 1 ? 1 : 0 }) + "%";
  html += `<table class="of-sum">${rows.map(r => `<tr class="${r[3] || ""}"><td>${esc(r[0])}</td><td class="n">${pct(r[1])}</td>${money(r[2])}</tr>`).join("")}</table>
   ${t.bemerkungen ? `<div class="of-bem">${para(t.bemerkungen)}</div>` : ""}</div>`;
  return { html, title: [d.nr ? nr : "Offerte Entwurf", d.kalk_nr, d.projekt].filter(Boolean).join(" ") };
}
function printOffer(d, draft) {
  const { html, title } = renderOffer(d, draft);
  const el = $("#print"); el.innerHTML = `<div class="of">${html}</div>`;
  const old = document.title; document.title = title;
  const done = () => { document.title = old; el.innerHTML = ""; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  const imgs = [...el.querySelectorAll("img")].filter(i => !i.complete);
  if (!imgs.length) return window.print();
  let n = imgs.length; imgs.forEach(i => i.onload = i.onerror = () => { if (--n === 0) window.print(); });
}

async function saveProject() {
  try { const out = await api("PUT", `/api/projekte/${PROJ.id}`, PROJ); PROJ = out; toast("Gespeichert."); }
  catch (e) { if (e.status === 409) { toast("Jemand anderes hat das Projekt inzwischen geändert. Die aktuelle Version wird geladen."); await loadProject(PROJ.id); } else fail(e); }
}

/* ---------- Ansätze ---------- */
function vAnsaetze() {
  const V = shell("ansaetze"), s = S(), ro = !canEdit();
  V.innerHTML = projHeader(ro ? "" : `<div class="row"><button class="btn" id="tplLoad">Vorlage laden</button><button class="btn primary" id="tplSave">Als Projektvorlage speichern</button></div>`)
    + `<p class="muted">Gelten für alle Positionen dieses Projekts. Jede Änderung rechnet alle Preise neu und steht im Protokoll.</p><div id="aform"></div><div class="card" id="aprev"></div>`;
  const prev = () => { const T = totals(); $("#aprev").innerHTML = `<div class="eyebrow">Auswirkung</div><h3>Brutto CHF ${chf(T.br)}</h3>`; };
  ansForm($("#aform"), s, ro, false, () => { prev(); saveProject(); });
  prev();
  if (ro) return;
  $("#tplSave").onclick = () => confirmDlg("Ansätze, Regieansätze und Konditionen dieses Projekts als Vorlage für alle neuen Projekte speichern? Bestehende Projekte bleiben, wie sie sind.", "Als Vorlage speichern", async () => {
    try { await api("PUT", "/api/vorlage", s); toast("Projektvorlage gespeichert. Neue Projekte starten mit diesen Werten."); } catch (e) { fail(e); } });
  $("#tplLoad").onclick = () => confirmDlg("Ansätze, Regieansätze und Konditionen aus der Projektvorlage in dieses Projekt übernehmen? Die Preise werden neu gerechnet.", "Vorlage laden", async () => {
    try { const t = await api("GET", "/api/vorlage"); const keep = { zuschlaege: s.zuschlaege, pauschalabzug: s.pauschalabzug, pauschalabzug_note: s.pauschalabzug_note, abzug_rabatt: s.abzug_rabatt, abzug_rabatt_note: s.abzug_rabatt_note };
      PROJ.settings = { ...t, ...keep }; await saveProject(); vAnsaetze(); } catch (e) { fail(e); } });
}
// Projektvorlage: Startwerte für neue Projekte, ohne Projekt bearbeitbar.
async function vVorlage() {
  PROJ = null; const V = shell("vorlage"), ro = !canEdit();
  const t = await api("GET", "/api/vorlage");
  V.innerHTML = `<div class="spread"><div><h1>Projektvorlage</h1><div class="muted">Mit diesen Ansätzen, Regieansätzen und Konditionen startet jedes neue Projekt. Bestehende Projekte ändern sich nicht.</div></div>
    <span class="saved" id="tsaved"></span></div><div id="aform"></div>`;
  let timer;
  ansForm($("#aform"), t, ro, true, () => { clearTimeout(timer); $("#tsaved").textContent = "Ungespeicherte Änderungen …";
    timer = setTimeout(async () => { try { await api("PUT", "/api/vorlage", t); $("#tsaved").textContent = "Vorlage gespeichert"; } catch (e) { fail(e); } }, 600); });
}
// Formular für Ansätze, Zuschläge, Regie (und in der Vorlage die Konditionen).
function ansForm(el, s, ro, withCond, changed) {
  const dis = ro ? "disabled" : "";
  s.regie = s.regie || ME.defaults?.regie || { kat: [], zuschlaege: [], fahrzeuge: [], material: 0 };
  const R = s.regie;
  const f = (path, label, val, step) => `<div class="field"><label for="a-${path}">${label}</label><input class="n" id="a-${path}" data-p="${path}" type="number" step="${step || 1}" value="${val ?? 0}" ${dis}></div>`;
  const del = (k, i) => ro ? "" : `<button class="btn ghost small" data-rdel="${k}:${i}" aria-label="Zeile löschen">✕</button>`;
  const inp = (k, i, fld, v, num, label) => `<input ${num ? `class="n" type="number" step="any"` : ""} data-r="${k}:${i}:${fld}" value="${esc(v ?? "")}" aria-label="${label}" ${dis}>`;
  el.innerHTML = `
   <section class="card"><h3 style="margin-bottom:12px">Stundenansätze Kalkulation CHF/h</h3><div class="fields">${f("rates.blech", "Presswerk / Blech", s.rates.blech)}${f("rates.fab", "Fabrikation", s.rates.fab)}${f("rates.mon", "Montage", s.rates.mon)}${f("rates.glas", "Glaseinsatz", s.rates.glas)}${f("rates.tb", "TB / AVOR", s.rates.tb)}</div></section>
   <section class="card"><h3 style="margin-bottom:12px">Zuschläge Kalkulation %</h3><div class="fields">${f("transport", "Transport / Kran", s.transport, 0.1)}${f("tb.1", "TB/AVOR Stufe 1", s.tb["1"], 0.1)}${f("tb.2", "TB/AVOR Stufe 2", s.tb["2"], 0.1)}${f("tb.3", "TB/AVOR Stufe 3", s.tb["3"], 0.1)}${f("db", "Deckungsbeitrag", s.db, 0.1)}${f("finanz", "Betrieb + Finanz (Budget)", s.finanz, 0.1)}</div></section>
   ${withCond ? `<section class="card"><h3 style="margin-bottom:12px">Konditionen</h3><div class="fields">${f("rabatt", "Rabatt %", s.rabatt, 0.1)}${f("skonto", "Skonto %", s.skonto, 0.1)}${f("bauabzug", "Bauabzüge %", s.bauabzug, 0.0001)}${f("mwst", "MWST %", s.mwst, 0.1)}</div></section>` : ""}
   <section class="card"><div class="sec-h"><h3>Regieansätze</h3><span class="pill">getrennt von der Kalkulation</span></div>
    <p class="hint" style="margin:0 0 12px">${esc(R.quelle || "")}${R.quelle ? ". " : ""}Alle Werte lassen sich anpassen. Gilt für Regierapporte dieses ${withCond ? "neuen " : ""}Projekts.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Personalkategorie</th><th class="n">CHF/h</th><th></th></tr></thead><tbody>
     ${R.kat.map((k, i) => `<tr><td>${inp("kat", i, "t", k.t, 0, "Kategorie")}</td><td style="width:130px">${inp("kat", i, "v", k.v, 1, "Ansatz CHF pro Stunde")}</td><td>${del("kat", i)}</td></tr>`).join("")}</tbody></table></div>
    ${ro ? "" : `<button class="btn small" data-radd="kat" style="margin-top:8px">+ Kategorie</button>`}
    <h4 style="margin:18px 0 8px">Zuschläge auf die Stundenansätze</h4>
    <div class="tbl-wrap"><table><thead><tr><th>Zuschlag</th><th>Zeit</th><th class="n">%</th><th></th></tr></thead><tbody>
     ${R.zuschlaege.map((z, i) => `<tr><td>${inp("zuschlaege", i, "t", z.t, 0, "Zuschlag")}</td><td>${inp("zuschlaege", i, "zeit", z.zeit, 0, "Zeit")}</td><td style="width:110px">${inp("zuschlaege", i, "pct", z.pct, 1, "Prozent")}</td><td>${del("zuschlaege", i)}</td></tr>`).join("")}</tbody></table></div>
    ${ro ? "" : `<button class="btn small" data-radd="zuschlaege" style="margin-top:8px">+ Zuschlag</button>`}
    <h4 style="margin:18px 0 8px">Fahrzeuge und Transporte</h4>
    <div class="tbl-wrap"><table><thead><tr><th>Fahrzeug</th><th class="n">CHF</th><th>pro</th><th></th></tr></thead><tbody>
     ${R.fahrzeuge.map((x, i) => `<tr><td>${inp("fahrzeuge", i, "t", x.t, 0, "Fahrzeug")}</td><td style="width:110px">${inp("fahrzeuge", i, "v", x.v, 1, "Betrag CHF")}</td><td style="width:130px">${inp("fahrzeuge", i, "einh", x.einh, 0, "Einheit")}</td><td>${del("fahrzeuge", i)}</td></tr>`).join("")}</tbody></table></div>
    ${ro ? "" : `<button class="btn small" data-radd="fahrzeuge" style="margin-top:8px">+ Fahrzeug</button>`}
    <div class="fields" style="margin-top:16px;max-width:280px;grid-template-columns:1fr"><div class="field"><label for="r-mat">Materialzuschlag Regie %</label><input class="n" id="r-mat" type="number" step="0.1" value="${R.material ?? 0}" ${dis}></div></div></section>`;
  if (ro) return;
  el.querySelectorAll("[data-p]").forEach(x => x.onchange = () => { const [a, b] = x.dataset.p.split("."); if (b) s[a][b] = +x.value; else s[a] = +x.value; changed(); });
  el.querySelectorAll("[data-r]").forEach(x => x.onchange = () => { const [k, i, fld] = x.dataset.r.split(":"); R[k][+i][fld] = x.type === "number" ? +x.value : x.value; changed(); });
  el.querySelectorAll("[data-rdel]").forEach(b => b.onclick = () => { const [k, i] = b.dataset.rdel.split(":"); R[k].splice(+i, 1); changed(); ansForm(el, s, ro, withCond, changed); });
  el.querySelectorAll("[data-radd]").forEach(b => b.onclick = () => { const k = b.dataset.radd; R[k].push(k === "kat" ? { t: "Neue Kategorie", v: 0 } : k === "zuschlaege" ? { t: "Neuer Zuschlag", zeit: "", pct: 0 } : { t: "Neues Fahrzeug", v: 0, einh: "km" }); changed(); ansForm(el, s, ro, withCond, changed); });
  $("#r-mat").onchange = e => { R.material = +e.target.value; changed(); };
}

/* ---------- Kopfdaten ---------- */
async function vKopfdaten() {
  await people();
  const V = shell("kopfdaten"), p = PROJ, h = p.head || {}, ro = !canEdit() ? "disabled" : "", ra = canAssign(p) ? "" : "disabled";
  const popt = cur => `<option value="0">–</option>` + PEOPLE.map(x => `<option value="${x.id}" ${x.id === cur ? "selected" : ""}>${esc(x.name)}</option>`).join("") + (cur && !personName(cur) ? `<option value="${cur}" selected>(inaktiv)</option>` : "");
  V.innerHTML = projHeader() + `<form class="card" id="kf"><h3 style="margin-bottom:6px">Zuständigkeit und Berechtigung</h3>
   <p class="hint" style="margin-bottom:10px">Das Projekt sehen: PL, Stellvertretung, wer es angelegt hat, Benutzer mit Sicht auf diesen Standort oder diese Abteilung, Geschäftsleitung und Administrator.${ra ? " Ändern können das nur PL, Stv. PL, Geschäftsleitung und Administrator." : ""}</p>
   <div class="fields" style="margin-bottom:18px"><div class="field"><label for="k-pl">Projektleiter (PL)</label><select id="k-pl" ${ra}>${popt(p.pl)}</select></div>
   <div class="field"><label for="k-stv">Stellvertretung PL</label><select id="k-stv" ${ra}>${popt(p.stv)}</select></div>
   <div class="field"><label for="k-sto">Standort</label><input id="k-sto" list="k-stol" value="${esc(p.standort)}" ${ra}><datalist id="k-stol">${uniq(PEOPLE.map(x => x.standort)).map(x => `<option value="${esc(x)}">`).join("")}</datalist></div>
   <div class="field"><label for="k-abt">Abteilung</label><input id="k-abt" list="k-abtl" value="${esc(p.abteilung)}" ${ra}><datalist id="k-abtl">${uniq(PEOPLE.map(x => x.abteilung)).map(x => `<option value="${esc(x)}">`).join("")}</datalist></div></div>
   <h3 style="margin-bottom:10px">Projekt</h3><div class="fields">
   <div class="field wide"><label for="k-name">Projekt / Objekt</label><input id="k-name" value="${esc(p.name)}" required ${ro}></div>
   <div class="field"><label for="k-nr">Kalk-Nr.</label><input id="k-nr" value="${esc(p.kalk_nr)}" ${ro}></div><div class="field"><label for="k-ort">Ort</label><input id="k-ort" value="${esc(p.ort)}" ${ro}></div>
   <div class="field"><label for="k-st">Status</label><select id="k-st" ${ro}>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === p.status ? "selected" : ""}>${v}</option>`).join("")}</select></div>
   ${HEAD.map(([k, l]) => `<div class="field"><label for="h-${k}">${l}</label><input id="h-${k}" data-h="${k}" value="${esc(h[k] || "")}" ${ro}></div>`).join("")}
   <div class="field wide"><label for="h-notiz">Notizen</label><input id="h-notiz" data-h="notiz" value="${esc(h.notiz || "")}" ${ro}></div></div>
   ${ro ? "" : `<div class="row" style="margin-top:14px"><button class="btn primary">Speichern</button><button class="btn" type="button" id="arch">${p.archived ? "Aus dem Archiv holen" : "Archivieren"}</button>${ME.role === "admin" ? `<button class="btn" type="button" id="delPr" style="color:var(--bad)">Projekt löschen</button>` : ""}</div>`}</form>`;
  if (ro) return;
  $("#kf").onsubmit = e => { e.preventDefault(); p.pl = +$("#k-pl").value; p.stv = +$("#k-stv").value; p.standort = $("#k-sto").value.trim(); p.abteilung = $("#k-abt").value.trim(); p.name = $("#k-name").value; p.kalk_nr = $("#k-nr").value; p.ort = $("#k-ort").value; p.status = $("#k-st").value;
    const nh = { ...h }; V.querySelectorAll("[data-h]").forEach(i => nh[i.dataset.h] = i.value); p.head = nh; saveProject().then(vKopfdaten); };
  $("#arch").onclick = () => { p.archived = !p.archived; saveProject().then(vKopfdaten); };
  if ($("#delPr")) $("#delPr").onclick = () => confirmDlg(`Projekt «${p.name}» mit allen Positionen endgültig löschen? Das lässt sich nur über eine Sicherung zurückholen.`, "Endgültig löschen", async () => {
    try { await api("DELETE", `/api/projekte/${p.id}`); location.hash = "#/projekte"; } catch (e) { fail(e); } });
}

/* ---------- Protokoll ---------- */
async function vProtokoll() {
  const V = shell("protokoll"); const a = await api("GET", `/api/projekte/${PROJ.id}/protokoll`);
  V.innerHTML = projHeader() + `<div class="tbl-wrap"><table><thead><tr><th>Zeit</th><th>Wer</th><th>Was</th><th>Details</th></tr></thead><tbody>${
    a.map(x => `<tr><td class="mono">${when(x.ts)}</td><td>${esc(x.user)}</td><td>${esc(x.entity)} ${esc(x.action)}</td><td class="muted">${esc(x.detail)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Noch keine Einträge.</td></tr>`}</tbody></table></div>`;
}

/* ---------- Benutzer ---------- */
async function vBenutzer() {
  PROJ = null; const V = shell("benutzer"); const us = await api("GET", "/api/benutzer");
  const roles = ROLES; PEOPLE = null;
  const stl = uniq(us.map(u => u.standort)), abl = uniq(us.map(u => u.abteilung));
  V.innerHTML = `<div><div class="eyebrow">Administration</div><h1>Benutzer</h1><p class="muted">Nur angemeldete Benutzer haben Zugriff. Neue Benutzer müssen ihr Passwort bei der ersten Anmeldung ändern.</p></div>
   <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Benutzername</th><th>Rolle</th><th>Standort</th><th>Abteilung</th><th>Sieht Projekte</th><th>Aktiv</th><th></th></tr></thead><tbody>${us.map(u => `<tr>
    <td><input data-u="${u.id}" data-f="name" value="${esc(u.name)}" aria-label="Name"></td><td class="mono">${esc(u.username)}</td>
    <td><select data-u="${u.id}" data-f="role" aria-label="Rolle">${Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === u.role ? "selected" : ""}>${v}</option>`).join("")}</select></td>
    <td><input data-u="${u.id}" data-f="standort" list="stl" value="${esc(u.standort)}" aria-label="Standort" style="min-width:110px"></td>
    <td><input data-u="${u.id}" data-f="abteilung" list="abl" value="${esc(u.abteilung)}" aria-label="Abteilung" style="min-width:110px"></td>
    <td>${u.role === "admin" || u.role === "gl" ? `<span class="muted">alle (Rolle)</span>` : `<select data-u="${u.id}" data-f="sicht" aria-label="Sieht Projekte">${Object.entries(SICHT).map(([k, v]) => `<option value="${k}" ${k === u.sicht ? "selected" : ""}>${v}</option>`).join("")}</select>`}</td>
    <td><input type="checkbox" data-u="${u.id}" data-f="active" ${u.active ? "checked" : ""} aria-label="aktiv"></td>
    <td><button class="btn small" data-pw="${u.id}">Passwort zurücksetzen</button></td></tr>`).join("")}</tbody></table></div>
   <datalist id="stl">${stl.map(x => `<option value="${esc(x)}">`).join("")}</datalist><datalist id="abl">${abl.map(x => `<option value="${esc(x)}">`).join("")}</datalist>
   <p class="hint">Jeder sieht die Projekte, bei denen er PL oder Stellvertretung ist oder die er angelegt hat. «Sieht Projekte» erweitert das auf die ganze Abteilung, den ganzen Standort oder alle. Geschäftsleitung und Administrator sehen immer alles.</p>
   <p class="hint">Rolle «Produktion» sieht nur freigegebene Stücklisten, ohne Preise und Kalkulation. Abteilung «Presswerk» sieht nur Blech/Stahl und die Tafeln, «Metallbau» nur Zusammenbau, Stab, SSG, Einsatz und Befestigung, andere Abteilungen alles. Rolle «Konstruktion» bearbeitet Stücklisten und sieht die TA-Struktur (nur lesen), aber keine Preise, Budgets, Offerten oder Kalkulation. Welche Projekte, bestimmt die Sicht (eigene, Abteilung, Standort, alle).</p>
   <form class="card" id="nu"><h3 style="margin-bottom:10px">Benutzer hinzufügen</h3><div class="fields">
    <div class="field"><label for="nu-n">Name</label><input id="nu-n" required></div><div class="field"><label for="nu-u">Benutzername</label><input id="nu-u" required autocomplete="off"></div>
    <div class="field"><label for="nu-r">Rolle</label><select id="nu-r">${Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === "kalkulation" ? "selected" : ""}>${v}</option>`).join("")}</select></div>
    <div class="field"><label for="nu-s">Standort</label><input id="nu-s" list="stl"></div><div class="field"><label for="nu-a">Abteilung</label><input id="nu-a" list="abl"></div>
    <div class="field"><label for="nu-v">Sieht Projekte</label><select id="nu-v">${Object.entries(SICHT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
    <div class="field"><label for="nu-p">Startpasswort</label><input id="nu-p" class="mono" required minlength="10"></div></div>
    <div class="err" id="nu-e"></div><button class="btn primary">Hinzufügen</button></form>`;
  const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), b => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
  $("#nu-p").value = rnd();
  V.querySelectorAll("[data-u]").forEach(el => el.onchange = async () => { const id = +el.dataset.u, u = us.find(x => x.id === id);
    u[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value;
    try { await api("PUT", `/api/benutzer/${id}`, { name: u.name, role: u.role, active: u.active, standort: u.standort, abteilung: u.abteilung, sicht: u.sicht }); toast("Gespeichert."); } catch (e) { fail(e); vBenutzer(); } });
  V.querySelectorAll("[data-pw]").forEach(b => b.onclick = async () => { const pw = rnd();
    try { await api("POST", `/api/benutzer/${b.dataset.pw}/passwort`, { password: pw }); const d = $("#dlg");
      d.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px"><h3>Neues Startpasswort</h3><p class="mono" style="font-size:1.3rem;user-select:all">${pw}</p><p class="hint">Gib es der Person persönlich weiter. Sie muss es bei der Anmeldung ändern.</p><button class="btn primary">OK</button></form>`; d.showModal(); }
    catch (e) { fail(e); } });
  $("#nu").onsubmit = async e => { e.preventDefault();
    try { await api("POST", "/api/benutzer", { name: $("#nu-n").value, username: $("#nu-u").value, role: $("#nu-r").value, password: $("#nu-p").value, standort: $("#nu-s").value, abteilung: $("#nu-a").value, sicht: $("#nu-v").value });
      toast(`Benutzer angelegt. Startpasswort: ${$("#nu-p").value}`); vBenutzer(); } catch (err) { $("#nu-e").textContent = err.message; } };
}

/* ---------- Router ---------- */
async function loadProject(id) {
  EDIT = null;
  const [p, ps] = await Promise.all([api("GET", `/api/projekte/${id}`), api("GET", `/api/projekte/${id}/positionen`)]);
  PROJ = p; POS = ps;
}
async function route() {
  if (!ME) return;
  if (ME.must_change) { showChangePw(true); return; }
  const h = location.hash.replace(/^#\/?/, "").split("/");
  try {
    if (h[0] === "passwort") return showChangePw(false);
    if (ME.role === "produktion") { // nur freigegebene Stücklisten, keine Kosten
      if (h[0] === "p" && h[1]) { const id = +h[1]; if (!PROJ || PROJ.id !== id) { PROJ = await api("GET", `/api/projekte/${id}`); POS = []; }
        return h[2] === "sl" && h[3] ? await vSL(h[3]) : await vSLListe(); }
      return await vProdProjekte();
    }
    if (ME.role === "konstruktion") { // Stücklisten bearbeiten, TA-Struktur lesen, keine Preise
      if (h[0] === "p" && h[1]) { const id = +h[1]; if (!PROJ || PROJ.id !== id || !POS) await loadProject(id);
        return h[2] === "ta" ? await vTA() : h[2] === "sl" && h[3] ? await vSL(h[3]) : await vSLListe(); }
      return await vProdProjekte();
    }
    if (h[0] === "benutzer" && ME.role === "admin") return await vBenutzer();
    if (h[0] === "vorlage") return await vVorlage();
    if (h[0] === "dashboard") return await vDashboard();
    if (h[0] === "sitzungen") return h[1] ? await vSitzung(h[1]) : await vSitzListe();
    if (h[0] === "p" && h[1]) {
      const id = +h[1];
      if (!PROJ || PROJ.id !== id || h[2] === "positionen") await loadProject(id);
      const v = h[2] || "positionen";
      if (v === "erfassung") return vErfassung(h[3]);
      if (v === "abschluss") return await vAbschluss(h[3]);
      if (v === "detailbudget") return vDetail(h[3]);
      if (v === "cockpit") return await vCockpit();
      if (v === "offerte") return await vOfferte();
      if (v === "ta") return await vTA();
      if (v === "sl") return await vSL(h[3]);
      if (v === "sitzungen") return await vSitzungen(h[3]);
      if (v === "ansaetze") return vAnsaetze();
      if (v === "kopfdaten") return await vKopfdaten();
      if (v === "protokoll") return await vProtokoll();
      return vPositionen();
    }
    return await vProjekte();
  } catch (e) { if (e.status === 404) { toast("Nicht gefunden."); location.hash = "#/projekte"; } else if (ME) fail(e); }
}
window.addEventListener("hashchange", async () => {
  if (dirty && EDIT) await save(EDIT); // ungespeicherte Eingaben nicht verlieren
  route();
});
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
async function start() {
  if (!ME) { try { ME = (await api("GET", "/api/me")).user; } catch (e) { return; } }
  route();
}
start();
