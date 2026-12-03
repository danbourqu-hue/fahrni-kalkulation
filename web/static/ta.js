"use strict";
/* TA-Struktur: Baugruppen (BGR) und Teilabschnitte (TA) eines Projekts.
   Der PL ordnet LV-Positionen zu; Menge, Stunden und Termine rechnet die App aus den Positionen.
   Gespeichert wird nur, was eingegeben ist (Zuordnung, Montage-Ende, Handeingaben, Status …). */

let TA = null, taTimer = null, taFocus = null;
const TA_CFG = { mon: 10, puf_prod: 2, puf_tb: 10, std: 8, pers_prod: 3, pers_tb: 1, arbeitstage: false };
const TA_ST = ["offen", "in Arbeit", "unterbrochen", "abgeschlossen"];
const TA_PH = [["tb", "TB", "tbs", "tbe"], ["prod", "Produktion", "ps", "pe"], ["mon", "Montage", "ms", "me"]];
const TA_H = [["tb", "TB"], ["blech", "Presswerk"], ["fab", "Metallbau"]];
const TA_D = [["tbs", "TB Start"], ["tbe", "TB Ende"], ["ps", "Prod. Start"], ["pe", "Prod. Ende"], ["ms", "Mont. Start"], ["me", "Mont. Ende"]];
const TA_UI = { termine: true, panel: true, pf: "frei", pq: "", sel: new Set(), hl: null, zu: {} };
const taUid = () => Math.random().toString(36).slice(2, 10);
const taEmpty = () => ({ cfg: { ...TA_CFG }, head: { visum: "" }, groups: [] });
const taCfg = () => ({ ...TA_CFG, ...(TA.data.cfg || {}) });

/* ---------- Positionsnummern und Bereiche ---------- */
const pkey = s => (String(s || "").match(/\d+/g) || []).map(Number);
function kcmp(a, b, trunc) { const n = trunc ? b.length : Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) { const x = a[i] ?? -1, y = b[i] ?? -1; if (x !== y) return x < y ? -1 : 1; } return 0; }
// «552.109 - 552.115, 552.117», «552.121+-122», «553.351 - 553-352», «551.197 bis 551.206»
function taSpec(t) {
  const s = String(t || "").replace(/[–—]/g, "-").replace(/\bbis\b/gi, "-").replace(/(^|[^.\d])(\d{3})-(\d{3})(?![.\d])/g, "$1$2.$3");
  const R = []; let prev = null, range = false;
  for (const tk of s.match(/\d+(?:\.\d+)*|-/g) || []) {
    if (tk === "-") { if (prev) range = true; continue; }
    let k = pkey(tk);
    if (range && prev) { if (k.length < prev.length) k = prev.slice(0, prev.length - k.length).concat(k); R[R.length - 1][1] = k; range = false; prev = null; continue; }
    range = false; R.push([k, k]); prev = k;
  }
  return R.filter(([a]) => a.length >= 2);
}
const inSpec = (p, R) => { const k = pkey(p.pos); return k.length >= 2 && R.some(([a, b]) => kcmp(k, a) >= 0 && kcmp(k, b, true) <= 0); };
// Positionen als kurze Bereiche schreiben: aufeinanderfolgende Nummern werden zu «von - bis».
// Überschriften ohne Stückzahl (z. B. 551.400) unterbrechen einen Bereich nicht.
function taCompress(ids) {
  const nums = [...new Set(POS.filter(p => pkey(p.pos).length >= 2).map(p => p.pos))].sort((a, b) => kcmp(pkey(a), pkey(b)));
  const inc = new Set(POS.filter(p => ids.has(p.id)).map(p => p.pos)), live = new Set(POS.filter(p => +p.stk).map(p => p.pos)), out = []; let run = null;
  nums.forEach(n => { if (inc.has(n)) { if (!run) run = [n, n]; else run[1] = n; } else if (run && live.has(n)) { out.push(run); run = null; } });
  if (run) out.push(run);
  return out.map(([a, b]) => a === b ? a : a + " - " + b).join(", ");
}

/* ---------- Termine ---------- */
const dParse = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; };
const dStr = d => d.toISOString().slice(0, 10);
function dAdd(s, n, work) { const d = dParse(s); if (!d) return ""; if (!work) { d.setUTCDate(d.getUTCDate() + n); return dStr(d); }
  const st = n < 0 ? -1 : 1; let k = Math.abs(n); while (k > 0) { d.setUTCDate(d.getUTCDate() + st); const w = d.getUTCDay(); if (w !== 0 && w !== 6) k--; } return dStr(d); }
function kw(s) { const d = dParse(s); if (!d) return ""; const t = new Date(d); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); }
const dFmt = s => { const d = dParse(s); return d ? d.toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "UTC" }) : ""; };

/* ---------- Berechnung ---------- */
function taHP() { const r = (S().rates || {}).tb || 0, M = new Map();
  POS.forEach(p => { const q = +p.stk || 0;
    if (p.kh) { const k = p.kh; M.set(p.id, { tb: (k.tb || 0) * q, blech: (k.blech || 0) * q, fab: (k.fab || 0) * q, mon: (k.mon || 0) * q, stk: q, m2: p.b && p.h ? p.b * p.h * q : 0 }); return; } // Konstruktion: Stunden vom Server, ohne Preise
    const c = calcP(p); M.set(p.id, { tb: r ? c.tb * q / r : 0, blech: (c.hrs.blech || 0) * q, fab: (c.hrs.fab || 0) * q, mon: (c.hrs.mon || 0) * q, stk: q, m2: c.m2 }); });
  return M; }
