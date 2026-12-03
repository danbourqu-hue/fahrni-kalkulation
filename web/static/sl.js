"use strict";
/* Stückliste je Teilabschnitt (TA). Jedes Teil steht einmal, mit Bereichen (Zusammenbau, Blech/Stahl …).
   Kopfdaten kommen aus Projekt und TA-Struktur, Nummern werden automatisch vergeben, kg/m²/Tafeln gerechnet. */

let SL = null, slTimer = null, slFocus = null, STAMM = null;
const SL_UI = { tab: "alle", list: null }, SL_UNDO = { back: [], fwd: [], last: "" };
const SL_BER = [["zb", "Zusammenbau"], ["blech", "Blech / Stahl"], ["stab", "Stabbearbeitung"], ["ssg", "SSG"], ["einsatz", "Einsatzelemente"], ["bef", "Befestigung"]];
const SL_BK = { zb: "ZB", blech: "BL", stab: "ST", ssg: "SSG", einsatz: "EIN", bef: "BEF" };
const SL_ST = { entwurf: "Entwurf", anfrage: "nur zur Anfrage", frei: "zur Ausführung freigegeben" };
const SL_C = [["bt", "BT", 5], ["pos", "Pos.", 5.6], ["bezug", "Bezug", 3.4], ["stk", "Stk.", 8], ["idx", "Index", 3], ["mat", "Material", 6.5], ["bez", "Bezeichnung", 15],
  ["dicke", "Dicke", 3.6, 1], ["breite", "Breite", 4.6, 1], ["laenge", "Länge", 5, 1], ["kgm", "kg/m", 4, 1], ["artnr", "Art-Nr.", 6], ["anfr", "Anfrage LB-Nr.", 6],
  ["lief", "Werkzeug / Lieferant", 7], ["plan", "Plan-Nr.", 4.5], ["bem", "Bemerkungen", 12], ["ofl", "Oberfläche", 9]];
const SL_MAT = [["Alu", 2.7], ["St", 8], ["CR/NI", 8], ["St 12.03/St W22", 8], ["EVZ", 8], ["SVZ", 8], ["CR/NI F2B", 8], ["CR/NI GS", 8], ["PE/NQ", 2.7], ["PE/EQ", 2.7], ["PE/ANOD", 2.7], ["PE/WA", 2.7]].map(([name, dichte]) => ({ name, dichte }));
const SL_KREISE = [["obj", "Objektprofile", 10001, 20000], ["sys", "Systemprofile", 20001, 30000], ["stab", "Stabstangen", 30001, 40000],
  ["bst", "Bleche Stahl", 40001, 43000], ["balu", "Bleche Aluminium", 43001, 46000], ["bcns", "Bleche CNS", 46001, 49000],
  ["klst", "Kleinteile Stahl", 50001, 51000], ["klalu", "Kleinteile Aluminium", 51001, 52000], ["klcns", "Kleinteile CNS", 52001, 53000], ["klku", "Kunststoffe", 53001, 54000],
  ["sil", "Silikondichtungen", 60001, 65000], ["epdm", "EPDM-Dichtungen", 65001, 70000], ["iso", "Isolation", 70001, 80000], ["glas", "Glas", 80001, 90000], ["ss", "Sonnenschutz", 90001, 99999]]
  .map(([k, n, von, bis]) => ({ k, n, von, bis }));
