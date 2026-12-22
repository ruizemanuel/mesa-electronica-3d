import { acSolve, argDeg, cdiv, mag, type Phasor } from "../ac";
import { EARTH, GROUND, type Bench } from "../bench";
import { netOfHole } from "../circuits";
import { formatFreq } from "../fgen";
import { solve } from "../mna";
import { formatSI } from "../resistor";
import { ADC_PER_DIV, HDIVS, POINTS, TDIVS, nextUp } from "../scope";
import { Transient } from "../transient";
import { comma, fmtDiv, type Exercise, type Mistake, type Reference, type TaskSpec } from "./format";
import { asSignal, dmmRead, dmmTol, inBands, lsbFor, mk, vdivFor } from "./twin";

// ------------------------------------------------------------------ referencias: osciloscopio

/** Búsqueda en escala logarítmica de la frecuencia donde fn cruza `target` (fn decreciente). */
function findFreq(fn: (f: number) => number, targetVal: number, lo = 1, hi = 1e6): number {
  let a = Math.log(lo);
  let b = Math.log(hi);
  for (let k = 0; k < 70; k++) {
    const m = (a + b) / 2;
    if (fn(Math.exp(m)) > targetVal) a = m;
    else b = m;
  }
  return Math.exp((a + b) / 2);
}

interface AcPoint {
  h: Phasor;
  vin: Phasor;
  vout: Phasor;
}
function acProbe(tw: Bench, input: string, output: string): (f: number) => AcPoint {
  const net = tw.build(-1, "OFF", { withDmm: false });
  const nin = netOfHole(input);
  const nout = netOfHole(output);
  return (f) => {
    const s = acSolve(net, GROUND, f, "gen:V");
    const vin = s.vab(nin, EARTH);
    const vout = s.vab(nout, EARTH);
    return { h: cdiv(vout, vin), vin, vout };
  };
}

/** Error de fase (grados) de un cruce por cero leído con ±1,5 niveles del conversor en cada canal. */
const phaseErr = (lsb1: number, a1: number, lsb2: number, a2: number) => (180 / Math.PI) * 1.5 * (lsb1 / a1 + lsb2 / a2);

export function fcReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "fc" }>): Reference {
  asSignal(tw, ex, spec.output);
  const at = acProbe(tw, spec.input, spec.output);
  const fc = findFreq((f) => mag(at(f).h), Math.SQRT1_2);
  const amp = ex.setup.gen!.vpp / 2;
  const p = at(fc);
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const l1 = lsbFor(2 * a1);
  const l2 = lsbFor(2 * a2);
  // método de la relación: Vpp de cada canal con ±2 niveles
  const dr = Math.SQRT1_2 * ((2 * l1) / (2 * a1) + (2 * l2) / (2 * a2));
  const k = 1.01;
  const dH = Math.abs(mag(at(fc * k).h) - mag(at(fc / k).h)) / (fc * (k - 1 / k));
  const dfRatio = dr / dH;
  // método de la fase (−45°)
  const dPh = Math.abs(argDeg(at(fc * k).h) - argDeg(at(fc / k).h)) / (fc * (k - 1 / k));
  const dfPhase = phaseErr(l1, a1, l2, a2) / dPh;
  const tolF = Math.max(dfRatio, dfPhase);
  const band = { lo: fc - tolF, hi: fc + tolF };
  const rel = tolF / fc;
  const tol = `buscando dónde CH2/CH1 = 0,707 con CH1 a ${fmtDiv(vdivFor(2 * a1), "V")} y CH2 a ${fmtDiv(vdivFor(2 * a2), "V")}: la relación se lee con ±${comma(dr * 100, 1)} % → ±${formatFreq(tolF)}`;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  const fGen = findFreq((f) => mag(at(f).vout), Math.SQRT1_2);
  add(fGen, "Comparaste la salida con la amplitud que programa el generador: sus 50 Ω de salida bajan la tensión en la entrada del filtro. Compará CH2 con CH1, que mide la entrada real.");
  add(findFreq((f) => mag(at(f).h), 0.5), "Ahí la salida es la mitad de la entrada (−6 dB). La frecuencia de corte es donde cae al 70,7 % (−3 dB).");
  add(2 * Math.PI * fc, "Eso es ω = 2π·fc, en rad/s. La consigna pide la frecuencia en Hz.");
  add(fc / (2 * Math.PI), "Dividiste por 2π de más: fc ya está en Hz.");
  return { value: fc, lo: fc, hi: fc, bands: [band], tol, mistakes };
}