function taCalc(t, HP, cfg) {
  const R = taSpec(t.lv), share = Math.max(0, t.pct ?? 100) / 100, o = t.ovr || {}, od = o.d || {};
  const ps = R.length ? POS.filter(p => inSpec(p, R)) : [];
  const c = { ps, share, calc: { tb: 0, blech: 0, fab: 0, mon: 0 }, stk: 0, m2: 0, d: {}, dc: {} };
  ps.forEach(p => { const h = HP.get(p.id); for (const k in c.calc) c.calc[k] += h[k] * share; c.stk += h.stk * share; c.m2 += h.m2 * share; });
  TA_H.forEach(([k]) => c[k] = o[k] != null && o[k] !== "" ? +o[k] : c.calc[k]);
  const W = cfg.arbeitstage, step = (k, v) => { c.dc[k] = v; c.d[k] = od[k] || v; };
  c.d.me = c.dc.me = t.me || "";
  step("ms", dAdd(c.d.me, -cfg.mon, W));
  step("pe", dAdd(c.d.ms, -cfg.puf_prod, W));
  step("ps", dAdd(c.d.pe, -Math.ceil((c.blech + c.fab) / (cfg.std * cfg.pers_prod || 8)), W));
  step("tbe", dAdd(c.d.ps, -cfg.puf_tb, W));
  step("tbs", dAdd(c.d.tbe, -Math.ceil(c.tb / (cfg.std * cfg.pers_tb || 8)), W));
  c.menge = o.menge || (ps.length ? n3(Math.round(c.stk * 10) / 10) + " Stk" + (c.m2 ? " · " + chf(c.m2) + " m²" : "") : "");
  return c;
}
function taAll() {
  const cfg = taCfg(), HP = taHP(), share = new Map(), C = new Map();
  TA.data.groups.forEach(g => g.items.forEach(t => { const c = taCalc(t, HP, cfg); C.set(t.k, c); c.ps.forEach(p => share.set(p.id, (share.get(p.id) || 0) + c.share)); }));
  const act = POS.filter(p => (+p.stk || 0) > 0), bud = { tb: 0, blech: 0, fab: 0 }, frei = { tb: 0, blech: 0, fab: 0 };
  act.forEach(p => { const h = HP.get(p.id), s = share.get(p.id) || 0; for (const k in bud) { bud[k] += h[k]; if (s < 1) frei[k] += h[k] * (1 - s); } });
  const sum = { tb: 0, blech: 0, fab: 0 }; C.forEach(c => { for (const k in sum) sum[k] += c[k]; });
  const offen = act.filter(p => !(share.get(p.id) > 0)), teil = act.filter(p => { const s = share.get(p.id) || 0; return s > 0 && s < 0.999; }), mehr = act.filter(p => (share.get(p.id) || 0) > 1.001);
  const now = today(), spaet = [];
  TA.data.groups.forEach(g => g.items.forEach(t => { const c = C.get(t.k), st = t.st || {};
    TA_PH.forEach(([ph, n, a, b]) => { if (c.d[b] && c.d[b] < now && (st[ph] || 0) < 3) spaet.push({ t, n, d: c.d[b] }); else if (c.d[a] && c.d[a] < now && !(st[ph] > 0)) spaet.push({ t, n: n + " (Start)", d: c.d[a] }); }); }));
  return { cfg, HP, C, share, act, bud, frei, sum, offen, teil, mehr, spaet };
}

/* ---------- Laden und Speichern ---------- */
async function taLoad() { const t = await api("GET", `/api/projekte/${PROJ.id}/ta`); TA = { version: t.version, by: t.updated_by, at: t.updated_at, pid: PROJ.id, data: t.data && t.data.groups ? t.data : taEmpty() }; }
function taChanged(full) { clearTimeout(taTimer); const s = $("#ta-saved"); if (s) { s.textContent = "Nicht gespeichert"; s.classList.add("dirty"); }
  taTimer = setTimeout(taSave, 700); full ? taRender() : setTimeout(taRender, 0); }
async function taSave() {
  clearTimeout(taTimer);
  try { const t = await api("PUT", `/api/projekte/${PROJ.id}/ta`, { version: TA.version, data: TA.data }); TA.version = t.version; TA.at = t.updated_at; TA.by = t.updated_by;
    const s = $("#ta-saved"); if (s) { s.textContent = "Gespeichert " + when(t.updated_at); s.classList.remove("dirty"); } }
  catch (e) { if (e.status === 409) { toast("Jemand anderes hat die TA-Struktur inzwischen geändert. Die aktuelle Version wird geladen."); await taLoad(); taRender(); } else fail(e); }
}
window.addEventListener("beforeunload", e => { if (taTimer && $("#ta-saved")?.classList.contains("dirty")) { taSave(); e.preventDefault(); e.returnValue = ""; } });
window.addEventListener("hashchange", () => { if ($("#ta-saved")?.classList.contains("dirty")) taSave(); });

/* ---------- Vorschlag aus dem LV ---------- */
// Pro LV-Kapitel eine Baugruppe; darin ein Teilabschnitt pro Elementart (Typ, sonst Kürzel im Text wie PR-01, TÜ-03)
// oder LV-Gruppe. Überschriften ohne Stückzahl liefern die Bezeichnungen.
function taVorschlag() {
  const L = POS.filter(p => pkey(p.pos).length >= 2).sort((a, b) => kcmp(pkey(a.pos), pkey(b.pos)) || (a.edv || 0) - (b.edv || 0));
  const kap = new Map(); L.forEach(p => { const k = pkey(p.pos)[0]; if (!kap.has(k)) kap.set(k, []); kap.get(k).push(p); });
  const cut = t => { t = String(t || "").trim(); const i = t.search(/[,;:]/); t = i > 8 ? t.slice(0, i) : t; return t.length > 60 ? t.slice(0, 57) + "…" : t; };
  const art = p => p.typ || (String(p.text || "").match(/^([A-ZÄÖÜ]{1,4})[-\s]?\d/) || [])[1] || shortGrp(p.grp) || "";
  const groups = []; let gi = 0;
  kap.forEach((ps, k) => {
    const letter = String.fromCharCode(65 + (gi++ % 26)), items = []; let run = null, head = "", kname = "";
    ps.forEach(p => {
      if (!(+p.stk)) { const t = cut(p.text || p.typtitle); if (t.length > 6) { if (/\.0+$/.test(p.pos) && !kname) kname = t; else head = t; } return; }
      const key = art(p);
      if (!run || run.key !== key) { run = { key, name: head && !items.some(r => r.name === head) ? head : key, ids: new Set() }; items.push(run); }
      run.ids.add(p.id);
    });
    if (!items.length) return;
    groups.push({ k: taUid(), code: letter, name: kname || "Kapitel " + k,
      items: items.map((r, i) => ({ k: taUid(), code: letter + String((i + 1) * 10).padStart(3, "0"), name: r.name || "Teilabschnitt " + (i + 1), lv: taCompress(r.ids), pct: 100 })) });
  });
  const ohne = POS.filter(p => +p.stk && pkey(p.pos).length < 2);
  if (ohne.length) toast(`${ohne.length} Positionen ohne Positionsnummer sind nicht im Vorschlag. Sie stehen rechts unter «nicht zugeordnet».`);
  return groups;
}