const slEmpty = () => ({ status: "entwurf", index: "", head: { avor: "" }, rows: [], tafeln: [], hinweise: [], hist: [], verschnitt: 15 });
const slNum = v => { if (v == null || v === "") return null; const x = +String(v).replace(/'/g, "").replace(",", "."); return isNaN(x) ? null : x; };

/* ---------- Stammdaten ---------- */
async function stammLoad() { if (STAMM) return STAMM; const v = await api("GET", "/api/stammdaten").catch(() => null);
  STAMM = v && v.material ? v : { material: SL_MAT, lager: [], kreise: SL_KREISE, block: 50 }; if (!STAMM.kreise) STAMM.kreise = SL_KREISE; if (!STAMM.block) STAMM.block = 50; return STAMM; }
async function stammSave() { try { await api("PUT", "/api/stammdaten", STAMM); } catch (e) { fail(e); } }
const slDichte = m => { const L = STAMM.material, x = String(m || "").trim().toLowerCase(); const f = L.find(a => a.name.toLowerCase() === x) || L.find(a => x && x.startsWith(a.name.toLowerCase())); return f ? f.dichte : null; };

/* ---------- Stückzahl als Ausdruck: 484+16, [44156]*2, ([44150]+[44151])*2 ---------- */
function slEval(expr, look, seen) {
  const s = String(expr ?? "").trim().replace(/'/g, "").replace(/,/g, "."); if (!s) return 0;
  let i = 0; const ws = () => { while (s[i] === " ") i++; };
  const num = () => { ws(); if (s[i] === "(") { i++; const v = add(); ws(); if (s[i] === ")") i++; return v; }
    if (s[i] === "[") { const j = s.indexOf("]", i); const ref = s.slice(i + 1, j).trim(); i = j + 1; return look(ref, seen); }
    if (s[i] === "-") { i++; return -num(); } const m = /^\d+(\.\d+)?/.exec(s.slice(i)); if (!m) throw new Error("Ausdruck"); i += m[0].length; return +m[0]; };
  const mul = () => { let v = num(); for (;;) { ws(); if (s[i] === "*") { i++; v *= num(); } else if (s[i] === "/") { i++; const d = num(); v = d ? v / d : 0; } else return v; } };
  const add = () => { let v = mul(); for (;;) { ws(); if (s[i] === "+") { i++; v += mul(); } else if (s[i] === "-") { i++; v -= mul(); } else return v; } };
  const v = add(); ws(); if (i < s.length) throw new Error("Ausdruck"); return v;
}
function slCalc() {
  const R = SL.data.rows, byNr = new Map(); R.forEach(r => { if (r.art) return; [r.pos, r.bt].forEach(n => { if (n && !byNr.has(String(n))) byNr.set(String(n), r); }); });
  const C = new Map();
  const stkOf = (r, seen = new Set()) => { if (C.has(r.k) && C.get(r.k).stk != null) return C.get(r.k).stk; if (seen.has(r.k)) return NaN; seen.add(r.k);
    let v; try { v = slEval(r.stk, ref => { const x = byNr.get(ref); return x ? stkOf(x, seen) : NaN; }, seen); } catch (e) { v = NaN; }
    seen.delete(r.k); const c = C.get(r.k) || {}; c.stk = v; C.set(r.k, c); return v; };
  R.forEach(r => { if (r.art) return; const stk = stkOf(r), c = C.get(r.k), d = slDichte(r.mat), b = slNum(r.breite), l = slNum(r.laenge), t = slNum(r.dicke), kgm = slNum(r.kgm);
    c.m2 = b && l && isFinite(stk) ? stk * b * l / 1e6 : 0;
    c.kg = (c.m2 && t && d ? c.m2 * t * d : 0) + (kgm && l && isFinite(stk) ? kgm * l * stk / 1000 : 0);
    c.err = !isFinite(stk) ? "Stückzahl kann nicht gerechnet werden (Verweis fehlt oder Kreis)" : (c.m2 && t && !d ? "Material ohne spezifisches Gewicht (Stammdaten)" : ""); });
  return C;
}

/* ---------- Nummern ---------- */
function slKreis(r) {
  if (r.art || !r.bez) return null; const B = r.ber || [];
  if (B.length && B.every(b => b === "bef")) return null;
  const m = String(r.mat || "").toUpperCase(), metal = /CR\/?NI|CNS|\bA[24]\b|1\.4\d/.test(m) ? "cns" : /^ST\b|^ST[ \d]|EVZ|SVZ|STAHL|S235|S355/.test(m) ? "st" : "alu";
  if (B.includes("stab") || slNum(r.kgm)) return "stab";
  if ((slNum(r.dicke) && slNum(r.breite)) || B.includes("blech")) return { alu: "balu", st: "bst", cns: "bcns" }[metal];
  return null;
}
function slUsed() { const used = new Map(); (SL_UI.list || []).forEach(x => { if (x.ta_key === SL.ta) return; ((x.info || {}).nummern || []).forEach(n => used.set(String(n), x.ta_key)); });
  SL.data.rows.forEach(r => [r.pos, r.bt].forEach(n => { if (n) used.set(String(n), used.has(String(n)) && used.get(String(n)) !== SL.ta ? used.get(String(n)) : SL.ta); })); return used; }
function slNextNr(kk) {
  const K = STAMM.kreise.find(x => x.k === kk); if (!K) return ""; const used = slUsed(), blk = STAMM.block || 50, inK = n => n >= K.von && n <= K.bis;
  const mine = SL.data.rows.flatMap(r => [r.pos, r.bt]).map(Number).filter(n => inK(n));
  let n;
  if (mine.length) { n = Math.max(...mine) + 1; while (used.has(String(n)) && n <= K.bis) n++; }
  else { const all = [...used.keys()].map(Number).filter(inK); const base = K.von - 1; n = all.length ? base + (Math.floor((Math.max(...all) - base) / blk) + 1) * blk : K.von; while (used.has(String(n)) && n <= K.bis) n++; }
  return n <= K.bis ? String(n) : "";
}
function slAutoNr() { let n = 0; SL.data.rows.forEach(r => { if (r.art || r.pos || r.bt || r.nonr) return; const k = slKreis(r); if (!k) return; const nr = slNextNr(k); if (nr) { r.pos = nr; n++; } }); return n; }
function slDup() { const d = []; const used = new Map(); (SL_UI.list || []).forEach(x => { if (x.ta_key !== SL.ta) ((x.info || {}).nummern || []).forEach(n => used.set(String(n), x.ta_key)); });
  const own = new Map(); SL.data.rows.forEach(r => { if (r.art) return; const n = r.pos || r.bt; if (!n) return; if (used.has(String(n))) d.push({ n, wo: used.get(String(n)) }); else if (own.has(String(n)) && own.get(String(n)) !== r.bez) d.push({ n, wo: "" }); own.set(String(n), r.bez); }); return d; }

/* ---------- Laden, Speichern ---------- */
async function slLoad(ta) { const [x, l] = await Promise.all([api("GET", `/api/projekte/${PROJ.id}/stuecklisten/${ta}`), api("GET", `/api/projekte/${PROJ.id}/stuecklisten`)]);
  SL = { pid: PROJ.id, ta, version: x.version, at: x.updated_at, by: x.updated_by, data: x.data && x.data.rows ? x.data : slEmpty() }; SL_UI.list = l;
  SL_UNDO.back = []; SL_UNDO.fwd = []; SL_UNDO.last = JSON.stringify(SL.data); }
// Rückgängig: vor jeder Änderung wird der vorige Stand gemerkt (bis 50 Schritte)
function slMark() { const now = JSON.stringify(SL.data); if (now === SL_UNDO.last) return; SL_UNDO.back.push(SL_UNDO.last); if (SL_UNDO.back.length > 50) SL_UNDO.back.shift(); SL_UNDO.fwd = []; SL_UNDO.last = now; }
function slUndo(redo) { const from = redo ? SL_UNDO.fwd : SL_UNDO.back, to = redo ? SL_UNDO.back : SL_UNDO.fwd; if (!from.length) return toast(redo ? "Nichts zum Wiederholen." : "Nichts mehr rückgängig zu machen.");
  to.push(SL_UNDO.last); SL_UNDO.last = from.pop(); SL.data = JSON.parse(SL_UNDO.last); clearTimeout(slTimer); slTimer = setTimeout(() => slSave(), 300); slRender(); }
document.addEventListener("keydown", e => { if (!SL || !/\/sl\//.test(location.hash) || !slEdit() || !(e.ctrlKey || e.metaKey)) return; const k = e.key.toLowerCase();
  if (k === "z" || k === "y") { const el = document.activeElement; if (el && el.matches("input,textarea") && el.dataset.f && el.value !== el.defaultValue) return; e.preventDefault(); slUndo(k === "y" || e.shiftKey); } });
function slChanged(full) { slMark(); clearTimeout(slTimer); const s = $("#sl-saved"); if (s) { s.textContent = "Nicht gespeichert"; s.classList.add("dirty"); }
  slTimer = setTimeout(() => slSave(), 700); full ? slRender() : setTimeout(slRender, 0); }
async function slSave(note) {
  clearTimeout(slTimer);
  try { const x = await api("PUT", `/api/projekte/${PROJ.id}/stuecklisten/${SL.ta}`, { version: SL.version, data: SL.data, note: note || "" }); SL.version = x.version; SL.at = x.updated_at; SL.by = x.updated_by;
    const s = $("#sl-saved"); if (s) { s.textContent = "Gespeichert " + when(x.updated_at); s.classList.remove("dirty"); } }
  catch (e) { if (e.status === 409) { toast("Jemand anderes hat die Stückliste inzwischen geändert. Die aktuelle Version wird geladen."); await slLoad(SL.ta); slRender(); } else fail(e); }
}
window.addEventListener("hashchange", () => { if ($("#sl-saved")?.classList.contains("dirty")) slSave(); });
window.addEventListener("beforeunload", e => { if ($("#sl-saved")?.classList.contains("dirty")) { slSave(); e.preventDefault(); e.returnValue = ""; } });

/* ---------- Seite ---------- */
function slTA() { return (TA && TA.data.groups.flatMap(g => g.items).find(t => t.k === SL.ta)) || (isProd() ? { k: SL.ta, code: "", name: "Stückliste", resp: "" } : null); }
const isProd = () => ME && ME.role === "produktion";
const isKonstr = () => ME && ME.role === "konstruktion";
const slEdit = () => canEdit() || isKonstr(); // Konstruktion bearbeitet Stücklisten, sieht aber keine Preise
async function vSL(ta) {
  if (!ta) return vSLListe();
  if (!TA || TA.pid !== PROJ.id) await taLoad();
  await stammLoad();
  if (!SL || SL.pid !== PROJ.id || SL.ta !== ta) { try { await slLoad(ta); } catch (e) { if (e.status === 404 && isProd()) { toast("Diese Stückliste ist noch nicht freigegeben."); location.hash = `#/p/${PROJ.id}/sl`; return; } throw e; } }
  if (!slTA() && !isProd()) { toast("Diesen Teilabschnitt gibt es in der TA-Struktur nicht mehr."); location.hash = `#/p/${PROJ.id}/ta`; return; }
  SL_UI.tab = SL_UI.tab || "alle"; slRender();
}
function slKopf() { const t = slTA(), p = PROJ, d = SL.data;
  return [["Gegenstand", t.name], ["Objekt", p.name], ["Objektnummer", p.kalk_nr], ["TA-Nummer", t.code], ["Sachbearbeiter Technik", t.resp], ["Sachbearbeiter AVOR", d.head.avor],
    ["Status", SL_ST[d.status] || ""], ["Index", d.index], ["Datum", d.hist.length ? new Date(d.hist[d.hist.length - 1].datum).toLocaleDateString("de-CH") : ""]]; }
function slRender() {
  if (!/\/sl\//.test(location.hash)) return;
  const act = document.activeElement; if (act && act.dataset && act.dataset.f) slFocus = { f: act.dataset.f, s: act.selectionStart };
  const V = shell("sl"), ro = !slEdit(), t = slTA(), d = SL.data, C = slCalc(), tab = SL_UI.tab;
  V.classList.add("wide");
  const last = d.freigabe ? null : d.hist[d.hist.length - 1], snap = last && last.rows ? Object.fromEntries(last.rows.map(r => [r.k, JSON.stringify({ ...r, k: undefined })])) : null, rowSig = r => JSON.stringify({ ...r, k: undefined });
  const dup = slDup(), errs = d.rows.filter(r => C.get(r.k)?.err).length;
  const inTab = r => tab === "alle" || r.art === "text" || (r.ber || []).includes(tab);
  const rows = d.rows.filter(inTab).filter((r, i, a) => tab === "alle" || r.art !== "text" || (a[i + 1] && a[i + 1].art !== "text"));
  const sum = (L, f) => L.reduce((a, r) => a + (r.art ? 0 : (C.get(r.k)?.[f] || 0)), 0);
  V.innerHTML = projHeader(`<div class="row sl-bar"><a class="btn small" href="#/p/${PROJ.id}/sl">← Stücklisten</a>${ro ? "" : `<button class="btn small" id="sl-imp">Excel einlesen</button><input type="file" id="sl-file" accept=".xlsm,.xlsx" hidden><button class="btn small" id="sl-paste">Aus Excel einfügen</button>`}
     <button class="btn small" id="sl-xls">Excel-Export</button><button class="btn small" id="sl-prt">Drucken</button><button class="btn small" id="sl-nr">Nummern</button>${d.hist.length ? `<button class="btn small" id="sl-hist">Verlauf</button>` : ""}${ro ? "" : `<button class="btn small" id="sl-undo" title="Rückgängig (Ctrl+Z)" ${SL_UNDO.back.length ? "" : "disabled"}>↶</button><button class="btn small" id="sl-redo" title="Wiederholen (Ctrl+Y)" ${SL_UNDO.fwd.length ? "" : "disabled"}>↷</button><button class="btn small" id="sl-stamm">Stammdaten</button><button class="btn small primary" id="sl-frei">Freigeben</button>`}</div>`)
   + `<section class="card sl-head"><div class="sl-kopf">${slKopf().map(([k, v]) => `<div><div class="eyebrow">${esc(k)}</div>${k === "Sachbearbeiter AVOR" && !ro ? `<input class="ta-in" id="sl-avor" data-f="avor" value="${esc(v || "")}" placeholder="Name">` : k === "Status" && !ro ? `<select class="ta-in" id="sl-status">${Object.entries(SL_ST).map(([a, b]) => `<option value="${a}" ${d.status === a ? "selected" : ""}>${b}</option>`).join("")}</select>` : `<b>${esc(v || "–")}</b>`}</div>`).join("")}</div>
     <div class="sl-sum"><div><span class="eyebrow">Teile</span><b>${d.rows.filter(r => !r.art).length}</b></div><div><span class="eyebrow">Gewicht</span><b>${chf(sum(d.rows, "kg"))} kg</b></div><div><span class="eyebrow">Fläche Blech</span><b>${chf(sum(d.rows, "m2"), 1)} m²</b></div>
      ${dup.length ? `<div class="bad"><span class="eyebrow">Doppelte Nummern</span><b>${dup.slice(0, 4).map(x => esc(x.n + (x.wo ? " (auch in " + slTaCode(x.wo) + ")" : ""))).join(", ")}${dup.length > 4 ? " …" : ""}</b></div>` : ""}
      ${errs ? `<div class="bad"><span class="eyebrow">Zu prüfen</span><b>${errs} Zeilen</b></div>` : ""}<div class="hint" id="sl-saved">${SL.at ? "Gespeichert " + when(SL.at) + (SL.by ? " · " + esc(SL.by) : "") : "Noch nicht gespeichert"}</div></div></section>`
   + (d.freigabe ? `<p class="hint">Du siehst den freigegebenen Stand Index ${esc(d.index)}${ME.abteilung ? " für " + esc(ME.abteilung) : ""}. Änderungen danach erscheinen erst mit der nächsten Freigabe.</p>` : "")
   + (d.hinweise.length ? `<section class="card sl-hint"><div class="spread"><b>Beim Einlesen zusammengeführt (${d.hinweise.length})</b>${ro ? "" : `<button class="btn small ghost" id="sl-hx">Ausblenden</button>`}</div><ul>${d.hinweise.map(h => `<li>${esc(h)}</li>`).join("")}</ul></section>` : "")
   + `<div class="seg sl-tabs" role="tablist">${[["alle", "Alle"], ...SL_BER, ["mat", "Materialauszug"]].map(([k, l]) => { const n = k === "alle" ? d.rows.filter(r => !r.art).length : k === "mat" ? "" : d.rows.filter(r => !r.art && (r.ber || []).includes(k)).length;
       if (ro && n === 0) return ""; if (k === "mat" && ro && !d.tafeln.length && !d.rows.some(r => (r.ber || []).includes("blech"))) return "";
       return `<button data-tab="${k}" aria-pressed="${tab === k}">${l}${n !== "" ? ` <span class="muted">${n}</span>` : ""}</button>`; }).join("")}</div>`
   + (tab === "mat" ? slMatTab(C, ro) : slTable(rows, C, ro, snap, rowSig))
   + `<datalist id="sl-mats">${STAMM.material.map(m => `<option value="${esc(m.name)}">`).join("")}</datalist><datalist id="sl-ofls">${uniq(d.rows.map(r => r.ofl)).map(x => `<option value="${esc(x)}">`).join("")}</datalist>`;
  slWire(V, C, ro);
  if (slFocus) { const el = V.querySelector(`[data-f="${CSS.escape(slFocus.f)}"]`); if (el) { el.focus(); try { if (slFocus.s != null && el.setSelectionRange) el.setSelectionRange(slFocus.s, slFocus.s); } catch (e) { /* kein Textfeld */ } } slFocus = null; }
}
const slTaCode = k => ((TA && TA.data.groups.flatMap(g => g.items).find(t => t.k === k)) || {}).code || "anderer TA";
function slTable(rows, C, ro, snap, rowSig) {
  const dis = ro ? "disabled" : "", nc = SL_C.length + 4 + (ro ? 0 : 1);
  const head = `<tr>${SL_C.map(([, l]) => `<th>${l}</th>`).join("")}<th class="n">kg</th><th class="n">m²</th><th>Bereiche</th>${ro ? "" : "<th></th>"}</tr>`;
  const body = rows.map(r => { const i = SL.data.rows.indexOf(r), f = k => `data-f="${r.k}:${k}"`, ch = snap && snap[r.k] !== rowSig(r) ? " chg" : "";
    if (r.art === "text") return `<tr class="sl-text${ch}" data-i="${i}"><td colspan="${nc - (ro ? 0 : 1)}"><input class="ta-in b" ${f("bez")} data-k="bez" value="${esc(r.bez || "")}" ${dis} aria-label="Überschrift"></td>${ro ? "" : slAct()}</tr>`;
    const c = C.get(r.k) || {}, stkOk = isFinite(c.stk), expr = /[^\d.\s]/.test(String(r.stk || ""));
    return `<tr class="sl-r${ch}${c.err ? " err" : ""}" data-i="${i}" title="${esc(c.err || "")}">${SL_C.map(([k, , w, n]) => {
      if (k === "stk") return `<td><input class="ta-in n" style="width:${w}em" ${f(k)} data-k="${k}" value="${esc(r.stk ?? "")}" ${dis} aria-label="Stückzahl">${expr ? `<span class="sl-calc ${stkOk ? "" : "bad"}">= ${stkOk ? n3(c.stk) : "?"}</span>` : ""}</td>`;
      const list = k === "mat" ? ` list="sl-mats"` : k === "ofl" ? ` list="sl-ofls"` : "";
      return `<td><input class="ta-in${n ? " n" : ""}${k === "pos" && r.pos && r.auto ? " auto" : ""}" style="width:${w}em" ${f(k)} data-k="${k}"${list} value="${esc(r[k] ?? "")}" ${dis} aria-label="${k}"></td>`; }).join("")}
      <td class="n">${c.kg ? chf(c.kg, 1) : ""}</td><td class="n">${c.m2 ? chf(c.m2, 2) : ""}</td>
      <td class="sl-ber">${SL_BER.map(([b, l]) => `<button class="sl-b${(r.ber || []).includes(b) ? " on" : ""}" data-ber="${b}" title="${l}" ${dis}>${SL_BK[b]}</button>`).join("")}</td>${ro ? "" : slAct()}</tr>`; }).join("");
  const L = rows.filter(r => !r.art), kg = L.reduce((a, r) => a + (C.get(r.k)?.kg || 0), 0), m2 = L.reduce((a, r) => a + (C.get(r.k)?.m2 || 0), 0);
  return `<div class="tbl-wrap sl-wrap"><table class="sl-t"><thead>${head}</thead><tbody>${body || `<tr><td colspan="${nc}" class="muted">Noch keine Teile${SL_UI.tab !== "alle" ? " in diesem Bereich" : ""}.</td></tr>`}</tbody>
    <tfoot><tr><td colspan="${SL_C.length}">${L.length} Teile</td><td class="n">${chf(kg, 1)}</td><td class="n">${chf(m2, 2)}</td><td colspan="${ro ? 1 : 2}"></td></tr></tfoot></table></div>
   ${ro ? "" : `<div class="row" style="margin-top:10px"><button class="btn small" id="sl-add">+ Teil</button><button class="btn small" id="sl-addt">+ Überschrift</button>
     <span class="hint">Neue Teile bekommen automatisch die nächste freie Nummer (Blech nach Material, Stab, …). Stückzahl darf rechnen: 484+16 oder [44156]*2 für «2 pro Teil 44156». Gelb umrandete Zeilen sind seit dem letzten Index geändert.</span></div>`}`;
}
const slAct = () => `<td class="ta-act"><button class="ovrbtn" data-a="up" title="nach oben">↑</button><button class="ovrbtn" data-a="down" title="nach unten">↓</button><button class="ovrbtn" data-a="ins" title="Zeile darunter einfügen">＋</button><button class="ovrbtn" data-a="dup" title="duplizieren">⧉</button><button class="ovrbtn" data-a="del" title="löschen">✕</button></td>`;
function slBedarf(C) {
  const G = new Map(); SL.data.rows.forEach(r => { const c = C.get(r.k); if (r.art || !c || !c.m2) return; const key = (r.mat || "?") + "|" + (slNum(r.dicke) || 0);
    if (!G.has(key)) G.set(key, { mat: r.mat || "?", dicke: slNum(r.dicke) || 0, m2: 0, kg: 0, n: 0 }); const g = G.get(key); g.m2 += c.m2; g.kg += c.kg; g.n++; });
  return [...G.values()].sort((a, b) => a.mat.localeCompare(b.mat) || a.dicke - b.dicke);
}
function slMatTab(C, ro) {
  const B = slBedarf(C), T = SL.data.tafeln, v = SL.data.verschnitt ?? 15, dis = ro ? "disabled" : "";
  const rows = B.map(g => { const ts = T.map((t, i) => ({ t, i })).filter(x => x.t.mat === g.mat && +x.t.dicke === g.dicke), tm2 = ts.reduce((a, x) => a + (x.t.anz || 0) * (x.t.b || 0) * (x.t.l || 0) / 1e6, 0);
    const vor = Math.ceil(g.m2 * (1 + v / 100) / 4.5), aus = tm2 ? g.m2 / tm2 * 100 : 0;
    return `<tr class="ta-g"><td><b>${esc(g.mat)}</b></td><td class="n"><b>${n3(g.dicke)}</b></td><td class="n">${chf(g.m2, 1)}</td><td class="n">${chf(g.kg)}</td><td class="n">${chf(tm2, 1)}</td><td class="n ${tm2 && aus > 100 ? "bad" : ""}">${tm2 ? chf(aus) + " %" : "–"}</td>
      <td>${ts.length ? "" : `<span class="hint">Vorschlag: ${vor} Tafeln 3000 × 1500 (mit ${v} % Verschnitt)</span>`}${ro ? "" : ` <button class="btn small" data-tadd="${esc(g.mat)}|${g.dicke}">+ Tafel</button>`}</td></tr>`
      + ts.map(({ t, i }) => `<tr data-t="${i}"><td></td><td></td><td colspan="2" class="muted">Tafel</td><td colspan="2"><input class="ta-in n" data-tf="anz" data-f="tf${i}a" value="${t.anz ?? ""}" style="width:4em" ${dis} aria-label="Anzahl"> × <input class="ta-in n" data-tf="b" data-f="tf${i}b" value="${t.b ?? ""}" style="width:5em" ${dis} aria-label="Breite"> × <input class="ta-in n" data-tf="l" data-f="tf${i}l" value="${t.l ?? ""}" style="width:5em" ${dis} aria-label="Länge"> mm</td>
        <td>${chf((t.anz || 0) * (t.b || 0) * (t.l || 0) / 1e6, 1)} m² ${ro ? "" : `<button class="ovrbtn" data-tdel="${i}" title="Tafel entfernen">✕</button>`}</td></tr>`).join(""); }).join("");
  return `<div class="tbl-wrap"><table><thead><tr><th>Material</th><th class="n">Dicke</th><th class="n">Bedarf m²</th><th class="n">kg</th><th class="n">Tafeln m²</th><th class="n">Ausnutzung</th><th>Tafeln</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="muted">Keine Bleche mit Breite, Länge und Dicke.</td></tr>`}</tbody></table></div>
    <p class="hint">Bedarf = Stück × Breite × Länge aller Bleche je Material und Dicke. Tafeln aus dem Schachteln eintragen; die Ausnutzung zeigt, ob genug bestellt ist. Verschnitt für den Vorschlag: ${ro ? v + " %" : `<input class="ta-in n" id="sl-vs" data-f="vs" value="${v}" style="width:3.5em"> %`}</p>`;
}
function slRowNew(extra) { return { k: taUid(), bt: "", pos: "", bezug: "", stk: "", idx: "", mat: "", bez: "", ber: [SL_UI.tab !== "alle" && SL_UI.tab !== "mat" ? SL_UI.tab : "zb"], ...extra }; }
function slWire(V, C, ro) {
  const X = s => V.querySelector(s), on = (s, ev, fn) => { const e = X(s); if (e) e[ev] = fn; }, d = SL.data;
  V.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { SL_UI.tab = b.dataset.tab; slRender(); });
  on("#sl-prt", "onclick", () => slPrint(C));
  on("#sl-xls", "onclick", () => slExport(C));
  on("#sl-nr", "onclick", slNrDlg);
  on("#sl-hist", "onclick", slHistDlg);
  if (ro) return;
  on("#sl-undo", "onclick", () => slUndo(false));
  on("#sl-redo", "onclick", () => slUndo(true));
  on("#sl-avor", "onchange", e => { d.head.avor = e.target.value.trim(); slChanged(); });
  on("#sl-status", "onchange", e => { d.status = e.target.value; slChanged(true); });
  on("#sl-hx", "onclick", () => { d.hinweise = []; slChanged(true); });
  on("#sl-imp", "onclick", () => X("#sl-file").click());
  on("#sl-file", "onchange", e => slImport(e.target));
  on("#sl-paste", "onclick", slPasteDlg);
  on("#sl-stamm", "onclick", slStammDlg);
  on("#sl-frei", "onclick", slFreigabe);
  on("#sl-add", "onclick", () => { const tab = SL_UI.tab, n = slRowNew(); let at = d.rows.length;
    if (tab !== "alle" && tab !== "mat") { for (let i = d.rows.length - 1; i >= 0; i--) if ((d.rows[i].ber || []).includes(tab)) { at = i + 1; break; } }
    d.rows.splice(at, 0, n); slFocus = { f: n.k + ":bez" }; slChanged(true); });
  on("#sl-addt", "onclick", () => { d.rows.push({ k: taUid(), art: "text", bez: "", ber: [] }); slFocus = { f: d.rows[d.rows.length - 1].k + ":bez" }; slChanged(true); });
  on("#sl-vs", "onchange", e => { d.verschnitt = slNum(e.target.value) ?? 15; slChanged(); });
  V.querySelectorAll("[data-tadd]").forEach(b => b.onclick = () => { const [mat, di] = b.dataset.tadd.split("|"); d.tafeln.push({ mat, dicke: +di, b: 1500, l: 3000, anz: 1 }); slChanged(true); });
  V.querySelectorAll("[data-tdel]").forEach(b => b.onclick = () => { d.tafeln.splice(+b.dataset.tdel, 1); slChanged(true); });
  V.querySelectorAll("[data-tf]").forEach(el => el.onchange = () => { const t = d.tafeln[+el.closest("tr").dataset.t]; t[el.dataset.tf] = slNum(el.value) || 0; slChanged(); });
  const tbl = X(".sl-t"); if (!tbl) return;
  tbl.addEventListener("change", e => { const el = e.target, tr = el.closest("tr[data-i]"); if (!tr || !el.dataset.k) return; const r = d.rows[+tr.dataset.i], k = el.dataset.k;
    const col = SL_C.find(c => c[0] === k); let v = el.value.trim();
    if (col && col[3]) v = slNum(v) ?? ""; r[k] = v;
    if ((k === "pos" || k === "bt") && !v) r.nonr = true; if ((k === "pos" || k === "bt") && v) { delete r.nonr; delete r.auto; }
    if (!r.art && !r.pos && !r.bt && !r.nonr) { const kk = slKreis(r); const nr = kk && slNextNr(kk); if (nr) { r.pos = nr; r.auto = true; } }
    slChanged(); });
  tbl.addEventListener("paste", e => { const t = (e.clipboardData || {}).getData?.("text") || ""; if (!/\t|\n./.test(t.trim())) return; e.preventDefault();
    const tr = e.target.closest("tr[data-i]"); slPasteRows(t, tr ? +tr.dataset.i + 1 : d.rows.length); });
  tbl.addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; const tr = b.closest("tr[data-i]"); if (!tr) return; const i = +tr.dataset.i, r = d.rows[i];
    if (b.dataset.ber) { const s = new Set(r.ber || []); s.has(b.dataset.ber) ? s.delete(b.dataset.ber) : s.add(b.dataset.ber); r.ber = SL_BER.map(x => x[0]).filter(x => s.has(x)); return slChanged(true); }
    const a = b.dataset.a, mv = j => { if (j < 0 || j >= d.rows.length) return; [d.rows[i], d.rows[j]] = [d.rows[j], d.rows[i]]; };
    if (a === "up") { mv(i - 1); return slChanged(true); } if (a === "down") { mv(i + 1); return slChanged(true); }
    if (a === "ins") { d.rows.splice(i + 1, 0, slRowNew({ mat: r.mat || "", dicke: r.dicke, ofl: r.ofl || "", ber: [...(r.ber || ["zb"])] })); slFocus = { f: d.rows[i + 1].k + ":bez" }; return slChanged(true); }
    if (a === "dup") { const c = JSON.parse(JSON.stringify(r)); c.k = taUid(); c.pos = ""; c.bt = ""; delete c.auto; delete c.nonr; d.rows.splice(i + 1, 0, c); slAutoNr(); return slChanged(true); }
    if (a === "del") return confirmDlg(`Zeile «${[r.pos || r.bt, r.bez].filter(Boolean).join(" ") || "leer"}» löschen?`, "Löschen", () => { d.rows.splice(i, 1); slChanged(true); });
  });
}

/* ---------- Einfügen aus Excel / CAD-Liste ---------- */
const SL_HDR = [["bt", /^bt$/], ["pos", /^pos|^nr|^teil.?nr/], ["bezug", /^bezug/], ["stk", /^stk|^stück|^anz|^menge/], ["idx", /^index/], ["mat", /^mat|^werkstoff/], ["bez", /^bezeich|^benenn|^beschr/],
  ["dicke", /^dicke|^stärke|^t$/], ["breite", /^breite|^b$/], ["laenge", /^länge|^laenge|^l$/], ["kgm", /^kg\/m$|^gew.*profil/], ["artnr", /^art|^din/], ["anfr", /^anfrage/], ["lief", /^werkzeug|^liefer/], ["plan", /^plan/], ["bem", /^bem/], ["ofl", /^ausf|^oberfl/]];
function slPasteRows(text, at) {
  const lines = text.replace(/\r/g, "").split("\n").filter(l => l.trim()), d = SL.data; if (!lines.length) return;
  let map = null; const h = lines[0].split("\t").map(x => x.trim().toLowerCase());
  if (h.some(x => /bezeich|^pos|^stk|^material/.test(x))) { map = h.map(x => (SL_HDR.find(([, re]) => re.test(x)) || [null])[0]); lines.shift(); }
  else { const c0 = lines[0].split("\t"); map = SL_C.map(c => c[0]).slice(0, c0.length); if (c0.length < 4) map = ["pos", "stk", "mat", "bez", "dicke", "breite", "laenge"].slice(0, c0.length); }
  const add = lines.map(l => { const c = l.split("\t"), r = slRowNew(); map.forEach((k, j) => { if (!k || c[j] == null) return; const v = c[j].trim(); const col = SL_C.find(x => x[0] === k); r[k] = col && col[3] ? (slNum(v) ?? "") : v; });
    if (!r.bez && !r.mat && !r.pos) { r.art = "text"; r.bez = c.find(x => x.trim())?.trim() || ""; r.ber = []; } return r; }).filter(r => r.bez || r.pos || r.stk);
  d.rows.splice(at, 0, ...add); const n = slAutoNr(); toast(`${add.length} Zeilen eingefügt${n ? ", " + n + " Nummern vergeben" : ""}.`); slChanged(true);
}
function slPasteDlg() {
  const dl = $("#dlg"); dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(640px,86vw)"><h3>Zeilen aus Excel oder CAD-Liste einfügen</h3>
    <p class="muted" style="margin:0">Zellen in Excel markieren, kopieren (Ctrl+C) und hier einfügen (Ctrl+V). Mit Überschriftenzeile werden die Spalten erkannt (Pos., Stk., Material, Bezeichnung, Dicke, Breite, Länge …), sonst gilt die Reihenfolge der Stückliste. Neue Teile kommen in den Bereich «${esc((SL_BER.find(b => b[0] === SL_UI.tab) || [0, "Zusammenbau"])[1])}».</p>
    <textarea id="sl-pt" rows="10" style="font-family:var(--f-mono);font-size:.8rem;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--surface)"></textarea>
    <div class="row"><button class="btn primary" value="ok">Einfügen</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  dl.onclose = () => { dl.onclose = null; if (dl.returnValue === "ok") slPasteRows($("#sl-pt").value, SL.data.rows.length); }; dl.showModal(); setTimeout(() => $("#sl-pt").focus(), 0);
}

/* ---------- Excel einlesen ---------- */
async function slImport(input) {
  const f = input.files[0]; input.value = ""; if (!f) return;
  const fd = new FormData(); fd.append("datei", f);
  let r; try { r = await api("POST", `/api/projekte/${PROJ.id}/import/stueckliste`, fd, true); } catch (e) { return fail(e); }
  const t = slTA(), n = r.rows.filter(x => !x.art).length, other = r.kopf["TA-Nummer"] && r.kopf["TA-Nummer"] !== t.code;
  const go = async () => {
    const d = SL.data; d.rows = r.rows.map(x => ({ ...x, k: taUid() })); d.tafeln = r.tafeln || []; d.hinweise = r.hinweise || [];
    if (r.kopf["Sachbearbeiter AVOR"]) d.head.avor = r.kopf["Sachbearbeiter AVOR"];
    let neu = 0; (r.material || []).forEach(m => { if (!STAMM.material.some(x => x.name.toLowerCase() === m.name.toLowerCase())) { STAMM.material.push(m); neu++; } });
    (r.lager || []).forEach(l => { if (!STAMM.lager.some(x => x.typ === l.typ && x.dicke === l.dicke)) { STAMM.lager.push(l); neu++; } });
    if (neu) await stammSave();
    if (!t.resp && r.kopf["Sachbearbeiter Technik"]) { t.resp = r.kopf["Sachbearbeiter Technik"]; taSave(); }
    SL_UI.tab = "alle"; slMark(); await slSave("Stückliste aus " + f.name + " eingelesen"); slRender();
    toast(`${n} Teile eingelesen${r.hinweise.length ? ", " + r.hinweise.length + " Abweichungen zwischen den Blättern (siehe oben)" : ""}.`);
  };
  confirmDlg(`${n} Teile und ${r.tafeln.length} Tafeln gefunden.${other ? ` Achtung: Die Datei gehört zu TA ${r.kopf["TA-Nummer"]}, geöffnet ist ${t.code}.` : ""}${SL.data.rows.length ? " Die bestehende Stückliste wird ersetzt." : ""}`, "Übernehmen", go);
}

/* ---------- Freigabe mit Index ---------- */
function slFreigabe() {
  const d = SL.data, next = d.index ? String.fromCharCode(d.index.charCodeAt(0) + 1) : "A", dl = $("#dlg");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:14px"><h3>Stückliste freigeben</h3>
    <p class="muted" style="margin:0">Die Stückliste bekommt den Index <b>${next}</b> mit Datum und deinem Namen. Spätere Änderungen werden gegenüber diesem Stand markiert.</p>
    <div class="field"><label for="sl-fs">Status</label><select id="sl-fs"><option value="frei">zur Ausführung freigegeben</option><option value="anfrage">nur zur Anfrage</option></select></div>
    <div class="field"><label for="sl-fn">Änderung / Bemerkung</label><input id="sl-fn" placeholder="z. B. Halteblech 322 mm"></div>
    <div class="row"><button class="btn primary" value="ok">Index ${next} setzen</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  dl.onclose = () => { dl.onclose = null; if (dl.returnValue !== "ok") return; slMark();
    d.index = next; d.status = $("#sl-fs").value; d.hist.push({ idx: next, datum: new Date().toISOString(), name: ME.name, note: $("#sl-fn").value.trim(), status: d.status, rows: JSON.parse(JSON.stringify(d.rows)) });
    d.hist.forEach((h, i) => { if (i < d.hist.length - 3) delete h.rows; }); slMark();
    slSave(`Stückliste Index ${next} ${SL_ST[d.status]}`).then(slRender); };
  dl.showModal();
}

/* ---------- Nummern-Übersicht und Stammdaten ---------- */
function slNrDlg() {
  const used = slUsed(), dl = $("#dlg"), K = STAMM.kreise;
  const rows = K.map(k => { const by = new Map(); used.forEach((ta, n) => { const x = +n; if (x >= k.von && x <= k.bis) { if (!by.has(ta)) by.set(ta, []); by.get(ta).push(x); } });
    if (!by.size) return ""; return `<tr><td><b>${esc(k.n)}</b><div class="hint">${k.von}–${k.bis}</div></td><td>${[...by.entries()].map(([ta, L]) => { L.sort((a, b) => a - b); return `<div><b>${esc(slTaCode(ta))}</b> ${esc(slRanges(L))}</div>`; }).join("")}</td></tr>`; }).join("");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(560px,86vw)"><h3>Vergebene Nummern im Projekt</h3>
    <p class="muted" style="margin:0">Entsteht automatisch aus allen Stücklisten. Neue Teile bekommen die nächste freie Nummer; jeder TA erhält im Kreis einen eigenen Block zu ${STAMM.block}.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Kreis</th><th>Teilabschnitte und Nummern</th></tr></thead><tbody>${rows || `<tr><td colspan="2" class="muted">Noch keine Nummern vergeben.</td></tr>`}</tbody></table></div>
    <div class="row"><button class="btn" value="no">Schliessen</button></div></form>`;
  dl.showModal();
}
function slRanges(L) { const out = []; let a = null, b = null; L.forEach(n => { if (a == null) { a = b = n; } else if (n === b + 1) b = n; else { out.push(a === b ? a : a + "–" + b); a = b = n; } }); if (a != null) out.push(a === b ? a : a + "–" + b); return out.join(", "); }
function slStammDlg() {
  const dl = $("#dlg");
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(620px,88vw)"><h3>Stammdaten für alle Projekte</h3>
    <div class="eyebrow">Materialien und spezifisches Gewicht (kg/dm³)</div><textarea id="st-m" rows="6" class="mono" style="padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--surface)">${esc(STAMM.material.map(m => m.name + "\t" + m.dichte).join("\n"))}</textarea>
    <div class="eyebrow">Nummernkreise (Name, von, bis)</div><textarea id="st-k" rows="8" class="mono" style="padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--surface)">${esc(STAMM.kreise.map(k => k.n + "\t" + k.von + "\t" + k.bis).join("\n"))}</textarea>
    <div class="fields"><div class="field"><label for="st-b">Blockgrösse je TA</label><input id="st-b" class="n" value="${STAMM.block}"></div></div>
    <p class="hint" style="margin:0">Eine Zeile pro Eintrag, Werte mit Tabulator getrennt (direkt aus Excel kopierbar). Die Kreise «Bleche Stahl/Aluminium/CNS» und «Stabstangen» nutzt die automatische Nummernvergabe.</p>
    <div class="row"><button class="btn primary" value="ok">Speichern</button><button class="btn" value="no" formnovalidate>Abbrechen</button></div></form>`;
  dl.onclose = async () => { dl.onclose = null; if (dl.returnValue !== "ok") return;
    const m = $("#st-m").value.split("\n").map(l => l.split(/\t|;/)).filter(c => c[0] && c[0].trim() && slNum(c[1])).map(c => ({ name: c[0].trim(), dichte: slNum(c[1]) }));
    const old = STAMM.kreise, k = $("#st-k").value.split("\n").map(l => l.split(/\t|;/)).filter(c => c[0] && c[0].trim() && slNum(c[1]) && slNum(c[2])).map((c, i) => { const n = c[0].trim();
      return { k: (old.find(o => o.n === n) || {}).k || "k" + i + taUid().slice(0, 3), n, von: slNum(c[1]), bis: slNum(c[2]) }; });
    if (m.length) STAMM.material = m; if (k.length) STAMM.kreise = k; STAMM.block = slNum($("#st-b").value) || 50; await stammSave(); slRender(); };
  dl.showModal();
}

/* ---------- Druck und Excel ---------- */
function slOut(C) {
  const tab = SL_UI.tab === "mat" ? "alle" : SL_UI.tab, L = SL.data.rows.filter(r => tab === "alle" || r.art === "text" || (r.ber || []).includes(tab));
  const cols = SL_C.filter(([k]) => L.some(r => !r.art && r[k] !== "" && r[k] != null));
  const titel = tab === "alle" ? "Stückliste" : "Stückliste " + (SL_BER.find(b => b[0] === tab) || [0, ""])[1];
  return { tab, L, cols, titel };
}
function slPrint(C) {
  const { L, cols, titel } = slOut(C), P = $("#print");
  const kg = L.reduce((a, r) => a + (r.art ? 0 : C.get(r.k)?.kg || 0), 0), m2 = L.reduce((a, r) => a + (r.art ? 0 : C.get(r.k)?.m2 || 0), 0);
  const val = (r, k) => { if (k === "stk") { const c = C.get(r.k); return isFinite(c?.stk) ? n3(c.stk) : esc(r.stk || ""); } return esc(r[k] ?? ""); };
  P.innerHTML = `<div class="sl-print"><header class="pr-head"><img src="logo.png" alt="FAHRNI façade systems"><div><div class="pr-eyebrow">Fahrni Kalkulation · ${esc(SL_ST[SL.data.status] || "")}</div><h1>${esc(titel)}</h1></div></header>
    <table class="pr-meta sl-pm">${slKopf().filter(r => r[1]).map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join("")}</table>
    <table class="pr-t sl-pt"><thead><tr>${cols.map(([, l]) => `<th>${l}</th>`).join("")}<th class="n">kg</th><th class="n">m²</th></tr></thead><tbody>${L.map(r => r.art === "text"
      ? `<tr class="sub"><td colspan="${cols.length + 2}">${esc(r.bez)}</td></tr>`
      : `<tr>${cols.map(([k, , , n]) => `<td class="${n || k === "stk" ? "n" : ""}">${val(r, k)}</td>`).join("")}<td class="n">${C.get(r.k)?.kg ? chf(C.get(r.k).kg, 1) : ""}</td><td class="n">${C.get(r.k)?.m2 ? chf(C.get(r.k).m2, 2) : ""}</td></tr>`).join("")}
      <tr class="ft"><td colspan="${cols.length}">${L.filter(r => !r.art).length} Teile</td><td class="n">${chf(kg, 1)}</td><td class="n">${chf(m2, 2)}</td></tr></tbody></table>
    ${SL.data.hist.length ? `<p class="pr-foot">Index: ${SL.data.hist.map(h => esc(h.idx + " " + new Date(h.datum).toLocaleDateString("de-CH") + " " + h.name + (h.note ? " · " + h.note : ""))).join(" | ")}</p>` : ""}</div>`;
  window.print();
}
async function slExport(C) {
  const { L, cols, titel } = slOut(C), t = slTA();
  const body = { datei: `Stückliste ${t.code} ${t.name}`.replace(/[\\/:*?"<>|]/g, "-"), blatt: (titel.replace("Stückliste ", "") || "Stückliste").slice(0, 31), titel: titel + " " + t.code + " " + t.name,
    kopf: slKopf().filter(r => r[1]), cols: [...cols.map(c => c[1]), "kg", "m²"],
    rows: L.map(r => r.art === "text" ? { art: "g", cells: [{ v: r.bez, t: "s" }, ...cols.slice(1).map(() => ({ v: "", t: "s" })), { v: "", t: "s" }, { v: "", t: "s" }] }
      : { art: "t", cells: [...cols.map(([k, , , n]) => { if (k === "stk") { const c = C.get(r.k); return isFinite(c?.stk) ? { v: c.stk, t: "n" } : { v: r.stk || "", t: "s" }; } return n && slNum(r[k]) != null ? { v: slNum(r[k]), t: "n" } : { v: r[k] ?? "", t: "s" }; }),
        { v: Math.round((C.get(r.k)?.kg || 0) * 10) / 10, t: "n" }, { v: Math.round((C.get(r.k)?.m2 || 0) * 100) / 100, t: "n" }] }) };
  try {
    const r = await fetch(`/api/projekte/${PROJ.id}/ta.xlsx`, { method: "POST", headers: { "X-Requested-With": "fahrni", "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Fehler " + r.status);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(await r.blob()), download: fileSafe(body.datei) + ".xlsx" });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { fail(e); }
}

/* ---------- Verlauf: Index-Stände ansehen und wiederherstellen ---------- */
function slHistDlg() {
  const d = SL.data, dl = $("#dlg"), ro = !slEdit();
  dl.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:12px;min-width:min(560px,86vw)"><h3>Verlauf der Stückliste</h3>
    <div class="tbl-wrap"><table><thead><tr><th>Index</th><th>Datum</th><th>Name</th><th>Status</th><th>Bemerkung</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>
    ${d.hist.map((h, i) => `<tr><td><b>${esc(h.idx)}</b></td><td>${new Date(h.datum).toLocaleDateString("de-CH")}</td><td>${esc(h.name)}</td><td>${esc(SL_ST[h.status] || "")}</td><td>${esc(h.note || "")}</td>
      ${ro ? "" : `<td>${h.rows ? `<button class="btn small" type="button" data-rest="${i}" title="Die Teile auf diesen Stand zurücksetzen. Rückgängig bleibt möglich.">Wiederherstellen</button>` : `<span class="hint">nur die letzten 3 Stände</span>`}</td>`}</tr>`).reverse().join("")}</tbody></table></div>
    <div class="row"><button class="btn" value="no">Schliessen</button></div></form>`;
  dl.querySelectorAll("[data-rest]").forEach(b => b.onclick = () => { const h = d.hist[+b.dataset.rest]; d.rows = JSON.parse(JSON.stringify(h.rows)); dl.close(); toast(`Teile auf Index ${h.idx} zurückgesetzt. Mit «Rückgängig» lässt sich das zurücknehmen.`); slChanged(true); });
  dl.showModal();
}

/* ---------- Übersicht aller Stücklisten im Projekt ---------- */
async function vSLListe() {
  const prod = isProd();
  if (!prod && (!TA || TA.pid !== PROJ.id)) await taLoad();
  if (prod) { try { await taLoad(); } catch (e) { TA = null; } }
  const list = await api("GET", `/api/projekte/${PROJ.id}/stuecklisten`), by = new Map(list.map(x => [x.ta_key, x]));
  const V = shell("sl"); V.classList.add("wide");
  const G = TA ? TA.data.groups : [], known = new Set(G.flatMap(g => g.items.map(t => t.k)));
  const pill = x => { const i = (x && x.info) || {}; if (!x) return `<span class="hint">noch keine</span>`; return `<span class="sl-pill s-${esc(i.status || "entwurf")}">${esc(SL_ST[i.status] || "Entwurf")}${i.index ? " · Index " + esc(i.index) : ""}</span>`; };
  const row = t => { const x = by.get(t.k), i = (x && x.info) || {}; if (prod && !x) return "";
    return `<tr><td class="mono">${esc(t.code)}</td><td><a href="#/p/${PROJ.id}/sl/${t.k}">${esc(t.name || "ohne Bezeichnung")}</a></td><td>${esc(t.resp || "")}</td><td class="n">${x ? i.teile || 0 : ""}</td><td>${pill(x)}</td><td class="hint">${x ? when(x.updated_at) + (x.updated_by ? " · " + esc(x.updated_by) : "") : ""}</td></tr>`; };
  const body = G.map(g => { const r = g.items.map(row).join(""); return r ? `<tr class="ta-g"><td class="mono"><b>${esc(g.code)}</b></td><td colspan="5"><b>${esc(g.name)}</b></td></tr>` + r : ""; }).join("")
    + list.filter(x => !known.has(x.ta_key)).map(x => `<tr><td></td><td><a href="#/p/${PROJ.id}/sl/${x.ta_key}">Stückliste ${esc(x.ta_key)}</a></td><td></td><td class="n">${(x.info || {}).teile || 0}</td><td>${pill(x)}</td><td class="hint">${when(x.updated_at)}</td></tr>`).join("");
  V.innerHTML = projHeader(`<div class="row"><button class="btn" id="sl-nr">Nummern</button></div>`)
    + `<p class="muted">${prod ? "Freigegebene Stücklisten dieses Projekts. Öffnen, dann drucken oder im Druckfenster «Als PDF speichern»." : "Zu jedem Teilabschnitt der TA-Struktur gibt es eine Stückliste. Neue Teilabschnitte legst du in der TA-Struktur an."}</p>
    <div class="tbl-wrap"><table><thead><tr><th>TA</th><th>Bauteil</th><th>Verantw.</th><th class="n">Teile</th><th>Status</th><th>Zuletzt</th></tr></thead><tbody>${body || `<tr><td colspan="6" class="muted">${prod ? "Noch keine Stückliste freigegeben." : `Noch keine Teilabschnitte. <a href="#/p/${PROJ.id}/ta">Zur TA-Struktur</a>`}</td></tr>`}</tbody></table></div>`;
  $("#sl-nr").onclick = async () => { await stammLoad(); SL = SL && SL.pid === PROJ.id ? SL : { pid: PROJ.id, ta: "", data: slEmpty() }; SL_UI.list = list; slNrDlg(); };
}

/* ---------- Produktion: Projektliste ---------- */
async function vProdProjekte() {
  PROJ = null; const V = shell("projekte"); V.innerHTML = `<p class="muted">Lade …</p>`;
  const ps = await api("GET", "/api/projekte"), k = isKonstr();
  V.innerHTML = `<div class="eyebrow">${k ? "Konstruktion" : "Produktion"}${ME.abteilung ? " · " + esc(ME.abteilung) : ""}</div><h1>${k ? "Projekte" : "Freigegebene Stücklisten"}</h1>
    <div class="tbl-wrap"><table><thead><tr><th>Nr.</th><th>Projekt</th><th>Ort</th><th class="n">Stücklisten</th></tr></thead><tbody>
    ${ps.map(p => `<tr><td class="mono">${esc(p.kalk_nr)}</td><td><a href="#/p/${p.id}/sl">${esc(p.name)}</a></td><td>${esc(p.ort)}</td><td class="n">${p.listen}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">${k ? "Keine Projekte. Die Projekte, die du siehst, legt der Administrator unter Benutzer fest (Sicht)." : "Noch keine Stückliste freigegeben."}</td></tr>`}</tbody></table></div>`;
}