export function phaseReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "phase" }>): Reference {
  asSignal(tw, ex, spec.output);
  const p = acProbe(tw, spec.input, spec.output)(spec.freq);
  const phi = -argDeg(p.h);
  const amp = ex.setup.gen!.vpp / 2;
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const tdiv = nextUp(TDIVS, 2.5 / (spec.freq * HDIVS));
  const dt = (HDIVS * tdiv) / POINTS;
  const dMeas = phaseErr(lsbFor(2 * a1), a1, lsbFor(2 * a2), a2);
  const dCur = 360 * spec.freq * 2 * dt;
  const tolP = dMeas + dCur;
  const band = { lo: phi - tolP, hi: phi + tolP };
  const tol = `con ${fmtDiv(tdiv, "s")} los cursores tienen ±2 puntos de ${formatSI(dt, "s", 2)} (${comma(dCur, 1)}°) y cada cruce por cero se lee con ±1,5 niveles del conversor (${comma(dMeas, 1)}°) → ±${comma(tolP, 1)}°`;
  const rel = tolP / phi;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(90 - phi, "Ese es el complemento (90° − φ). La fase es el corrimiento entre los cruces por cero de la entrada y la salida.");
  add((phi * Math.PI) / 180, "Eso está en radianes: la consigna pide grados.");
  const p2 = acProbe(tw, spec.input, spec.output)(ex.setup.gen!.freq);
  add(-argDeg(p2.h), `Esa es la fase a ${formatSI(ex.setup.gen!.freq, "Hz", 3)}: poné el generador en la frecuencia que pide la consigna.`);
  return { value: phi, lo: phi, hi: phi, bands: [band], tol, mistakes };
}

export function attenReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "atten" }>): Reference {
  asSignal(tw, ex, spec.output);
  const p = acProbe(tw, spec.input, spec.output)(spec.freq);
  const g = mag(p.h);
  const att = -20 * Math.log10(g);
  const amp = ex.setup.gen!.vpp / 2;
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const l1 = lsbFor(2 * a1);
  const l2 = lsbFor(2 * a2);
  const tolDb = (20 / Math.LN10) * ((2 * l1) / (2 * a1) + (2 * l2) / (2 * a2));
  const band = { lo: att - tolDb, hi: att + tolDb };
  const tol = `Vpp de CH1 a ${fmtDiv(vdivFor(2 * a1), "V")} y de CH2 a ${fmtDiv(vdivFor(2 * a2), "V")}, cada uno con ±2 niveles del conversor → ±${comma(tolDb, 2)} dB`;
  const rel = tolDb / att;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(g, "Eso es la relación Vsal/Vent. En decibeles: 20·log₁₀(Vent/Vsal).");
  add(1 / g, "Eso es la relación Vent/Vsal. En decibeles: 20·log₁₀(Vent/Vsal).");
  add(att / 2, "Usaste 10·log₁₀: ese es el de las potencias. Para tensiones es 20·log₁₀.");
  return { value: att, lo: att, hi: att, bands: [band], tol, mistakes };
}

/**
 * Pendiente de la caída entre f1 y f2 (dB por década, positiva si la salida cae): sale de dos
 * atenuaciones, cada una con la tolerancia de la consigna de atenuación (±2 niveles del conversor en el
 * Vpp de cada canal), y las dos se reparten en las décadas que hay entre las frecuencias.
 */
