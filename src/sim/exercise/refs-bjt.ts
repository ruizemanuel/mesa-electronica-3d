import type { Bench } from "../bench";
import { formatSI } from "../resistor";
import { comma, fmtDiv, formatValue, type Band, type DmmMeas, type Exercise, type Mistake, type Reference, type TaskSpec } from "./format";
import { asSignal, configure, cool, dmmRead, dmmTol, inBands, lsbFor, mk, readDmm, settle, target, vdivFor } from "./twin";

// ------------------------------------------------------------------ referencias: transistores y zener

const pctOf = (x: number) => `${comma(x * 100, 2)} %`;

/** β (o Ic/Ib en saturación) con las lecturas del multímetro: todas las combinaciones de frío y caliente. */
export function betaReference(tw: Bench, spec: Extract<TaskSpec, { kind: "beta" }>, vset: number): Reference {
  const C = dmmRead(tw, spec.ic, vset);
  const tc = dmmTol("I", C.cold).tol / C.cold;
  let ibs: number[];
  let rel: number;
  let parts: string;
  let nominal: number | null = null;
  if (spec.ib) {
    const B = dmmRead(tw, spec.ib, vset);
    const tb = dmmTol("I", B.cold).tol / B.cold;
    ibs = [B.cold, B.hot];
    rel = tc + tb;
    parts = `${pctOf(tc)} del amperímetro en Ic + ${pctOf(tb)} en Ib`;
  } else {
    const V = dmmRead(tw, spec.vb!, vset);
    const R = dmmRead(tw, { m: "R", element: spec.rb! }, vset);
    const tv = dmmTol("V", V.cold).tol / V.cold;
    const tr = dmmTol("R", R.cold).tol / R.cold;
    ibs = [V.cold / R.cold, V.hot / R.cold];
    rel = tc + tv + tr;
    parts = `${pctOf(tc)} del amperímetro en Ic + ${pctOf(tv)} del voltímetro y ${pctOf(tr)} del óhmetro en Ib = V / R`;
    nominal = (C.cold * tw.parts.get(spec.rb!)!.spec.nominal) / V.cold;
  }
  const vals = [C.cold, C.hot].flatMap((ic) => ibs.map((ib) => ic / ib));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const value = (C.cold / ibs[0] + C.hot / ibs[1]) / 2;
  const bands: Band[] = [{ lo: lo * (1 - rel), hi: hi * (1 + rel) }];
  let tol = `${parts} = ±${comma(rel * 100, 1)} % (en una cuenta, las exactitudes relativas se suman) → ±${formatValue(rel * hi, "×")}`;
  if (hi - lo > 0.3 * rel * hi) tol += `. Mientras el transistor se calienta, Ic sube: de ${formatValue(C.cold / ibs[0], "×")} recién conectado a ${formatValue(C.hot / ibs[1], "×")} en régimen`;
  const mistakes: Mistake[] = [];
  const add = (x: number | null, why: string) => {
    if (x === null) return;
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), bands)) mistakes.push(m);
  };
  add(1 / value, "Esa es Ib / Ic: es al revés, la corriente de colector sobre la de base.");
  add(nominal, "Usaste el valor nominal de RB: medilo con el óhmetro (puede estar ±5 % lejos) y usá ese.");
  return { value, lo, hi, bands, tol, mistakes };
}

/** Clave de las muestras de componentes del gemelo (para no repetir una simulación larga). */
const samplesKey = (tw: Bench) =>
  [
    [...tw.parts.values()].map((p) => p.r25).join(),
    [...tw.caps.values()].map((c) => c.farads).join(),
    [...tw.diodes.values()].map((d) => d.type + d.vfOffset).join(),
    [...tw.bjts.values()].map((q) => q.type + q.betaScale + q.vbeOffset).join(),
    [...tw.pots.values()].map((p) => p.r25 + p.pos).join(),
  ].join("|");
let gainCache: { key: string; val: { vpp1: number; vpp2: number } } | null = null;

/**
 * Ganancia como la mide el osciloscopio: Vpp de CH2 sobre Vpp de CH1 en régimen, simulando el circuito
 * en el tiempo (con la distorsión que tenga a esa amplitud), no con el modelo lineal.
 */
