// Rechenlogik: identisch mit internal/calc/calc.go (Blätter Kalkulation, Devi, Budget).
"use strict";
const Calc = (() => {
  function calc(p, S) {
    const mat = p.lines.reduce((a, l) => a + (+l.m || 0) * (+l.ep || 0) * (+l.f || 0), 0);
    const hrs = { blech: 0, fab: 0, mon: 0, glas: 0 };
    p.labor.forEach(x => { hrs[x.k] = (hrs[x.k] || 0) + (+x.stk || 0) * (+x.std || 0) + (+x.stk2 || 0) * (+x.min || 0) / 60; });
    const lab = Object.entries(hrs).reduce((a, [k, h]) => a + h * (S.rates[k] || 0), 0);
    const fix = p.pauschal != null;
    const hk = mat + lab;
    const tr = fix ? 0 : hk * S.transport / 100;
    const tb = fix ? 0 : hk * (S.tb[String(p.tb)] || 0) / 100;
    const sk = hk + tr + tb;
    const db = fix ? 0 : sk * S.db / 100;
    const ep = fix ? p.pauschal : Math.round(sk + db);
    const area = (p.b && p.h) ? p.b * p.h : 0;
    return { mat, hrs, lab, hk, tr, tb, sk, db, ep, gp: ep * (+p.stk || 0), area, m2: area * (+p.stk || 0) };
  }
  return { calc };
})();