export function slopeReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "slope" }>): Reference {
  asSignal(tw, ex, spec.output);
  const at = acProbe(tw, spec.input, spec.output);
  const amp = ex.setup.gen!.vpp / 2;
  const read = (f: number) => {
    const p = at(f);
    const a1 = amp * mag(p.vin);
    const a2 = amp * mag(p.vout);
    const tol = (20 / Math.LN10) * ((2 * lsbFor(2 * a1)) / (2 * a1) + (2 * lsbFor(2 * a2)) / (2 * a2));
    return { att: -20 * Math.log10(mag(p.h)), tol };
  };
  const A = read(spec.f1);
  const B = read(spec.f2);
  const dec = Math.log10(spec.f2 / spec.f1);
  const slope = (B.att - A.att) / dec;
  const tolS = (A.tol + B.tol) / dec;
  const band = { lo: slope - tolS, hi: slope + tolS };
  const tol = `atenuación a ${formatFreq(spec.f1)} con ±${comma(A.tol, 2)} dB y a ${formatFreq(spec.f2)} con ±${comma(B.tol, 2)} dB (Vpp de cada canal con ±2 niveles del conversor), repartidos en ${comma(dec, 2)} década${Math.abs(dec - 1) < 1e-9 ? "" : "s"} → ±${comma(tolS, 2)} dB/década`;
  const rel = tolS / slope;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(20, "Ese es el valor del libro: la asíntota de −20 dB/década, a la que la curva se acerca muy por encima de fc. Entre estas dos frecuencias todavía no llegó: medí las dos atenuaciones y hacé la cuenta.");
  add(slope * Math.log10(2), "Eso es por octava (cada vez que la frecuencia se duplica). La consigna pide por década (cada vez que se multiplica por 10).");
  add(slope / 2, "Usaste 10·log₁₀: ese es el de las potencias. Para tensiones es 20·log₁₀.");
  add(slope / Math.LN10, "Contaste las décadas con el logaritmo natural: las décadas entre dos frecuencias son log₁₀(f2 / f1).");
  if (Math.abs(dec - 1) > 0.05) add(B.att - A.att, `Esa es la diferencia entre las dos atenuaciones: falta dividirla por las décadas que hay entre las frecuencias, log₁₀(f2 / f1) = ${comma(dec, 2)}.`);
  return { value: slope, lo: slope, hi: slope, bands: [band], tol, mistakes };
}

interface TauModel {
  tau: number;
  /** Tensión en CH2 al empezar la subida y al terminarla (régimen periódico). */
  v0: number;
  vEnd: number;
  /** Instante en que la subida cruza un nivel. */
  cross(level: number): number;
  lo: number;
  hi: number;
  tolT: number;
  tol: string;
}
/**
 * Carga del capacitor con la cuadrada en régimen periódico (circuito lineal de un solo capacitor):
 * τ = C·R_Thévenin y la subida v(t) = Vh + (v0 − Vh)·e^(−t/τ), con Vh la tensión de Thévenin con el
 * generador arriba. Lo que se mide con cursores es el tiempo hasta el 63,2 % del salto: del que programa
 * el generador o del que se ve en CH2 (si el semiperíodo no alcanza para cargarlo del todo, difieren).
 */
function tauModel(tw: Bench, ex: Exercise, spec: { cap: string; probe: string }): TauModel {
  asSignal(tw, ex, spec.probe);
  const g = ex.setup.gen!;
  const tau = new Transient(tw.build(-1, "OFF", { withDmm: false }), GROUND, 1e-5).capTau(spec.cap);
  const vAt = (u: number) => solve(tw.build(-1, "OFF", { withDmm: false, genValue: u }), GROUND).vab(netOfHole(spec.probe), EARTH);
  const uHi = g.offset + g.vpp / 2;
  const uLo = g.offset - g.vpp / 2;
  const vh = vAt(uHi);
  const vl = vAt(uLo);
  const e = Math.exp(-0.5 / g.freq / tau);
  const v0 = vl + ((vh - vl) * e) / (1 + e);
  const vEnd = vh + (v0 - vh) * e;
  const cross = (L: number) => -tau * Math.log((vh - L) / (vh - v0));
  const ta = cross(uLo + 0.632 * (uHi - uLo));
  const tb = cross(v0 + 0.632 * (vEnd - v0));
  const tdiv = nextUp(TDIVS, tau);
  const dtc = (HDIVS * tdiv) / POINTS;
  const swing = vEnd - v0;
  const vdiv = vdivFor(swing);
  const lsb = vdiv / ADC_PER_DIV;
  const slope = (vh - (v0 + 0.632 * swing)) / tau;
  const tolT = 2 * dtc + (1.5 * lsb) / slope;
  const tol = `cursores con ${fmtDiv(tdiv, "s")} (±2 puntos de ${formatSI(dtc, "s", 2)}) y CH2 a ${fmtDiv(vdiv, "V")} (±1,5 niveles del conversor en la pendiente) → ±${formatSI(tolT, "s", 2)}`;
  return { tau, v0, vEnd, cross, lo: Math.min(tau, ta, tb), hi: Math.max(tau, ta, tb), tolT, tol };
}

