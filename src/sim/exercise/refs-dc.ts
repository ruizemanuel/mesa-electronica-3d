import { diodeI, type Bench } from "../bench";
import { netOfHole, partsOf } from "../circuits";
import { NODE, RANGES } from "../dmm";
import { comma, formatValue, type Band, type DmmMeas, type Mistake, type Reference, type TaskSpec, type Unit } from "./format";
import { RAILS_V, UNIT_OF, asBuilt, cool, dmmRead, dmmTol, holesOf, inBands, isResistor, mk, target } from "./twin";

// ------------------------------------------------------------------ referencias: multímetro

const netOfTarget = (h: string): string => (h === "psu+" || h === "psu-" ? h : h === "psuGnd" ? "psu:gnd" : netOfHole(h));

function elementLabel(id: string): string {
  return id.startsWith("LED") ? "el LED" : id;
}

/** Tensiones y corrientes de cada componente sin el multímetro (para los errores típicos). */
function plainSolution(tw: Bench, vset: number) {
  asBuilt(tw, vset, true);
  cool(tw);
  const { sol } = tw.solveAt(-1, { withDmm: false });
  const def = tw.circuit;
  const elems = [...partsOf(def, "resistor"), ...partsOf(def, "diode")].map((p) => p.id);
  return {
    sol,
    elems: elems.map((id) => {
      const [a, b] = holesOf(def, id);
      const isR = isResistor(def, id);
      return { id, holes: [a, b] as [string, string], v: Math.abs(sol.vab(netOfHole(a), netOfHole(b))), i: Math.abs(isR ? sol.iR(id) : diodeI(sol, tw.diodes.get(id)!)) };
    }),
    /** Tensiones y corrientes de los transistores: Vbe y Vce (con su explicación), Ic e Ib. */
    bjts: partsOf(def, "bjt")
      .filter((q) => sol.hasBjt(q.id))
      .map((q) => {
        const v = (x: string, y: string) => Math.abs(sol.vab(netOfHole(x), netOfHole(y)));
        return {
          id: q.id,
          pairs: [
            { holes: [q.legs.b, q.legs.e] as [string, string], v: v(q.legs.b, q.legs.e), why: `Esa es Vbe, la tensión entre la base y el emisor de ${q.id}. Las puntas van donde pide la consigna.` },
            { holes: [q.legs.c, q.legs.e] as [string, string], v: v(q.legs.c, q.legs.e), why: `Esa es Vce, la tensión entre el colector y el emisor de ${q.id}.` },
          ],
          ic: Math.abs(sol.icQ(q.id)),
          ib: Math.abs(sol.ibQ(q.id)),
        };
      }),
    supplyV: Math.abs(sol.vab("RT+", "RB-")),
    supplyI: Math.abs(sol.iV("psu:V")),
  };
}

export function dmmReference(tw: Bench, meas: DmmMeas, vset: number): Reference {
  const r = dmmRead(tw, meas, vset);
  const { lo, hi } = r;
  const tLo = dmmTol(meas.m, lo);
  const tHi = dmmTol(meas.m, hi);
  const band = { lo: lo - tLo.tol, hi: hi + tHi.tol };
  const unit = UNIT_OF[meas.m];
  let tol = `${tHi.text} → ±${formatValue(tHi.tol, unit, 2)}`;
  if (hi - lo > 0.3 * tHi.tol) {
    tol += meas.m === "R" ? `. Recién apagada la fuente, el resistor todavía caliente marca ${formatValue(Math.abs(r.hot - r.cold), unit, 2)} distinto` : `. La lectura va de ${formatValue(r.cold, unit)} a ${formatValue(r.hot, unit)} mientras se calientan los componentes`;
  }
  if (meas.m === "R") tol += ". Incluye los 0,1 Ω de las puntas (o no, si usaste REL)";
  const rel = (band.hi - band.lo) / 2 / ((lo + hi) / 2);
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  const def = tw.circuit;
  if (meas.m === "V") {
    const p = plainSolution(tw, vset);
    const here = [netOfTarget(meas.red), netOfTarget(meas.black)].sort().join();
    const same = (h: [string, string]) => [netOfHole(h[0]), netOfHole(h[1])].sort().join() === here;
    for (const e of p.elems) if (!same(e.holes)) add(e.v, `Esa es la tensión sobre ${elementLabel(e.id)}. Las puntas van en las patas del componente que pide la consigna.`);
    for (const q of p.bjts) for (const pr of q.pairs) if (!same(pr.holes)) add(pr.v, pr.why);
    if (!(meas.red === RAILS_V.red && meas.black === RAILS_V.black)) add(p.supplyV, "Esa es la tensión de la fuente: se reparte entre los componentes del circuito.");
    const unloaded = Math.abs(p.sol.vab(netOfTarget(meas.red), netOfTarget(meas.black)));
    if (Math.abs(unloaded - lo) > tLo.tol)
      add(unloaded, "Ese sería el valor sin el multímetro conectado. Con sus 10 MΩ de entrada, el voltímetro queda en paralelo y carga el circuito: la consigna pide lo que marca el instrumento.");
  } else if (meas.m === "I") {
    const p = plainSolution(tw, vset);
    for (const e of p.elems) add(e.i, `Esa es la corriente de ${elementLabel(e.id)}. El amperímetro tiene que quedar en serie con lo que pide la consigna (quitando ${meas.via}).`);
    for (const q of p.bjts) {
      add(q.ic, `Esa es la corriente de colector de ${q.id}. El amperímetro tiene que quedar en serie con lo que pide la consigna (quitando ${meas.via}).`);
      add(q.ib, `Esa es la corriente de base de ${q.id}. El amperímetro tiene que quedar en serie con lo que pide la consigna (quitando ${meas.via}).`);
    }
    add(p.supplyI, "Esa es la corriente total, la que entrega la fuente.");
  } else {
    // medido en el circuito: con los otros caminos en paralelo, o con la fuente encendida
    const holes = holesOf(def, meas.element);
    for (const on of [false, true]) {
      asBuilt(tw, vset, on);
      cool(tw);
      tw.dmm.setDial("OHM");
      tw.probes.red = target(holes[0]);
      tw.probes.black = target(holes[1]);
      const x = ohmmeter(tw);
      if (x !== null && x > 0)
        add(
          x,
          on
            ? "Mediste con la fuente encendida: el óhmetro inyecta su propia corriente y con el circuito alimentado la lectura no vale. Apagá la salida."
            : `Así marca ${meas.element} medido en el circuito: los otros componentes quedan en paralelo. Quitá un puente para aislarlo.`,
        );
    }
    asBuilt(tw, vset, false);
  }
  return { value: (lo + hi) / 2, lo, hi, bands: [band], tol, mistakes };
}

