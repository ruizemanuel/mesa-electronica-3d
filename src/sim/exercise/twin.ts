import { LEAD_PROBE, diodeP, type Bench, type ProbeTarget, type PsuPost } from "../bench";
import { legHoles, type CircuitDef } from "../circuits";
import { NODE, accuracyOf, autoRanges, type Range } from "../dmm";
import { AMBIENT_C, formatSI } from "../resistor";
import { ADC_PER_DIV, VDIVS, nextUp } from "../scope";
import { comma, type Band, type DmmMeas, type Exercise, type GenSetup, type Mistake, type Unit } from "./format";

/** Agujeros de las dos patas de un componente de dos terminales (en el orden de sus pines). */
export function holesOf(def: CircuitDef, id: string): [string, string] {
  const p = def.parts.find((x) => x.id === id);
  if (!p) throw new Error(`Componente ${id} desconocido`);
  const h = legHoles(p);
  if (h.length !== 2) throw new Error(`${id} tiene ${h.length} patas: hay que decir entre cuáles medir`);
  return [h[0], h[1]];
}
export const isResistor = (def: CircuitDef, id: string) => def.parts.some((p) => p.id === id && p.kind === "resistor");
export const RAILS_V: Extract<DmmMeas, { m: "V" }> = { m: "V", red: "RT+:3", black: "RB-:3" };
export const vMeas = (def: CircuitDef, id: string): DmmMeas => {
  const [red, black] = holesOf(def, id);
  return { m: "V", red, black };
};

export function setGen(b: Bench, g: GenSetup): void {
  b.gen.setWave(g.wave);
  b.gen.offset = 0;
  b.gen.setVpp(g.vpp);
  b.gen.setOffset(g.offset);
  b.gen.setFreq(g.freq);
}

export const target = (h: string): ProbeTarget => (h === "psu+" || h === "psu-" || h === "psuGnd" ? { kind: "post", post: h as PsuPost } : { kind: "hole", hole: h });
/** Circuito como se armó, la fuente a `vset` (encendida o no), el multímetro apagado y sus puntas guardadas. */
export function asBuilt(tw: Bench, vset: number, on: boolean): void {
  for (const j of tw.circuit.jumpers) tw.jumperPresent.set(j.id, j.present ?? true);
  tw.psu.vset = vset;
  tw.psu.output = on;
  tw.gen.setOutput(false);
  tw.dmm.setDial("OFF");
  tw.dmm.red = "VOhm";
  tw.probes.red = null;
  tw.probes.black = null;
}
export function cool(tw: Bench): void {
  for (const p of tw.parts.values()) p.tempC = AMBIENT_C;
  for (const d of tw.diodes.values()) d.tempC = AMBIENT_C;
  for (const q of tw.bjts.values()) q.tempC = AMBIENT_C;
}
/** Régimen térmico: la temperatura de cada resistor y diodo (en un zener, con la potencia de la ruptura) y transistor con la potencia que disipa así conectado. */
export function settle(tw: Bench): void {
  for (let k = 0; k < 30; k++) {
    const { sol } = tw.solveAt(tw.dmm.ohmRangeForStep());
    let change = 0;
    for (const p of tw.parts.values()) {
      const t = AMBIENT_C + sol.pR(p.id) * p.rth;
      change = Math.max(change, Math.abs(t - p.tempC));
      p.tempC = t;
    }
    for (const d of tw.diodes.values()) {
      const t = AMBIENT_C + Math.max(0, diodeP(sol, d)) * d.model.rth;
      change = Math.max(change, Math.abs(t - d.tempC));
      d.tempC = t;
    }
    for (const q of tw.bjts.values()) {
      if (!sol.hasBjt(q.id)) continue;
      const t = AMBIENT_C + Math.max(0, sol.pQ(q.id)) * q.model.rth;
      change = Math.max(change, Math.abs(t - q.tempC));
      q.tempC = t;
    }
    if (change < 1e-3) break;
  }
}