export function tauReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "tau" }>): Reference {
  const m = tauModel(tw, ex, spec);
  const band = { lo: m.lo - m.tolT, hi: m.hi + m.tolT };
  const rel = m.tolT / m.tau;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  const sw = m.vEnd - m.v0;
  add(m.cross(m.v0 + 0.5 * sw), "Mediste hasta el 50 % del salto. τ es el tiempo hasta el 63,2 %.");
  add(m.cross(m.v0 + 0.368 * sw), "Usaste el 36,8 %: ese nivel vale para la descarga (cuando baja hasta el 36,8 %). En la subida, τ es el tiempo hasta el 63,2 %.");
  add(m.cross(m.v0 + 0.9 * sw) - m.cross(m.v0 + 0.1 * sw), "Ese es el tiempo de subida del 10 % al 90 % (≈ 2,2 τ).");
  add(5 * m.tau, "Eso es 5τ, lo que tarda en cargarse casi del todo (99,3 %).");
  add(0.5 / ex.setup.gen!.freq, "Ese es el semiperíodo de la cuadrada, no la constante de tiempo.");
  return { value: m.tau, lo: m.lo, hi: m.hi, bands: [band], tol: m.tol, mistakes };
}

export function capReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "capFromTau" }>): Reference {
  const m = tauModel(tw, ex, spec);
  const R = dmmRead(tw, { m: "R", element: spec.r }, ex.setup.vset);
  const rg = tw.gen.rout;
  const relT = m.tolT / m.tau;
  const tR = dmmTol("R", R.cold);
  const relR = tR.tol / R.cold;
  const rel = relT + relR;
  const lo = m.lo / (R.hot + rg);
  const hi = m.hi / (R.cold + rg);
  const band = { lo: lo * (1 - rel), hi: hi * (1 + rel) };
  const tol = `τ con ±${comma(relT * 100, 1)} % (${m.tol}) y R1 con ±${comma(relR * 100, 2)} % (${tR.text}) → ±${comma(rel * 100, 1)} %`;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(m.tau / R.cold, `Te faltó la resistencia de salida del generador: el capacitor se carga a través de R1 y de sus ${rg} Ω en serie.`);
  add(m.tau * R.cold, "Multiplicaste: C = τ / R.");
  return { value: m.tau / (R.cold + rg), lo, hi, bands: [band], tol, mistakes };
}

type OutputStats = { max: number; min: number; ripple: number; rippleAc: number; mean: number; rmsAc: number };
/** La última simulación (el ripple y la media salen de la misma; la clave son los componentes reales). */
let simCache: { key: string; val: OutputStats } | null = null;

/**
 * Simula el gemelo con el generador encendido y devuelve la tensión de CH2 en régimen (y filtrada como
 * en AC). El capacitor se carga en los picos a través de los 50 Ω del generador: en pocos ciclos llega
 * al régimen, aunque la descarga por la carga sea lenta.
 */
function simulateOutput(tw: Bench, ex: Exercise, probe: string): OutputStats {
  const key = [ex.circuit, ex.seed, probe, [...tw.parts.values()].map((p) => p.r25).join(), [...tw.caps.values()].map((c) => c.farads).join(), [...tw.diodes.values()].map((d) => d.type + d.vfOffset).join()].join("|");
  if (simCache?.key === key) return simCache.val;
  const val = runOutput(tw, ex, probe);
  simCache = { key, val };
  return val;
}