export function gainReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "gain" }>): Reference {
  const key = [ex.circuit, ex.seed, spec.input, spec.output, spec.freq, tw.psu.vset, samplesKey(tw)].join("|");
  let r = gainCache?.key === key ? gainCache.val : null;
  if (!r) {
    asSignal(tw, ex);
    tw.probes.ch1 = target(spec.input);
    tw.probes.ch2 = target(spec.output);
    tw.gen.setFreq(spec.freq);
    tw.scope.running = false; // el gemelo no necesita redibujar la pantalla
    for (let t = 0; t < 0.15 - 1e-9; t += 0.02) tw.step(0.02);
    let lo1 = Infinity;
    let hi1 = -Infinity;
    let lo2 = Infinity;
    let hi2 = -Infinity;
    tw.sampler = (_t, a, b) => {
      lo1 = Math.min(lo1, a);
      hi1 = Math.max(hi1, a);
      lo2 = Math.min(lo2, b);
      hi2 = Math.max(hi2, b);
    };
    for (let t = 0; t < Math.max(0.04, 4 / spec.freq) - 1e-9; t += 0.02) tw.step(0.02);
    tw.sampler = null;
    r = { vpp1: hi1 - lo1, vpp2: hi2 - lo2 };
    gainCache = { key, val: r };
  }
  const g = r.vpp2 / r.vpp1;
  const l1 = lsbFor(r.vpp1);
  const l2 = lsbFor(r.vpp2);
  const rel = (2 * l1) / r.vpp1 + (2 * l2) / r.vpp2;
  const band = { lo: g * (1 - rel), hi: g * (1 + rel) };
  const tol = `Vpp de CH1 a ${fmtDiv(vdivFor(r.vpp1), "V")} y de CH2 a ${fmtDiv(vdivFor(r.vpp2), "V")}, cada uno con ±2 niveles del conversor → ±${comma(rel * 100, 1)} % (±${formatValue(g * rel, "×")})`;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(20 * Math.log10(g), "Esa es la ganancia en dB (20·log₁₀ de Vsal/Vent). La consigna pide cuántas veces: Vsal / Vent.");
  add(1 / g, "Esa es Vent / Vsal: la ganancia es la salida sobre la entrada.");
  add(2 * g, "Comparaste el pico a pico de la salida con el pico de la entrada: usá lo mismo en las dos.");
  add(g / 2, "Comparaste el pico de la salida con el pico a pico de la entrada: usá lo mismo en las dos.");
  const rc = tw.parts.get("RC");
  const re = tw.parts.get("RE");
  if (rc && re)
    add(
      rc.spec.nominal / re.spec.nominal,
      "Esa es la cuenta RC / RE con los valores nominales. El circuito real da algo distinto: re = 25 mV / IE queda en serie con RE y los resistores tienen su tolerancia.",
    );
  return { value: g, lo: g, hi: g, bands: [band], tol, mistakes };
}

/**
 * Condición de ensayo: la fuente se ajusta (de a 10 mV) hasta que el amperímetro marque la corriente
 * pedida, con su exactitud y su última cifra, en frío o con el componente ya caliente. La respuesta es la
 * tensión que se mide después (con el puente de vuelta) o la de la fuente.
 */
export function atCurrentReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "atCurrent" }>): Reference {
  const iMeas: DmmMeas = { m: "I", via: spec.via };
  const reading = (v: number, hot: boolean) => {
    configure(tw, iMeas, v);
    cool(tw);
    if (hot) settle(tw);
    const x = readDmm(tw);
    cool(tw);
    return x;
  };
  const vFor = (i: number, hot: boolean) => {
    let lo = 0;
    let hi = tw.psu.vMax;
    for (let k = 0; k < 32; k++) {
      const m = (lo + hi) / 2;
      if (reading(m, hot) < i) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const tI = dmmTol("I", spec.target);
  const dI = tI.tol + tI.range.res / 2;
  const vs = [vFor(spec.target - dI, false), vFor(spec.target + dI, false), vFor(spec.target - dI, true), vFor(spec.target + dI, true)];
  const vMin = Math.min(...vs) - 0.01;
  const vMax = Math.max(...vs) + 0.01;
  const vMid = vFor(spec.target, false);
  const mA = `${comma(spec.target * 1e3, 0)} mA`;
  const iText = `la corriente se ajusta con ±${formatSI(dI, "A", 2)} (${tI.text} y la última cifra) y la fuente de a 10 mV`;
  const asked = asBuiltReading(tw, spec.meas, ex.setup.vset);
  if (spec.meas === "psu") {
    const d = (v: number) => 0.005 * v + 0.02; // display de la fuente: ±(0,5 % + 2 díg.)
    const band = { lo: vMin - d(vMin), hi: vMax + d(vMax) };
    const rel = (band.hi - band.lo) / 2 / vMid;
    const mistakes: Mistake[] = [];
    const add = (x: number, why: string) => {
      const m = mk(x, rel, why);
      if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
    };
    add(asked, `Esa es la tensión con la que arranca el ejercicio: ajustá la fuente hasta que circulen ${mA}.`);
    return { value: vMid, lo: vMin, hi: vMax, bands: [band], tol: `${iText}: la fuente queda entre ${formatValue(vMin, "V")} y ${formatValue(vMax, "V")}, y su display tiene ±(0,5 % + 2 díg.)`, mistakes };
  }
  const meas = spec.meas;
  const reads = [vMin, vMax].map((v) => dmmRead(tw, meas, v));
  const lo = Math.min(...reads.map((x) => x.lo));
  const hi = Math.max(...reads.map((x) => x.hi));
  const tLo = dmmTol("V", lo);
  const tHi = dmmTol("V", hi);
  const band = { lo: lo - tLo.tol, hi: hi + tHi.tol };
  const tol = `${iText}: así la lectura va de ${formatValue(lo, "V")} a ${formatValue(hi, "V")} (por la resistencia del componente y lo que se calienta). El voltímetro suma ${tHi.text} → ±${formatValue(tHi.tol, "V", 2)}`;
  const rel = (band.hi - band.lo) / 2 / ((lo + hi) / 2);
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(asked, `Esa es la tensión con la fuente en ${comma(ex.setup.vset, ex.setup.vset % 1 ? 1 : 0)} V: para esta consigna, ajustala hasta que circulen ${mA}.`);
  for (const d of tw.diodes.values()) if (d.model.zener) add(d.model.zener.vz, "Esa es la tensión nominal del zener: cada uno da distinto (por eso la hoja de datos da un rango). Medila.");
  return { value: (lo + hi) / 2, lo, hi, bands: [band], tol, mistakes };
}

/** Lo que se leería sin ajustar nada: el voltímetro con la fuente del ejercicio, o esa misma tensión. */
function asBuiltReading(tw: Bench, meas: Extract<DmmMeas, { m: "V" }> | "psu", vset: number): number {
  if (meas === "psu") return vset;
  const r = dmmRead(tw, meas, vset);
  return (r.lo + r.hi) / 2;
}