/* ---------- Seite ---------- */
async function vTA() {
  if (!TA || TA.pid !== PROJ.id) await taLoad();
  try { await people(); } catch (e) { /* Namen fehlen dann in der Auswahl */ }
  taRender();
}
function taRender() {
  if (!/\/ta$/.test(location.hash)) return;
  const act = document.activeElement; if (act && act.dataset && act.dataset.f) taFocus = { f: act.dataset.f, s: act.selectionStart };
  const V = shell("ta"), A = taAll(), ro = !canEdit(), G = TA.data.groups;
  V.classList.add("wide");
  V.innerHTML = projHeader(`<div class="row">${ro ? "" : `<button class="btn" id="ta-vor">Vorschlag aus dem LV</button><button class="btn" id="ta-imp">Excel einlesen</button><input type="file" id="ta-file" accept=".xlsx,.xlsm" hidden>`}
     <button class="btn" id="ta-xls">Excel-Export</button><button class="btn" id="ta-prt">Drucken</button>${ro ? "" : `<button class="btn" id="ta-cfg">Vorgaben</button>`}</div>`)
    + taKontrolle(A)
    + `<div class="ta-bar"><div class="row"><button class="chip" id="ta-tt" aria-pressed="${TA_UI.termine}">Termine</button><button class="chip" id="ta-tp" aria-pressed="${TA_UI.panel}">Positionsliste</button>
       <span class="hint">${G.length ? "Gelb = von Hand überschrieben, ↺ setzt auf den berechneten Wert zurück." : ""}</span></div><span class="hint" id="ta-saved">${TA.at ? "Gespeichert " + when(TA.at) + (TA.by ? " · " + esc(TA.by) : "") : "Noch nicht gespeichert"}</span></div>
     <div class="ta-main${TA_UI.panel ? "" : " nopanel"}"><div class="ta-left">${G.length ? taTable(A, ro) : taLeer(ro)}</div>${TA_UI.panel ? `<aside class="ta-panel card" id="ta-panel">${taPanel(A, ro)}</aside>` : ""}</div>`;
  taWire(V, A, ro);
  if (taFocus) { const el = V.querySelector(`[data-f="${CSS.escape(taFocus.f)}"]`); if (el) { el.focus(); try { if (taFocus.s != null && el.setSelectionRange) el.setSelectionRange(taFocus.s, taFocus.s); } catch (e) { /* Datumsfeld */ } } taFocus = null; }
}
function taLeer(ro) {
  return `<div class="card empty"><h3>Noch keine TA-Struktur</h3><p class="muted">${ro ? "Der PL hat noch keine TA-Struktur angelegt." : `Am schnellsten: <b>Vorschlag aus dem LV</b> erzeugt pro LV-Kapitel eine Baugruppe und pro LV-Gruppe einen Teilabschnitt. Danach umbenennen, Positionen verschieben und das Montage-Ende eintragen.<br>Eine bestehende TA-Struktur (Excel) lässt sich mit <b>Excel einlesen</b> übernehmen.`}</p>
    ${ro ? "" : `<div class="row" style="justify-content:center"><button class="btn primary" id="ta-vor2">Vorschlag aus dem LV</button><button class="btn" id="ta-new">Leere Baugruppe anlegen</button></div>`}</div>`;
}
function taKontrolle(A) {
  if (!TA.data.groups.length) return "";
  const n = A.act.length, zu = n - A.offen.length, h = k => Math.round(A.sum[k]), b = k => Math.round(A.bud[k]);
  const diff = k => { const d = h(k) - b(k); return `<td class="n ${Math.abs(d) > 1 ? "bad" : "good"}">${d > 0 ? "+" : ""}${chf(d)}</td>`; };
  return `<section class="card ta-kontrolle"><div class="ta-k1">
     <div><div class="eyebrow">Zuordnung</div><div class="ta-big ${A.offen.length ? "warn" : "good"}">${zu} von ${n}</div><div class="hint">Positionen mit Stückzahl zugeordnet</div>
      <div class="row" style="gap:6px;margin-top:6px">${A.offen.length ? `<button class="pill warn" data-pf="frei">${A.offen.length} nicht zugeordnet</button>` : `<span class="pill good">alle zugeordnet</span>`}
       ${A.teil.length ? `<button class="pill warn" data-pf="teil">${A.teil.length} nur teilweise</button>` : ""}${A.mehr.length ? `<button class="pill bad" data-pf="mehr">${A.mehr.length} über 100 %</button>` : ""}</div></div>
     <div><div class="eyebrow">Stunden</div><table class="ta-kt"><thead><tr><th></th>${TA_H.map(([, l]) => `<th class="n">${l}</th>`).join("")}</tr></thead><tbody>
      <tr><td>Summe aus TA</td>${TA_H.map(([k]) => `<td class="n">${chf(h(k))}</td>`).join("")}</tr>
      <tr><td>Gesamtbudget</td>${TA_H.map(([k]) => `<td class="n">${chf(b(k))}</td>`).join("")}</tr>
      <tr><td>Differenz</td>${TA_H.map(([k]) => diff(k)).join("")}</tr>
      ${A.frei.tb + A.frei.blech + A.frei.fab > 0.5 ? `<tr class="muted"><td>davon nicht zugeordnet</td>${TA_H.map(([k]) => `<td class="n">${chf(A.frei[k])}</td>`).join("")}</tr>` : ""}</tbody></table>
      <div class="hint">Die Differenz kommt aus nicht zugeordneten Positionen, Handeingaben und Positionen über 100 %.</div></div>
     <div><div class="eyebrow">Termine</div>${A.spaet.length ? `<div class="ta-big bad">${A.spaet.length}</div><div class="hint">Termine vorbei, Phase nicht abgeschlossen</div><div class="hint">${A.spaet.slice(0, 4).map(x => esc(x.t.code + " " + x.n + " " + dFmt(x.d))).join("<br>")}${A.spaet.length > 4 ? "<br>…" : ""}</div>` : `<div class="ta-big good">✓</div><div class="hint">keine überfälligen Termine</div>`}</div>
   </div></section>`;
}
function taTable(A, ro) {
  const T = TA_UI.termine, dis = ro ? "disabled" : "";
  const head = `<tr><th class="ta-c-code">BGR / TA</th><th class="ta-c-name">Bauteilbezeichnung</th><th>Menge</th><th class="ta-c-lv">LV-Positionen</th><th class="n" title="Anteil der Positionen in diesem Teilabschnitt">%</th><th>Verantw.</th>
    ${TA_H.map(([, l]) => `<th class="n">${l}<br><span class="hint">Std.</span></th>`).join("")}${T ? TA_D.map(([, l]) => `<th class="ta-c-d">${l}</th>`).join("") : ""}<th>Risiko</th><th>QM</th><th class="ta-c-bem">Bemerkungen</th>${ro ? "" : "<th></th>"}</tr>`;
  const nc = 9 + (T ? 6 : 0) + 3 + (ro ? 0 : 1);
  let body = "";
  TA.data.groups.forEach((g, gi) => {
    const sums = { tb: 0, blech: 0, fab: 0 }; g.items.forEach(t => { const c = A.C.get(t.k); for (const k in sums) sums[k] += c[k]; });
    body += `<tr class="ta-g" data-g="${gi}"><td><input class="ta-in b" data-f="g${g.k}:code" data-gk="code" value="${esc(g.code)}" ${dis} aria-label="BGR"></td>
      <td colspan="5"><input class="ta-in b" data-f="g${g.k}:name" data-gk="name" value="${esc(g.name)}" placeholder="Bezeichnung der Baugruppe" ${dis} aria-label="Bezeichnung der Baugruppe"></td>
      ${TA_H.map(([k]) => `<td class="n">${chf(sums[k])}</td>`).join("")}<td colspan="${nc - 9 - (ro ? 0 : 1)}"></td>
      ${ro ? "" : `<td class="ta-act"><button class="ovrbtn" data-ga="add" title="Teilabschnitt hinzufügen">＋</button><button class="ovrbtn" data-ga="up" title="nach oben">↑</button><button class="ovrbtn" data-ga="down" title="nach unten">↓</button><button class="ovrbtn" data-ga="del" title="Baugruppe löschen">✕</button></td>`}</tr>`;
    g.items.forEach((t, ti) => body += taRow(t, A.C.get(t.k), gi, ti, ro));
  });
  if (A.offen.length || A.frei.tb + A.frei.blech + A.frei.fab > 0.5)
    body += `<tr class="ta-frei"><td></td><td colspan="5"><button class="linkbtn" data-pf="frei">nicht zugeordnet · ${A.offen.length} Positionen</button></td>${TA_H.map(([k]) => `<td class="n">${chf(A.frei[k])}</td>`).join("")}<td colspan="${nc - 9}"></td></tr>`;
  body += `<tr class="ta-sum"><td></td><td colspan="5">Summe aus TA</td>${TA_H.map(([k]) => `<td class="n">${chf(A.sum[k])}</td>`).join("")}<td colspan="${nc - 9}"></td></tr>
    <tr class="ta-sum"><td></td><td colspan="5">Gesamtbudget</td>${TA_H.map(([k]) => `<td class="n">${chf(A.bud[k])}</td>`).join("")}<td colspan="${nc - 9}"></td></tr>`;
  return `<div class="tbl-wrap ta-wrap"><table class="ta-t${T ? "" : " note"}"><thead>${head}</thead><tbody>${body}</tbody></table></div>
   ${ro ? "" : `<div class="row" style="margin-top:10px"><button class="btn small" id="ta-addg">+ Baugruppe</button><span class="hint">Positionen aus der Liste rechts auf einen Teilabschnitt ziehen, oder Bereiche ins Feld «LV-Positionen» tippen, z. B. 552.109 - 552.115, 552.117.</span></div>`}
   <datalist id="ta-resp">${uniq([...TA.data.groups.flatMap(g => g.items.map(t => t.resp)), ...(PEOPLE || []).map(p => p.name)]).map(x => `<option value="${esc(x)}">`).join("")}</datalist>`;
}
function taRow(t, c, gi, ti, ro) {
  const dis = ro ? "disabled" : "", o = t.ovr || {}, od = o.d || {}, st = t.st || {}, f = k => `data-f="t${t.k}:${k}"`;
  const hcell = k => { const on = o[k] != null && o[k] !== ""; return `<td class="n"><div class="ta-ovr"><input class="ta-in n${on ? " ovr" : ""}" ${f(k)} data-tk="${k}" inputmode="decimal" value="${Math.round(c[k])}" title="${on ? "Von Hand. Berechnet: " + chf(c.calc[k]) : "Berechnet aus " + c.ps.length + " Positionen"}" ${dis} aria-label="${k} Stunden">${on && !ro ? `<button class="ovrbtn" data-rs="${k}" title="Zurück auf berechnet (${chf(c.calc[k])})">↺</button>` : ""}</div></td>`; };
  const ph = k => TA_PH.find(p => p[2] === k || p[3] === k);
  const dcell = k => { const on = k !== "me" && !!od[k], p = ph(k), s = st[p[0]] || 0, start = k === p[2];
    return `<td class="ta-d st${s}"><div class="ta-dd">${start ? `<button class="ta-st st${s}" data-st="${p[0]}" title="${p[1]}: ${TA_ST[s]}${ro ? "" : " (klicken zum Wechseln)"}" ${dis}></button>` : ""}<input type="date" class="ta-in${on ? " ovr" : ""}${k === "me" ? " me" : ""}" ${f(k)} data-dk="${k}" value="${c.d[k] || ""}" title="${k === "me" ? "Montage-Ende: ab hier rechnet die App rückwärts" : on ? "Von Hand. Berechnet: " + dFmt(c.dc[k]) : "Berechnet"}" ${dis}>
      ${on && !ro ? `<button class="ovrbtn" data-rd="${k}" title="Zurück auf berechnet (${dFmt(c.dc[k])})">↺</button>` : ""}</div><span class="ta-kw">${c.d[k] ? "KW " + kw(c.d[k]) : ""}</span></td>`; };
  const n = c.ps.length, hl = TA_UI.hl === t.k;
  return `<tr class="ta-r${hl ? " hl" : ""}" data-g="${gi}" data-t="${ti}" data-k="${t.k}">
    <td class="ta-c-code"><input class="ta-in mono" ${f("code")} data-tk="code" value="${esc(t.code)}" ${dis} aria-label="TA-Nr."></td>
    <td class="ta-c-name"><div class="ta-nm"><input class="ta-in" ${f("name")} data-tk="name" value="${esc(t.name)}" ${dis} aria-label="Bauteilbezeichnung"><a class="sl-lnk" href="#/p/${PROJ.id}/sl/${t.k}" title="Stückliste zu diesem Teilabschnitt">▤</a></div></td>
    <td><input class="ta-in${o.menge ? " ovr" : ""}" ${f("menge")} data-tk="menge" value="${esc(c.menge)}" title="${o.menge ? "Von Hand. Leeren für den berechneten Wert." : "Berechnet aus den Positionen"}" ${dis} aria-label="Menge"></td>
    <td class="ta-c-lv"><div class="ta-lv"><textarea class="ta-in mono" rows="1" ${f("lv")} data-tk="lv" ${dis} aria-label="LV-Positionen" placeholder="z. B. 552.109 - 552.115">${esc(t.lv || "")}</textarea>
      <button class="pill ${n ? "acc" : ""}" data-hl="${t.k}" title="Positionen dieses Teilabschnitts in der Liste zeigen">${n} Pos.</button></div></td>
    <td class="n"><input class="ta-in n${(t.pct ?? 100) !== 100 ? " ovr" : ""}" ${f("pct")} data-tk="pct" inputmode="decimal" value="${t.pct ?? 100}" ${dis} aria-label="Anteil in Prozent" style="width:3.2em"></td>
    <td><input class="ta-in" ${f("resp")} data-tk="resp" list="ta-resp" value="${esc(t.resp || "")}" ${dis} aria-label="Verantwortlich" style="width:5.5em"></td>
    ${TA_H.map(([k]) => hcell(k)).join("")}
    ${TA_UI.termine ? TA_D.map(([k]) => dcell(k)).join("") : ""}
    <td><select class="ta-in risk r${t.risk || ""}" ${f("risk")} data-tk="risk" ${dis} aria-label="Risiko"><option value=""></option>${["A", "B", "C"].map(r => `<option ${t.risk === r ? "selected" : ""}>${r}</option>`).join("")}</select></td>
    <td><input class="ta-in" ${f("qm")} data-tk="qm" value="${esc(t.qm || "")}" ${dis} aria-label="QM" style="width:4em"></td>
    <td class="ta-c-bem"><input class="ta-in" ${f("bem")} data-tk="bem" value="${esc(t.bem || "")}" ${dis} aria-label="Bemerkungen"></td>
    ${ro ? "" : `<td class="ta-act"><button class="ovrbtn" data-ta="up" title="nach oben">↑</button><button class="ovrbtn" data-ta="down" title="nach unten">↓</button><button class="ovrbtn" data-ta="dup" title="duplizieren (z. B. zum Aufteilen)">⧉</button><button class="ovrbtn" data-ta="del" title="löschen">✕</button></td>`}</tr>`;
}
function taPanel(A, ro) {
  const all = TA.data.groups.flatMap(g => g.items), hlT = all.find(t => t.k === TA_UI.hl);
  if (TA_UI.pf === "ta" && !hlT) TA_UI.pf = "frei";
  const q = TA_UI.pq.trim().toLowerCase(), shareOf = p => A.share.get(p.id) || 0;
  const live = p => (+p.stk || 0) > 0, base = { frei: p => live(p) && !(shareOf(p) > 0), teil: p => live(p) && shareOf(p) > 0 && shareOf(p) < 0.999, mehr: p => live(p) && shareOf(p) > 1.001, alle: () => true, ta: p => hlT && A.C.get(hlT.k).ps.includes(p) }[TA_UI.pf] || (() => true);
  const L = POS.filter(p => base(p) && (!q || (p.pos + " " + p.typ + " " + p.typtitle + " " + p.text + " " + p.ort + " " + p.grp).toLowerCase().includes(q)))
    .sort((a, b) => kcmp(pkey(a.pos), pkey(b.pos)) || (a.edv || 0) - (b.edv || 0));
  const S2 = TA_UI.sel; [...S2].forEach(id => { if (!POS.some(p => p.id === id)) S2.delete(id); });
  const opts = TA.data.groups.map(g => `<optgroup label="${esc(g.code + " " + g.name)}">${g.items.map(t => `<option value="${t.k}">${esc(t.code + " " + t.name)}</option>`).join("")}</optgroup>`).join("");
  const MAX = 300;
  return `<div class="spread"><h3>Positionen</h3><span class="hint">${L.length} von ${POS.length}</span></div>
   <div class="filters"><select id="ta-pf" aria-label="Positionen filtern">${[["frei", "nicht zugeordnet"], ["teil", "nur teilweise"], ["mehr", "über 100 %"], ["alle", "alle Positionen"], ...(hlT ? [["ta", "in " + hlT.code]] : [])].map(([v, l]) => `<option value="${v}" ${TA_UI.pf === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <input type="search" id="ta-pq" value="${esc(TA_UI.pq)}" placeholder="Suche: Pos., Typ, Text" aria-label="Positionen suchen"></div>
   ${ro ? "" : `<div class="ta-assign"><select id="ta-to" aria-label="Teilabschnitt">${opts}</select><button class="btn small primary" id="ta-zu" ${S2.size ? "" : "disabled"}>${S2.size || ""} zuordnen</button>${TA_UI.pf === "ta" ? `<button class="btn small" id="ta-weg" ${S2.size ? "" : "disabled"}>aus ${esc(hlT.code)} entfernen</button>` : ""}</div>`}
   <div class="ta-plist">${L.slice(0, MAX).map(p => { const h = A.HP.get(p.id), s = shareOf(p);
     return `<div class="ta-p${S2.has(p.id) ? " sel" : ""}" data-p="${p.id}" draggable="${!ro}">${ro ? "" : `<input type="checkbox" ${S2.has(p.id) ? "checked" : ""} aria-label="Pos. ${esc(p.pos)} wählen">`}
       <div class="ta-pm"><div><b class="mono">${esc(p.pos || "–")}</b> <span class="muted">${esc(p.typ || "")}</span>${s > 0 ? ` <span class="pill ${s > 1.001 ? "bad" : s < 0.999 ? "warn" : ""}">${Math.round(s * 100)} %</span>` : ""}</div>
       <div class="ta-pt">${esc(p.text || p.typtitle || "")}</div><div class="hint">${n3(p.stk)} Stk · TB ${chf(h.tb)} · PW ${chf(h.blech)} · MB ${chf(h.fab)} Std.</div></div></div>`; }).join("") || `<p class="muted">Keine Positionen für diesen Filter.</p>`}
     ${L.length > MAX ? `<p class="hint">Die ersten ${MAX} von ${L.length} angezeigt. Suche enger setzen.</p>` : ""}</div>
   ${ro ? "" : `<p class="hint">Mehrere wählen und mit «zuordnen» übernehmen, oder einzelne Positionen auf eine Zeile links ziehen.</p>`}`;
}

/* ---------- Bedienung ---------- */
function taFind(tr) { const g = TA.data.groups[+tr.dataset.g]; return { g, t: tr.dataset.t != null ? g.items[+tr.dataset.t] : null }; }
function taAssign(t, ids, remove) {
  const R = taSpec(t.lv), cur = new Set(POS.filter(p => R.length && inSpec(p, R)).map(p => p.id));
  ids.forEach(id => remove ? cur.delete(id) : cur.add(id));
  // Positionen mit gleicher Nummer gehören zusammen; Entfernen nimmt sie ebenfalls heraus
  if (remove) { const gone = new Set(POS.filter(p => ids.has(p.id)).map(p => p.pos)); POS.forEach(p => { if (gone.has(p.pos)) cur.delete(p.id); }); }
  t.lv = taCompress(cur);
}
function taWire(V, A, ro) {
  const X = s => V.querySelector(s), on = (s, ev, fn) => { const e = X(s); if (e) e[ev] = fn; };
  on("#ta-tt", "onclick", () => { TA_UI.termine = !TA_UI.termine; taRender(); });
  on("#ta-tp", "onclick", () => { TA_UI.panel = !TA_UI.panel; taRender(); });
  on("#ta-prt", "onclick", () => taPrint(A));
  on("#ta-xls", "onclick", () => taExport(A));
  V.querySelectorAll("[data-pf]").forEach(b => b.onclick = () => { TA_UI.pf = b.dataset.pf; TA_UI.panel = true; taRender(); X("#ta-panel")?.scrollIntoView({ block: "nearest" }); });
  V.querySelectorAll("[data-hl]").forEach(b => b.onclick = () => { const k = b.dataset.hl; TA_UI.hl = TA_UI.hl === k && TA_UI.pf === "ta" ? null : k; TA_UI.pf = TA_UI.hl ? "ta" : "frei"; TA_UI.panel = true; TA_UI.sel.clear(); taRender(); });
  // Positionsliste
  on("#ta-pf", "onchange", e => { TA_UI.pf = e.target.value; TA_UI.sel.clear(); taRender(); });
  const pq = X("#ta-pq"); if (pq) { pq.dataset.f = "pq"; pq.oninput = e => { TA_UI.pq = e.target.value; clearTimeout(pq._t); pq._t = setTimeout(taRender, 200); }; }
  if (ro) return;
  const vor = () => { const go = () => { TA.data.groups = taVorschlag(); TA_UI.pf = "frei"; taChanged(true); };
    TA.data.groups.length ? confirmDlg("Die bestehende TA-Struktur wird durch einen neuen Vorschlag ersetzt. Eingaben wie Termine und Bemerkungen gehen dabei verloren.", "Ersetzen", go) : go(); };
  on("#ta-vor", "onclick", vor); on("#ta-vor2", "onclick", vor);
  on("#ta-new", "onclick", () => { TA.data.groups.push({ k: taUid(), code: "A", name: "", items: [{ k: taUid(), code: "A010", name: "", lv: "", pct: 100 }] }); taChanged(true); });
  on("#ta-addg", "onclick", () => { const G = TA.data.groups, c = String.fromCharCode(65 + (G.length % 26)); G.push({ k: taUid(), code: c, name: "", items: [{ k: taUid(), code: c + "010", name: "", lv: "", pct: 100 }] }); taChanged(true); });
  on("#ta-cfg", "onclick", taCfgDlg);
  on("#ta-imp", "onclick", () => X("#ta-file").click());
  on("#ta-file", "onchange", e => taImport(e.target));
  const zuSel = X("#ta-to"); if (zuSel) { if (TA_UI.zu.k && [...zuSel.options].some(o => o.value === TA_UI.zu.k)) zuSel.value = TA_UI.zu.k; zuSel.onchange = () => TA_UI.zu.k = zuSel.value; }
  on("#ta-zu", "onclick", () => { const t = TA.data.groups.flatMap(g => g.items).find(t => t.k === zuSel.value); if (!t) return; taAssign(t, TA_UI.sel); toast(`${TA_UI.sel.size} Positionen zu ${t.code} zugeordnet.`); TA_UI.sel.clear(); TA_UI.zu.k = t.k; taChanged(true); });
  on("#ta-weg", "onclick", () => { const t = TA.data.groups.flatMap(g => g.items).find(t => t.k === TA_UI.hl); if (!t) return; taAssign(t, TA_UI.sel, true); TA_UI.sel.clear(); taChanged(true); });
  V.querySelectorAll(".ta-p").forEach(el => {
    const id = +el.dataset.p;
    el.onclick = e => { if (e.target.tagName !== "INPUT") { TA_UI.sel.has(id) ? TA_UI.sel.delete(id) : TA_UI.sel.add(id); } else { e.target.checked ? TA_UI.sel.add(id) : TA_UI.sel.delete(id); } taRender(); };
    el.ondragstart = e => { const ids = TA_UI.sel.has(id) ? [...TA_UI.sel] : [id]; e.dataTransfer.setData("text/plain", ids.join(",")); e.dataTransfer.effectAllowed = "copy"; };
  });
  V.querySelectorAll("tr.ta-r").forEach(tr => {
    tr.ondragover = e => { e.preventDefault(); tr.classList.add("drop"); };
    tr.ondragleave = () => tr.classList.remove("drop");
    tr.ondrop = e => { e.preventDefault(); const ids = new Set(e.dataTransfer.getData("text/plain").split(",").map(Number).filter(Boolean)); if (!ids.size) return;
      const { t } = taFind(tr); taAssign(t, ids); TA_UI.sel.clear(); toast(`${ids.size} Position${ids.size > 1 ? "en" : ""} zu ${t.code} zugeordnet.`); taChanged(true); };
  });
  // Eingaben in der Tabelle
  const tbl = X(".ta-t"); if (!tbl) return;
  tbl.addEventListener("change", e => {
    const el = e.target, tr = el.closest("tr"); if (!tr) return; const { g, t } = taFind(tr);
    if (el.dataset.gk) { g[el.dataset.gk] = el.value.trim(); return taChanged(); }
    if (!t) return;
    const k = el.dataset.tk, dk = el.dataset.dk, o = t.ovr = t.ovr || {};
    if (dk) { if (dk === "me") t.me = el.value; else { o.d = o.d || {}; const c = A.C.get(t.k); if (!el.value || el.value === c.dc[dk]) delete o.d[dk]; else o.d[dk] = el.value; } return taChanged(); }
    if (!k) return;
    const v = el.value.trim();
    if (TA_H.some(h => h[0] === k)) { const c = A.C.get(t.k), x = +v.replace(/'/g, "").replace(",", ".");
      if (v === "" || isNaN(x) || Math.round(x) === Math.round(c.calc[k])) delete o[k]; else o[k] = x; return taChanged(); }
    if (k === "menge") { const c = A.C.get(t.k); if (!v || (!o.menge && v === c.menge)) delete o.menge; else o.menge = v; return taChanged(); }
    if (k === "pct") { const x = +v.replace(",", "."); t.pct = isNaN(x) || v === "" ? 100 : Math.max(0, Math.min(100, x)); return taChanged(); }
    t[k] = v; taChanged();
  });
  tbl.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName === "TEXTAREA") { e.preventDefault(); e.target.blur(); } });
  tbl.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return; const tr = b.closest("tr"); if (!tr || tr.dataset.g == null) return; const { g, t } = taFind(tr), G = TA.data.groups, gi = +tr.dataset.g;
    if (b.dataset.rs) { delete t.ovr[b.dataset.rs]; return taChanged(true); }
    if (b.dataset.rd) { delete t.ovr.d[b.dataset.rd]; return taChanged(true); }
    if (b.dataset.st) { t.st = t.st || {}; t.st[b.dataset.st] = ((t.st[b.dataset.st] || 0) + 1) % 4; return taChanged(true); }
    const mv = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
    if (b.dataset.ga === "add") { const last = g.items[g.items.length - 1], nr = last ? (+(last.code.match(/(\d+)\D*$/) || [])[1] || g.items.length * 10) + 10 : 10;
      g.items.push({ k: taUid(), code: g.code + String(nr).padStart(3, "0"), name: "", lv: "", pct: 100 }); return taChanged(true); }
    if (b.dataset.ga === "up" || b.dataset.ga === "down") { mv(G, gi, b.dataset.ga === "up" ? -1 : 1); return taChanged(true); }
    if (b.dataset.ga === "del") return confirmDlg(`Baugruppe «${g.code} ${g.name}» mit ${g.items.length} Teilabschnitten löschen?`, "Löschen", () => { G.splice(gi, 1); taChanged(true); });
    const ti = +tr.dataset.t;
    if (b.dataset.ta === "up" || b.dataset.ta === "down") { const d = b.dataset.ta === "up" ? -1 : 1, j = ti + d;
      if (j >= 0 && j < g.items.length) mv(g.items, ti, d); else if (G[gi + d]) { g.items.splice(ti, 1); d < 0 ? G[gi + d].items.push(t) : G[gi + d].items.unshift(t); } return taChanged(true); }
    if (b.dataset.ta === "dup") { const c = JSON.parse(JSON.stringify(t)); c.k = taUid(); c.code = t.code + "_2"; g.items.splice(ti + 1, 0, c); return taChanged(true); }
    if (b.dataset.ta === "del") return confirmDlg(`Teilabschnitt «${t.code} ${t.name}» löschen?`, "Löschen", () => { g.items.splice(ti, 1); taChanged(true); });
  });
}
function taCfgDlg() {
  const c = taCfg(), d = $("#dlg"), h = TA.data.head || (TA.data.head = {});
  const fld = (k, l, hint) => `<div class="field"><label for="tc-${k}">${l}</label><input class="n" id="tc-${k}" inputmode="decimal" value="${c[k]}">${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
  d.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:14px"><h3>Vorgaben für die Termine</h3>
    <p class="muted" style="margin:0">Die App rechnet ab Montage-Ende rückwärts. Diese Werte gelten für alle Teilabschnitte; einzelne Termine kannst du in der Tabelle überschreiben.</p>
    <div class="fields">${fld("mon", "Montagedauer Tage", "Montage Start = Ende − Dauer")}${fld("puf_prod", "Puffer Produktion → Montage", "Tage")}${fld("puf_tb", "Puffer TB → Produktion", "Tage")}
     ${fld("std", "Stunden pro Tag")}${fld("pers_prod", "Personen Produktion", "Dauer = (Presswerk + Metallbau) / (Std. × Personen)")}${fld("pers_tb", "Personen TB", "Dauer = TB / (Std. × Personen)")}</div>
    <label class="row" style="gap:8px"><input type="checkbox" id="tc-at" ${c.arbeitstage ? "checked" : ""}> In Arbeitstagen rechnen (ohne Samstag und Sonntag)</label>
    <div class="fields"><div class="field"><label for="tc-vis">Visum</label><input id="tc-vis" value="${esc(h.visum || "")}"></div></div>
    <div class="row"><button class="btn primary" value="ok">Übernehmen</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  d.onclose = () => { d.onclose = null; if (d.returnValue !== "ok") return; const n = {};
    ["mon", "puf_prod", "puf_tb", "std", "pers_prod", "pers_tb"].forEach(k => { const x = +$("#tc-" + k).value.replace(",", "."); n[k] = isNaN(x) || x < 0 ? TA_CFG[k] : x; });
    if (!n.std) n.std = 8; if (!n.pers_prod) n.pers_prod = 1; if (!n.pers_tb) n.pers_tb = 1;
    n.arbeitstage = $("#tc-at").checked; TA.data.cfg = n; h.visum = $("#tc-vis").value.trim(); taChanged(true); };
  d.showModal();
}

/* ---------- Excel einlesen ---------- */
async function taImport(input) {
  const f = input.files[0]; input.value = ""; if (!f) return;
  const fd = new FormData(); fd.append("datei", f);
  let r; try { r = await api("POST", `/api/projekte/${PROJ.id}/import/ta`, fd, true); } catch (e) { return fail(e); }
  const n = r.gruppen.reduce((a, g) => a + g.items.length, 0);
  const go = () => {
    const cfg = taCfg(), HP = taHP(); let nh = 0, nd = 0;
    TA.data.groups = r.gruppen.map(g => ({ k: taUid(), code: g.code, name: g.name, items: g.items.map(x => {
      const t = { k: taUid(), code: x.code, name: x.name, lv: /\d{3}/.test(x.lv || "") ? x.lv.replace(/\n/g, ", ") : "", pct: 100, resp: x.resp || "", me: (x.termin || {}).me || "",
        st: { ...(x.status || {}) }, risk: x.risk || "", qm: x.qm || "", bem: [x.lv && !/\d{3}/.test(x.lv) ? x.lv : "", x.bem || ""].filter(Boolean).join(" · "), ovr: { d: {} } };
      let c = taCalc(t, HP, cfg);
      if (x.menge && (!c.ps.length || !c.menge.startsWith(x.menge.replace(/\s*Stk$/, "")))) t.ovr.menge = x.menge;
      TA_H.forEach(([k]) => { const v = (x.std || {})[k]; if (v != null && Math.abs(v - c.calc[k]) > 1) { t.ovr[k] = v; nh++; } });
      ["ms", "pe", "ps", "tbe", "tbs"].forEach(k => { c = taCalc(t, HP, cfg); const v = (x.termin || {})[k]; if (v && v !== c.dc[k]) { t.ovr.d[k] = v; nd++; } });
      return t; }) }));
    if (r.kopf && r.kopf.Visum) TA.data.head.visum = r.kopf.Visum;
    TA_UI.pf = "frei"; taChanged(true);
    toast(`${n} Teilabschnitte eingelesen. ${nh ? nh + " Stundenwerte und " : ""}${nd} Termine weichen von der Rechnung ab und sind gelb markiert.`);
  };
  const msg = `${r.gruppen.length} Baugruppen mit ${n} Teilabschnitten gefunden (Blatt «${r.blatt}»).` + (r.hinweise.length ? " " + r.hinweise.join(" ") : "");
  confirmDlg(msg + (TA.data.groups.length ? " Die bestehende TA-Struktur wird ersetzt." : " Übernehmen?"), "Übernehmen", go);
}

/* ---------- Druck und Excel ---------- */
const TA_STC = ["", "#cfe0f5", "#f7d9b5", "#cde8cf"];
function taRows(A) {
  const rows = [];
  TA.data.groups.forEach(g => {
    const sums = { tb: 0, blech: 0, fab: 0 }; g.items.forEach(t => { const c = A.C.get(t.k); for (const k in sums) sums[k] += c[k]; });
    rows.push({ art: "g", cells: [g.code, g.name, "", "", "", "", ...TA_H.map(([k]) => Math.round(sums[k])), ...TA_D.flatMap(() => ["", ""]), "", "", ""] });
    g.items.forEach(t => { const c = A.C.get(t.k), o = t.ovr || {}, od = o.d || {}, st = t.st || {};
      const ph = k => st[TA_PH.find(p => p[2] === k || p[3] === k)[0]] || 0;
      rows.push({ art: "t", t, c, cells: [t.code, t.name, { v: c.menge, ovr: !!o.menge }, t.lv || "", t.pct ?? 100, t.resp || "",
        ...TA_H.map(([k]) => ({ v: Math.round(c[k]), ovr: o[k] != null && o[k] !== "" })),
        ...TA_D.flatMap(([k]) => [{ v: c.d[k] || "", d: 1, ovr: k !== "me" && !!od[k], st: ph(k) }, { v: c.d[k] ? kw(c.d[k]) : "", kw: 1, st: ph(k) }]),
        { v: t.risk || "", risk: t.risk }, t.qm || "", t.bem || ""] }); });
  });
  rows.push({ art: "s", cells: ["", "nicht zugeordnet", "", A.offen.length + " Positionen", "", "", ...TA_H.map(([k]) => Math.round(A.frei[k])), ...TA_D.flatMap(() => ["", ""]), "", "", ""] });
  rows.push({ art: "s", cells: ["", "Summe aus TA", "", "", "", "", ...TA_H.map(([k]) => Math.round(A.sum[k])), ...TA_D.flatMap(() => ["", ""]), "", "", ""] });
  rows.push({ art: "s", cells: ["", "Gesamtbudget", "", "", "", "", ...TA_H.map(([k]) => Math.round(A.bud[k])), ...TA_D.flatMap(() => ["", ""]), "", "", ""] });
  rows.push({ art: "k", cells: ["", "Differenz", "", "", "", "", ...TA_H.map(([k]) => Math.round(A.sum[k]) - Math.round(A.bud[k])), ...TA_D.flatMap(() => ["", ""]), "", "", ""] });
  return rows;
}
const TA_COLS = ["BGR / TA", "Bauteilbezeichnung", "Menge", "LV-Positionen", "Anteil %", "Verantwortlich", "TB Std.", "Presswerk Std.", "Metallbau Std.", ...TA_D.flatMap(([, l]) => [l, "KW"]), "Risiko", "QM", "Bemerkungen"];
const TA_RISK = { A: "#9fd8a8", B: "#ffe08a", C: "#f2a49c" };
function taKopf() { const p = PROJ, h = TA.data.head || {};
  return [["Projekt", p.name], ["Projekt-Nr.", p.kalk_nr], ["Projektleiter", personName(p.pl)], ["Stv. PL", personName(p.stv)], ["Stand", new Date().toLocaleDateString("de-CH")], ["Visum", h.visum]].filter(r => r[1]); }
async function taExport(A) {
  const num = (v, i) => typeof v === "number" ? { v, t: i === 4 ? "n" : "n" } : null;
  const body = { titel: "TA-Struktur " + [PROJ.kalk_nr, PROJ.name].filter(Boolean).join(" "), kopf: taKopf(), cols: TA_COLS,
    rows: taRows(A).map(r => ({ art: r.art, cells: r.cells.map((x, i) => { const o = x && typeof x === "object" ? x : { v: x };
      const c = o.d ? { v: o.v, t: "d" } : o.kw ? { v: o.v === "" ? null : +o.v, t: "k" } : num(o.v, i) || { v: o.v ?? "", t: "s" };
      if (o.ovr) c.ovr = true; if (o.st) c.bg = TA_STC[o.st]; if (o.risk) c.bg = TA_RISK[o.risk]; return c; }) })) };
  try {
    const r = await fetch(`/api/projekte/${PROJ.id}/ta.xlsx`, { method: "POST", headers: { "X-Requested-With": "fahrni", "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Fehler " + r.status);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(await r.blob()), download: fileSafe("TA-Struktur " + [PROJ.kalk_nr, PROJ.name].filter(Boolean).join(" ")) + ".xlsx" });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { fail(e); }
}
function taPrint(A) {
  const P = $("#print"), rows = taRows(A), cell = (x, i) => { const o = x && typeof x === "object" ? x : { v: x };
    const v = o.d ? dFmt(o.v) : typeof o.v === "number" ? (i === 4 ? o.v : chf(o.v)) : esc(o.v ?? "");
    const bg = o.ovr ? "#fff3c4" : o.st ? TA_STC[o.st] : o.risk ? TA_RISK[o.risk] : "";
    return `<td class="${typeof o.v === "number" || o.kw ? "n" : ""}"${bg ? ` style="background:${bg}"` : ""}>${v}</td>`; };
  P.innerHTML = `<div class="ta-print"><header class="pr-head"><img src="logo.png" alt="FAHRNI façade systems"><div><div class="pr-eyebrow">Fahrni Kalkulation · TA-Struktur</div><h1>${esc(PROJ.name)}</h1></div></header>
    <table class="pr-meta">${taKopf().map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join("")}</table>
    <p class="pr-note">Farben Termine: <span style="background:${TA_STC[1]}">&nbsp;in Arbeit&nbsp;</span> <span style="background:${TA_STC[2]}">&nbsp;unterbrochen&nbsp;</span> <span style="background:${TA_STC[3]}">&nbsp;abgeschlossen&nbsp;</span> · Risiko <span style="background:${TA_RISK.A}">&nbsp;A kein&nbsp;</span> <span style="background:${TA_RISK.B}">&nbsp;B gering&nbsp;</span> <span style="background:${TA_RISK.C}">&nbsp;C gross&nbsp;</span> · <span style="background:#fff3c4">&nbsp;von Hand&nbsp;</span></p>
    <table class="pr-t ta-pt"><thead><tr>${TA_COLS.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr class="${r.art === "g" ? "sub ta-pg" : r.art === "t" ? "" : "ft"}">${r.cells.map(cell).join("")}</tr>`).join("")}</tbody></table>
    <p class="pr-foot">Mengen und Stunden aus den Positionen der Kalkulation, Termine rückwärts ab Montage-Ende (Montage ${A.cfg.mon} Tage, Puffer ${A.cfg.puf_prod} / ${A.cfg.puf_tb} Tage, ${A.cfg.std} Std. pro Tag${A.cfg.arbeitstage ? ", Arbeitstage" : ""}). Gedruckt von ${esc(ME.name)}.</p></div>`;
  window.print();
}