function runOutput(tw: Bench, ex: Exercise, probe: string): OutputStats {
  asSignal(tw, ex, probe);
  const f = ex.setup.gen!.freq;
  tw.scope.setTdiv(nextUp(TDIVS, 2.5 / (f * HDIVS)));
  tw.scope.running = false; // el gemelo no necesita redibujar la pantalla
  for (let t = 0; t < 0.6 - 1e-9; t += 0.02) tw.step(0.02);
  const t0 = tw.time;
  const ts: number[] = [];
  const vs: number[] = [];
  tw.sampler = (t, _a, v) => {
    ts.push(t);
    vs.push(v);
  };
  const periods = 16;
  for (let t = 0; t < periods / f - 1e-9; t += 0.02) tw.step(0.02);
  tw.sampler = null;
  // acoplamiento AC del osciloscopio: pasaaltos de 1.er orden de ≈ 7 Hz (τ = 22,7 ms)
  const hp = new Float64Array(vs.length);
  for (let i = 1; i < vs.length; i++) {
    const a = 0.0227 / (0.0227 + (ts[i] - ts[i - 1]));
    hp[i] = a * (hp[i - 1] + vs[i] - vs[i - 1]);
  }
  // estadística de los últimos 8 períodos (el pasaaltos ya se asentó)
  const from = t0 + (periods - 8) / f;
  let max = -Infinity;
  let min = Infinity;
  let hmax = -Infinity;
  let hmin = Infinity;
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  for (let i = 0; i < vs.length; i++) {
    if (ts[i] < from) continue;
    max = Math.max(max, vs[i]);
    min = Math.min(min, vs[i]);
    hmax = Math.max(hmax, hp[i]);
    hmin = Math.min(hmin, hp[i]);
    sum += vs[i];
    sum2 += vs[i] * vs[i];
    n++;
  }
  const mean = sum / n;
  return { max, min, ripple: max - min, rippleAc: hmax - hmin, mean, rmsAc: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

export function rippleReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "ripple" }>): Reference {
  const s = simulateOutput(tw, ex, spec.probe);
  const lo = Math.min(s.ripple, s.rippleAc);
  const hi = Math.max(s.ripple, s.rippleAc);
  const vdiv = vdivFor(hi);
  const tolV = 3 * (vdiv / ADC_PER_DIV);
  const band = { lo: lo - tolV, hi: hi + tolV };
  let tol = `CH2 en AC a ${fmtDiv(vdiv, "V")}: ±3 niveles del conversor (los dos extremos y el ruido) → ±${formatSI(tolV, "V", 2)}`;
  if (hi - lo > tolV / 2) tol += `. En acoplamiento AC el capacitor de entrada (≈ 7 Hz) inclina la forma de onda: el ripple se ve de ${formatSI(s.rippleAc, "V", 3)} en vez de ${formatSI(s.ripple, "V", 3)}`;
  const rel = tolV / s.ripple;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(s.rmsAc, "Ese es el valor eficaz del ripple (lo que marca el multímetro en V~). La consigna pide el pico a pico.");
  add(s.max, "Ese es el pico de la salida. El ripple es la diferencia entre el pico y el valle.");
  add(s.mean, "Ese es el promedio de la salida. El ripple es cuánto sube y baja alrededor de él.");
  add(ex.setup.gen!.vpp, "Esa es la amplitud de la entrada (CH1). El ripple se mide en la salida.");
  return { value: s.ripple, lo, hi, bands: [band], tol, mistakes };
}

export function avgReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "avg" }>): Reference {
  const s = simulateOutput(tw, ex, spec.red);
  const t = dmmTol("V", s.mean);
  const band = { lo: s.mean - t.tol, hi: s.mean + t.tol };
  const rel = t.tol / s.mean;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(s.max, "Ese es el pico de la salida (lo que se ve en el osciloscopio). En V⎓ el multímetro muestra el promedio.");
  add(s.rmsAc, "Ese es el valor eficaz del ripple (V~). La tensión media se mide en V⎓.");
  add(s.ripple, "Ese es el ripple pico a pico. La consigna pide el promedio, en V⎓.");
  return { value: s.mean, lo: s.mean, hi: s.mean, bands: [band], tol: `${t.text} → ±${formatSI(t.tol, "V", 2)}`, mistakes };
}
