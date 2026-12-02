// Rechenlogik: identisch mit internal/calc/calc.go (Blätter Kalkulation, Devi, Budget).
// Handeingaben (ovr) ersetzen den berechneten Wert, der berechnete bleibt daneben sichtbar.
"use strict";
const Calc = (() => {
  const has = o => o != null && o.v != null && o.v !== "";
  function qty(l, p) {
    if (p.b != null && p.h != null) { if (l.fx === "=m2") return p.b * p.h; if (l.fx === "=U") return 2 * (p.b + p.h); }
    return +l.m || 0;
  }
  const lineCalc = (l, p) => qty(l, p) * (+l.ep || 0) * (+l.f || 0);
  const lineTotal = (l, p) => has(l.ovr) ? +l.ovr.v : lineCalc(l, p);
  const hoursCalc = x => ((+x.stk || 0) * (+x.std || 0) + (+x.stk2 || 0) * (+x.min || 0) / 60) * (x.f == null || x.f === "" ? 1 : +x.f);
  const hours = x => has(x.ovr) ? +x.ovr.v : hoursCalc(x);
  function manual(p) {
    return Object.values(p.ovr || {}).filter(has).length + p.lines.filter(l => has(l.ovr)).length + p.labor.filter(x => has(x.ovr)).length;
  }
  function calc(p, S) {
    const O = p.ovr || {};
    const mat = p.lines.reduce((a, l) => a + lineTotal(l, p), 0);
    const hrs = { blech: 0, fab: 0, mon: 0, glas: 0 };
    p.labor.forEach(x => { hrs[x.k] = (hrs[x.k] || 0) + hours(x); });
    const lab = Object.entries(hrs).reduce((a, [k, h]) => a + h * (S.rates[k] || 0), 0);
    const hk = mat + lab;
    const calcd = { tr: hk * S.transport / 100, tb: hk * (S.tb[String(p.tb)] || 0) / 100 };
    const tr = has(O.transport) ? +O.transport.v : calcd.tr;
    const tb = has(O.tb) ? +O.tb.v : calcd.tb;
    const sk = hk + tr + tb;
    calcd.db = sk * S.db / 100;
    let db = has(O.db) ? +O.db.v : calcd.db;
    const ep_calc = Math.round(sk + db);
    const ep = has(O.ep) ? +O.ep.v : ep_calc;
    if (has(O.ep)) db = ep - sk;
    const area = (p.b && p.h) ? p.b * p.h : 0;
    return { mat, hrs, lab, hk, tr, tb, sk, db, ep, ep_calc, calcd, gp: ep * (+p.stk || 0), area, m2: area * (+p.stk || 0), manuell: manual(p) };
  }
  return { calc, qty, lineCalc, lineTotal, hoursCalc, hours, has, manual };
})();