/** Lectura del óhmetro (autorango, ratiométrico) en el gemelo tal como está; null si da OL. */
function ohmmeter(tw: Bench): number | null {
  const ranges = RANGES.OHM;
  for (let i = 0; i < ranges.length; i++) {
    const { sol } = tw.solveAt(i);
    const vx = sol.vab(NODE.VOhm, NODE.COM);
    const den = tw.dmm.ohmVs - vx;
    const r = den <= 1e-12 ? Infinity : (tw.dmm.rref(i) * vx) / den;
    if (isFinite(r) && Math.abs(r) / ranges[i].res <= ranges[i].maxCounts) return r;
  }
  return null;
}

export function calcReference(tw: Bench, spec: Extract<TaskSpec, { kind: "calc" }>, vset: number): Reference {
  const A = dmmRead(tw, spec.a, vset);
  const B = dmmRead(tw, spec.b, vset);
  const f = (a: number, b: number) => (spec.op === "mul" ? a * b : a / b);
  const ta = dmmTol(spec.a.m, A.cold);
  const tb = dmmTol(spec.b.m, B.cold);
  const rel = ta.tol / A.cold + tb.tol / B.cold;
  const vals = [f(A.cold, B.cold), f(A.hot, B.hot)];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const bands: Band[] = [{ lo: lo * (1 - rel), hi: hi * (1 + rel) }];
  const unit: Unit = spec.what === "Req" ? "Ω" : "W";
  const name = (m: DmmMeas["m"]) => (m === "V" ? "voltímetro" : m === "I" ? "amperímetro" : "óhmetro");
  const tol = `${comma((ta.tol / A.cold) * 100, 2)} % del ${name(spec.a.m)} + ${comma((tb.tol / B.cold) * 100, 2)} % del ${name(spec.b.m)} = ±${comma(rel * 100, 1)} % (en una cuenta, las exactitudes relativas se suman) → ±${formatValue(rel * hi, unit, 2)}`;
  // P = V²/R e I²·R, con R medida aparte: también valen
  if (spec.element && spec.what === "P") {
    const R = dmmRead(tw, { m: "R", element: spec.element }, vset);
    const tr = dmmTol("R", R.cold).tol / R.cold;
    const tv = ta.tol / A.cold;
    const ti = tb.tol / B.cold;
    const v2r = [(A.cold * A.cold) / R.cold, (A.hot * A.hot) / R.hot, (A.hot * A.hot) / R.cold];
    const i2r = [B.cold * B.cold * R.cold, B.hot * B.hot * R.hot, B.hot * B.hot * R.cold];
    bands.push({ lo: Math.min(...v2r) * (1 - 2 * tv - tr), hi: Math.max(...v2r) * (1 + 2 * tv + tr) });
    bands.push({ lo: Math.min(...i2r) * (1 - 2 * ti - tr), hi: Math.max(...i2r) * (1 + 2 * ti + tr) });
  }
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), bands)) mistakes.push(m);
  };
  const p = plainSolution(tw, vset);
  if (spec.what === "P") {
    const label = spec.element ? elementLabel(spec.element) : "el componente";
    add(p.supplyV * B.cold, `Usaste la tensión de la fuente: la potencia de ${label} sale de la tensión sobre ${label} (y la corriente que lo atraviesa).`);
    for (const e of p.elems) if (e.id !== spec.element) add(e.v * B.cold, `Usaste la tensión sobre ${elementLabel(e.id)}, no la de ${label}.`);
    for (const e of p.elems) if (e.id !== spec.element) add(e.v * e.i, `Esa es la potencia de ${elementLabel(e.id)}.`);
  } else if (spec.what === "Pin") {
    for (const e of p.elems) add(e.v * e.i, `Esa es la potencia de ${elementLabel(e.id)} sola: la fuente entrega la suma de todas.`);
  } else {
    const sum = [...tw.parts.values()].reduce((s, p) => s + p.r25, 0);
    add(sum, "Sumaste las resistencias como si estuvieran en serie.");
    for (const e of p.elems) if (e.i > 0) add(p.supplyV / e.i, `Usaste la corriente de una sola rama (la de ${elementLabel(e.id)}): la equivalente se calcula con la corriente total.`);
  }
  return { value: (lo + hi) / 2, lo, hi, bands, tol, mistakes };
}