export function configure(tw: Bench, meas: Exclude<DmmMeas, { m: "R" }>, vset: number): void {
  asBuilt(tw, vset, true);
  if (meas.m === "V") {
    tw.dmm.setDial("VDC");
    tw.probes.red = target(meas.red);
    tw.probes.black = target(meas.black);
  } else {
    const j = tw.circuit.jumpers.find((x) => x.id === meas.via)!;
    tw.jumperPresent.set(j.id, false);
    tw.dmm.setDial("mA");
    tw.dmm.red = "mA";
    tw.probes.red = target(j.a);
    tw.probes.black = target(j.b);
  }
}
/** Valor verdadero en las bornas del multímetro (V o A). */
export function readDmm(tw: Bench): number {
  const { sol } = tw.solveAt(-1);
  return Math.abs(tw.dmm.dial === "mA" ? sol.iR("dmm:shMa") : sol.vab(NODE.VOhm, NODE.COM));
}

interface Reading {
  cold: number;
  hot: number;
  /** Lecturas ideales posibles (de frío a caliente; en Ω, con y sin REL). */
  lo: number;
  hi: number;
}
/** Lectura ideal de una medición, recién conectada (fría) y en régimen térmico (caliente). */
export function dmmRead(tw: Bench, meas: DmmMeas, vset: number): Reading {
  if (meas.m === "R") {
    // aislado: el resistor más las dos puntas (0,1 Ω, lo que anula REL); caliente si se mide recién apagada la fuente
    const part = tw.parts.get(meas.element)!;
    cool(tw);
    const cold = part.ohms + 2 * LEAD_PROBE;
    asBuilt(tw, vset, true);
    settle(tw);
    const hot = part.ohms + 2 * LEAD_PROBE;
    cool(tw);
    const all = [cold, hot, cold - 2 * LEAD_PROBE, hot - 2 * LEAD_PROBE];
    return { cold, hot, lo: Math.min(...all), hi: Math.max(...all) };
  }
  configure(tw, meas, vset);
  cool(tw);
  const cold = readDmm(tw);
  settle(tw);
  const hot = readDmm(tw);
  cool(tw);
  return { cold, hot, lo: Math.min(cold, hot), hi: Math.max(cold, hot) };
}

const DIAL_OF: Record<DmmMeas["m"], "VDC" | "mA" | "OHM"> = { V: "VDC", I: "mA", R: "OHM" };
export const UNIT_OF: Record<DmmMeas["m"], Unit> = { V: "V", I: "A", R: "Ω" };

/** Exactitud del multímetro para un valor: la del rango más grueso en el que lo puede mostrar el autorango. */
export function dmmTol(m: DmmMeas["m"], x: number): { tol: number; range: Range; text: string } {
  const rs = autoRanges(DIAL_OF[m], x);
  const r = rs[rs.length - 1];
  const tol = accuracyOf(r, x);
  const fs = (q: Range) => formatSI(q.fs, UNIT_OF[m] === "Ω" ? "Ω" : UNIT_OF[m], 3);
  const where = rs.length > 1 ? `${fs(rs[0])} o ${fs(r)} (según de dónde venga el autorango)` : fs(r);
  return { tol, range: r, text: `±(${comma(r.pct, 1)} % + ${r.dgt} díg.) en el rango de ${where}` };
}

/** Banda relativa ±rel alrededor de un valor (para los errores típicos). */
const around = (x: number, rel: number): Band => ({ lo: Math.abs(x) * (1 - rel), hi: Math.abs(x) * (1 + rel) });

export function mk(x: number, rel: number, why: string): Mistake | null {
  if (!isFinite(x) || x === 0) return null;
  return { ...around(x, rel), why };
}

/** Escala vertical razonable: la más fina en la que la señal ocupa hasta 5 divisiones. */
export const vdivFor = (vpp: number) => nextUp(VDIVS, vpp / 5);
export const lsbFor = (vpp: number) => vdivFor(vpp) / ADC_PER_DIV;

/** Gemelo listo para medir señales: el generador encendido, la fuente apagada, CH2 en `probe`. */
export function asSignal(tw: Bench, ex: Exercise, probe?: string): void {
  for (const j of tw.circuit.jumpers) tw.jumperPresent.set(j.id, j.present ?? true);
  tw.psu.output = tw.bjts.size > 0; // un transistor necesita la fuente para polarizarse

  tw.dmm.setDial("OFF");
  tw.probes.red = null;
  tw.probes.black = null;
  if (ex.setup.gen) setGen(tw, ex.setup.gen);
  tw.gen.setOutput(true);
  if (probe) tw.probes.ch2 = target(probe);
  cool(tw);
}

export const inBands = (x: number, bands: Band[]) => bands.some((b) => x >= b.lo && x <= b.hi);
