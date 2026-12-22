import { describe, expect, it } from "vitest";
import { Bench, EARTH } from "./bench";
import { CIRCUITS, netOfHole, partsOf } from "./circuits";
import { RANGES, accuracyOf } from "./dmm";
import {
  EXERCISE_CIRCUITS,
  ExerciseSession,
  TASK_POINTS,
  applyExercise,
  exerciseKey,
  generateExercise,
  judge,
  parseAnswer,
  parseExerciseKey,
  referenceFor,
  summaryText,
  type DmmMeas,
  type Exercise,
  type Reference,
  type Task,
} from "./exercise";
import { ADC_PER_DIV, VDIVS, nextUp } from "./scope";

/** Avanza el banco en cuadros de 20 ms, como el bucle de la app. */
function run(b: Bench, seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += 0.02) b.step(0.02);
}
const hole = (h: string) => ({ kind: "hole" as const, hole: h });
const target = (h: string) => (h.startsWith("psu") ? { kind: "post" as const, post: h as "psu+" } : hole(h));

function setup(circuit: string, seed: number): { ex: Exercise; b: Bench } {
  const ex = generateExercise(circuit, seed);
  const b = new Bench();
  applyExercise(b, ex);
  return { ex, b };
}

/** Lo que haría un alumno con el multímetro de la app: apoya las puntas, espera y lee el display. */
function measure(b: Bench, meas: DmmMeas, vset: number, seconds = 2): number {
  const def = b.circuit;
  for (const j of def.jumpers) b.jumperPresent.set(j.id, j.present ?? true);
  b.psu.vset = vset;
  if (meas.m === "V") {
    b.psu.output = true;
    b.dmm.setDial("VDC");
    b.dmm.red = "VOhm";
    b.probes.red = target(meas.red);
    b.probes.black = target(meas.black);
  } else if (meas.m === "I") {
    const j = def.jumpers.find((x) => x.id === meas.via)!;
    b.psu.output = true;
    b.jumperPresent.set(j.id, false);
    b.dmm.setDial("mA");
    b.dmm.red = "mA";
    b.probes.red = target(j.a);
    b.probes.black = target(j.b);
  } else {
    // fuente apagada y el resistor aislado (sin puentes)
    const r = partsOf(def, "resistor").find((x) => x.id === meas.element)!.legs;
    b.psu.output = false;
    for (const j of def.jumpers) b.jumperPresent.set(j.id, false);
    b.dmm.setDial("OHM");
    b.dmm.red = "VOhm";
    b.probes.red = hole(r.a);
    b.probes.black = hole(r.b);
  }
  b.scope.running = false; // en continua el osciloscopio no participa (y redibujarlo es lo más caro del cuadro)
  b.refreshDmm();
  run(b, seconds);
  const v = b.dmm.display.value;
  if (v === null) throw new Error(`OL midiendo ${JSON.stringify(meas)}`);
  return Math.abs(v);
}

/**
 * Como el alumno con el osciloscopio: el generador a f, base de tiempo para 2,5 períodos, espera a ver la
 * señal nueva (la estadística del AUTOSET mira los últimos 0,2 s), AUTOSET y lee las mediciones.
 */
function scopeRatio(b: Bench, f: number): { r: number; phase: number | null } {
  const s = b.scope;
  b.gen.setFreq(f);
  s.setTdiv(nextUp([1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3], 2.5 / f / 10));
  run(b, 0.25);
  s.autoset();
  run(b, 0.12);
  const [m1, m2] = s.measures;
  return { r: m2!.vpp / m1!.vpp, phase: s.phase };
}

const DC_CIRCUITS = ["ohm", "serie", "paralelo", "mixto", "carga", "led", "diodo", "curva"];

describe("Ejercicios: generación", () => {
  it("la misma semilla arma el mismo ejercicio y las mismas muestras de componentes", () => {
    for (const c of EXERCISE_CIRCUITS) {
      const a = setup(c, 4821);
      const b = setup(c, 4821);
      expect(b.ex).toEqual(a.ex);
      for (const [id, p] of a.b.parts) expect(b.b.parts.get(id)!.r25).toBe(p.r25);
      for (const [id, p] of a.b.caps) expect(b.b.caps.get(id)!.farads).toBe(p.farads);
      for (const [id, p] of a.b.diodes) expect(b.b.diodes.get(id)!.vfOffset).toBe(p.vfOffset);
    }
    expect(generateExercise("serie", 1).setup).not.toEqual(generateExercise("serie", 2).setup);
    expect(parseExerciseKey(exerciseKey({ circuit: "rc", seed: 77 }))).toEqual({ circuit: "rc", seed: 77 });
    expect(parseExerciseKey("nada-12")).toBeNull();
  });

  it("todos los circuitos dan ejercicios razonables y con referencias calculables", () => {
    for (const c of EXERCISE_CIRCUITS) {
      for (let seed = 1; seed <= 6; seed++) {
        const { ex, b } = setup(c, seed * 131);
        expect(ex.tasks.length).toBeGreaterThanOrEqual(2);
        for (const t of ex.tasks) {
          const ref = referenceFor(ex, t, b);
          expect(ref.value, `${c}/${seed}: ${t.prompt}`).toBeGreaterThan(0);
          expect(judge(t, ref, ref.value).ok).toBe(true);
          expect(ref.bands[0].lo).toBeLessThan(ref.lo);
          expect(ref.bands[0].hi).toBeGreaterThan(ref.hi);
        }
        if (c === "rc") {
          const tau = b.parts.get("R1")!.r25 * b.caps.get("C1")!.farads;
          expect(0.5 / ex.setup.gen!.freq).toBeGreaterThan(5 * tau); // el semiperíodo deja cargar al capacitor
        }
      }
    }
  });
});

describe("Ejercicios: pasabajos y generador", () => {
  it("el pasabajos nunca pide una frecuencia que el generador no puede dar", () => {
    const g = new Bench().gen;
    for (let seed = 0; seed < 400; seed++) {
      const ex = generateExercise("pasabajos", seed);
      for (const t of ex.tasks) {
        const s = t.spec as { freq?: number; f1?: number; f2?: number };
        for (const f of [s.freq, s.f1, s.f2]) {
          if (f === undefined) continue;
          expect(f, `pasabajos/${seed}: ${t.prompt}`).toBeLessThanOrEqual(g.fMax);
          expect(f, `pasabajos/${seed}: ${t.prompt}`).toBeGreaterThanOrEqual(g.fMin);
        }
      }
    }
  });

  it("agregar la pendiente no cambia las consignas de los links del pasabajos ya compartidos", () => {
    const freqs = (seed: number) => generateExercise("pasabajos", seed).tasks.slice(1, 3).map((t) => (t.spec as { freq: number }).freq);
    expect(freqs(11)).toEqual([4600, 6200]);
    expect(freqs(52)).toEqual([1500, 3500]);
    // los que pedían más de 20 kHz quedan en el máximo del generador
    expect(freqs(20)).toEqual([6800, 20000]);
    expect(freqs(69)).toEqual([5100, 20000]);
    const ex = generateExercise("pasabajos", 11);
    expect([ex.setup.resistors.R1, ex.setup.caps.C1]).toEqual([470, 220e-9]);
    expect(ex.tasks.map((t) => t.spec.kind)).toEqual(["fc", "phase", "atten", "slope"]);
  });
});

describe("Ejercicios: referencias contra soluciones a mano", () => {
  it("serie: V, I y P de R2 con la carga del voltímetro y la caída del amperímetro", () => {
    const { ex, b } = setup("serie", 17);
    const [r1, r2, r3] = ["R1", "R2", "R3"].map((id) => b.parts.get(id)!.r25);
    const v = ex.setup.vset;
    const rin = 10e6;
    const leads = 2 * 0.03; // cables de la fuente (los puentes suman 30 mΩ más: < 1e-5)
    const p2 = (r2 * rin) / (r2 + rin);
    const v2 = (v * p2) / (r1 + r3 + p2 + leads);
    const i = v / (r1 + r2 + r3 + 1.8 + 2 * 0.05 + leads); // shunt de 1,8 Ω y las dos puntas
    const [tv, ti, tp] = ex.tasks;
    const near = (ref: { lo: number; hi: number }, x: number, rel: number) => expect(Math.min(Math.abs(ref.lo - x), Math.abs(ref.hi - x)) / x).toBeLessThan(rel);
    const rv = referenceFor(ex, tv, b);
    near(rv, v2, 2e-4); // en frío
    // la exactitud: ±(0,5 % + 2 díg.) del rango de 6 V o de 60 V
    const r6 = v2 < 6 ? RANGES.VDC[0] : RANGES.VDC[1];
    expect(rv.bands[0].lo).toBeCloseTo(rv.lo - accuracyOf(r6, rv.lo), 9);
    const ri = referenceFor(ex, ti, b);
    near(ri, i, 2e-4);
    const rp = referenceFor(ex, tp, b);
    near(rp, v2 * i, 4e-4);
  });

  it("carga: el voltímetro de 10 MΩ en paralelo con R2 (y el valor sin él es un error típico)", () => {
    const { ex, b } = setup("carga", 5);
    const [r1, r2] = ["R1", "R2"].map((id) => b.parts.get(id)!.r25);
    const v = ex.setup.vset;
    const p2 = (r2 * 10e6) / (r2 + 10e6);
    const loaded = (v * p2) / (r1 + p2);
    const t = ex.tasks[0];
    const ref = referenceFor(ex, t, b);
    expect(Math.abs(ref.lo - loaded) / loaded).toBeLessThan(1e-4);
    const unloaded = (v * r2) / (r1 + r2);
    const verdict = judge(t, ref, unloaded);
    expect(verdict.kind).toBe("mistake");
    expect(verdict.message).toMatch(/sin el multímetro/);
  });

  it("paralelo: R2 medida en el circuito incluye R1 y R3 en paralelo", () => {
    const { ex, b } = setup("paralelo", 9);
    const [r1, r2, r3] = ["R1", "R2", "R3"].map((id) => b.parts.get(id)!.r25);
    const t = ex.tasks.find((x) => x.spec.kind === "dmm" && x.spec.meas.m === "R")!;
    const ref = referenceFor(ex, t, b);
    expect(judge(t, ref, r2).ok).toBe(true);
    expect(judge(t, ref, r2 + 0.1).ok).toBe(true); // sin REL, con las puntas
    const par = 1 / (1 / r1 + 1 / r2 + 1 / r3) + 0.1;
    const v = judge(t, ref, par);
    expect(v.kind).toBe("mistake");
    expect(v.message).toMatch(/en el circuito/);
  });

  it("RC: τ = C·(R1 + 50 Ω del generador + cables) en paralelo con la punta de 10 MΩ", () => {
    const { ex, b } = setup("rc", 3);
    const R = b.parts.get("R1")!.r25;
    const C = b.caps.get("C1")!.farads;
    const rs = R + 50 + 0.05; // generador, su cable y R1
    const rth = (rs * 10e6) / (rs + 10e6);
    const ref = referenceFor(ex, ex.tasks[0], b);
    expect(ref.value / (C * rth)).toBeCloseTo(1, 4);
    // C = τ/(R1 + 50 Ω): olvidarse los 50 Ω es un error típico (si R1 es chica, se nota)
    const rc = referenceFor(ex, ex.tasks[1], b);
    expect(rc.value / C).toBeCloseTo(1, 2);
  });

  it("pasabajos: fc con CH1 como referencia no incluye los 50 Ω; contra el generador, sí", () => {
    const { ex, b } = setup("pasabajos", 11);
    const R = b.parts.get("R1")!.r25;
    const C = b.caps.get("C1")!.farads;
    const ref = referenceFor(ex, ex.tasks[0], b);
    expect(ref.value / (1 / (2 * Math.PI * R * C))).toBeCloseTo(1, 3);
    const fcGen = 1 / (2 * Math.PI * (R + 50) * C);
    const v = judge(ex.tasks[0], ref, fcGen);
    if (!v.ok) expect(v.message).toMatch(/50 Ω/);
    // a 10 · fc: −20 dB por década (atenuación ≈ 20 dB)
    const phase = referenceFor(ex, ex.tasks[1], b);
    const f1 = (ex.tasks[1].spec as { freq: number }).freq;
    expect(phase.value).toBeCloseTo((Math.atan(f1 / ref.value) * 180) / Math.PI, 1);
    const att = referenceFor(ex, ex.tasks[2], b);
    const f2 = (ex.tasks[2].spec as { freq: number }).freq;
    expect(att.value).toBeCloseTo(10 * Math.log10(1 + (f2 / ref.value) ** 2), 2);
  });

  it("pasabajos: la pendiente entre f1 y f2 es la del RC real (no la asíntota) y su tolerancia suma las de las dos atenuaciones", () => {
    for (const seed of [11, 52, 20]) {
      const { ex, b } = setup("pasabajos", seed);
      const t = ex.tasks.find((x) => x.spec.kind === "slope");
      expect(t, `pasabajos/${seed}`).toBeDefined();
      const s = t!.spec as { f1: number; f2: number; input: string; output: string };
      const R = b.parts.get("R1")!.r25;
      const C = b.caps.get("C1")!.farads;
      const fc = 1 / (2 * Math.PI * R * C);
      const att = (f: number) => 10 * Math.log10(1 + (f / fc) ** 2);
      const dec = Math.log10(s.f2 / s.f1);
      const ref = referenceFor(ex, t!, b);
      expect(ref.value, `pasabajos/${seed}`).toBeCloseTo((att(s.f2) - att(s.f1)) / dec, 1);
      const half = (x: Reference) => (x.bands[0].hi - x.bands[0].lo) / 2;
      const attTask = (freq: number): Task => ({ prompt: "", unit: "dB", how: "", spec: { kind: "atten", input: s.input, output: s.output, freq } });
      const expected = (half(referenceFor(ex, attTask(s.f1), b)) + half(referenceFor(ex, attTask(s.f2), b))) / dec;
      expect(half(ref) / expected).toBeCloseTo(1, 3);
      // el −20 dB/década del libro es la asíntota: entre f1 y f2 la curva todavía no llegó
      const v20 = judge(t!, ref, 20);
      if (!v20.ok) expect(v20.message).toMatch(/asíntota/);
      expect(judge(t!, ref, ref.value * Math.log10(2)).message).toMatch(/octava/);
    }
  });
});

describe("Ejercicios: lo que miden los instrumentos de la app se acepta", () => {
  it("multímetro: V, I, P y R en todos los circuitos de continua, recién conectado y en régimen térmico", () => {
    for (const c of DC_CIRCUITS) {
      for (const seed of [2, 23, 71]) {
        const { ex, b } = setup(c, seed);
        ex.tasks.forEach((t) => {
          const vset = t.vset ?? ex.setup.vset;
          const ref = referenceFor(ex, t, b);
          const s = t.spec;
          const read = (m: DmmMeas, secs: number) => measure(b, m, vset, secs);
          for (const secs of [1, 25]) {
            let x: number;
            if (s.kind === "dmm") x = read(s.meas, secs);
            else if (s.kind === "calc") {
              const a = read(s.a, secs);
              const bb = read(s.b, secs);
              x = s.op === "mul" ? a * bb : a / bb;
            } else continue;
            const v = judge(t, ref, x);
            expect(v.ok, `${c}/${seed} «${t.prompt}» a los ${secs} s: ${x} (${v.message})`).toBe(true);
          }
        });
      }
    }
  }, 60000);

  it("óhmetro recién apagada la fuente (el resistor todavía caliente)", () => {
    const { ex, b } = setup("ohm", 8);
    const t = ex.tasks.find((x) => x.spec.kind === "dmm" && x.spec.meas.m === "R")!;
    const ref = referenceFor(ex, t, b);
    measure(b, ex.tasks[1].spec.kind === "dmm" ? ex.tasks[1].spec.meas : { m: "V", red: "14d", black: "14g" }, ex.setup.vset, 40);
    const x = measure(b, { m: "R", element: "R1" }, ex.setup.vset, 0.5);
    expect(judge(t, ref, x).ok).toBe(true);
  });

  it("osciloscopio: τ con los cursores en la carga del capacitor", () => {
    for (const seed of [3, 40, 99]) {
      const { ex, b } = setup("rc", seed);
      const ref = referenceFor(ex, ex.tasks[0], b);
      b.gen.setOutput(true);
      const s = b.scope;
      // como el alumno: base de tiempo para ver la carga entera y CH2 a escala
      s.setTdiv(nextUp([1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2], ref.value));
      s.hpos = 4 * s.tdiv;
      s.ch[1].vdiv = 1;
      s.ch[1].pos = -ex.setup.gen!.vpp / 2;
      run(b, 0.6);
      const r = s.record;
      expect(r.triggered).toBe(true);
      // cursor A en el flanco (el disparo, t = 0) y B donde CH2 pasa el 63,2 % del salto del generador
      s.cursor.mode = "time";
      s.cursor.chan = 1;
      const span = 10 * s.tdiv;
      s.cursor.a = -r.t0 / span;
      const level = 0.632 * ex.setup.gen!.vpp;
      let fb = s.cursor.a;
      for (; fb < 1; fb += 0.001) {
        s.cursor.b = fb;
        const cv = s.cursorValues();
        if (cv.vb !== null && cv.vb >= level) break;
      }
      const dt = s.cursorValues().dt;
      const v = judge(ex.tasks[0], ref, dt);
      expect(v.ok, `rc/${seed}: ΔT = ${dt}, τ = ${ref.value} (${v.message})`).toBe(true);
    }
  });

  it("osciloscopio: fc barriendo la frecuencia, la fase y la atenuación con las mediciones", () => {
    for (const seed of [11, 52]) {
      const { ex, b } = setup("pasabajos", seed);
      const s = b.scope;
      b.gen.setOutput(true);
      const ratioAt = (f: number) => {
        b.gen.setFreq(f);
        s.setTdiv(nextUp([1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3], 2.5 / f / 10));
        run(b, 0.08);
        s.autoset();
        run(b, 0.12);
        const [m1, m2] = s.measures;
        return { r: m2!.vpp / m1!.vpp, phase: s.phase };
      };
      const fcRef = referenceFor(ex, ex.tasks[0], b);
      // barrido como en el laboratorio: pasos del 5 % alrededor de donde cae al 70,7 %
      let f = fcRef.value * 0.7;
      let prev = ratioAt(f);
      let found = NaN;
      for (let k = 0; k < 20 && isNaN(found); k++) {
        const f2 = f * 1.05;
        const cur = ratioAt(f2);
        if (prev.r >= Math.SQRT1_2 && cur.r < Math.SQRT1_2) found = f + ((prev.r - Math.SQRT1_2) / (prev.r - cur.r)) * (f2 - f);
        f = f2;
        prev = cur;
      }
      const vf = judge(ex.tasks[0], fcRef, found);
      expect(vf.ok, `pasabajos/${seed}: fc = ${found} vs ${fcRef.value} (${vf.message})`).toBe(true);
      const tPh = ex.tasks[1];
      const refPh = referenceFor(ex, tPh, b);
      const ph = ratioAt((tPh.spec as { freq: number }).freq).phase!;
      expect(judge(tPh, refPh, ph).ok, `fase ${ph} vs ${refPh.value}`).toBe(true);
      const tAt = ex.tasks[2];
      const refAt = referenceFor(ex, tAt, b);
      const db = -20 * Math.log10(ratioAt((tAt.spec as { freq: number }).freq).r);
      expect(judge(tAt, refAt, db).ok, `atenuación ${db} vs ${refAt.value}`).toBe(true);
    }
  }, 30000);

  it("osciloscopio: la pendiente con las atenuaciones medidas a f1 y f2", () => {
    for (const seed of [11, 52, 20]) {
      const { ex, b } = setup("pasabajos", seed);
      b.gen.setOutput(true);
      const t = ex.tasks.find((x) => x.spec.kind === "slope")!;
      const s = t.spec as { f1: number; f2: number };
      const ref = referenceFor(ex, t, b);
      const db = (f: number) => -20 * Math.log10(scopeRatio(b, f).r);
      const slope = (db(s.f2) - db(s.f1)) / Math.log10(s.f2 / s.f1);
      const v = judge(t, ref, slope);
      expect(v.ok, `pasabajos/${seed}: ${slope} vs ${ref.value} (${v.message})`).toBe(true);
    }
  }, 30000);

  it("rectificador: ripple con CH2 en AC y la media con el multímetro", () => {
    for (const seed of [6, 30]) {
      const { ex, b } = setup("rectificador", seed);
      const [tRip, tAvg] = ex.tasks;
      const ref = referenceFor(ex, tRip, b);
      b.gen.setOutput(true);
      const s = b.scope;
      s.ch[1].coupling = "AC";
      s.ch[1].vdiv = nextUp(VDIVS, ref.value / 5);
      s.ch[1].pos = 0;
      s.trig.src = 0;
      b.dmm.setDial("VDC");
      b.probes.red = hole("12h");
      b.probes.black = hole("RB-:16");
      run(b, 2);
      const vpp = s.measures[1]!.vpp;
      expect(judge(tRip, ref, vpp).ok, `ripple ${vpp} vs ${ref.value} ± ${(ref.bands[0].hi - ref.bands[0].lo) / 2} (lsb ${s.ch[1].vdiv / ADC_PER_DIV})`).toBe(true);
      const refA = referenceFor(ex, tAvg, b);
      const avg = b.dmm.display.value!;
      expect(judge(tAvg, refA, avg).ok, `media ${avg} vs ${refA.value}`).toBe(true);
    }
  }, 30000);
});

describe("Ejercicios: errores típicos", () => {
  it("prefijo, tensión de otro componente, de la fuente y otra tensión de la fuente", () => {
    const { ex, b } = setup("serie", 17);
    const [tv, , tp] = ex.tasks;
    const ref = referenceFor(ex, tv, b);
    expect(judge(tv, ref, ref.value / 1000).kind).toBe("prefix");
    expect(judge(tv, ref, -ref.value).ok).toBe(true); // las puntas al revés: el signo no importa
    b.psu.output = true;
    const truth = b.truth();
    const v1 = truth.parts.find((p) => p.id === "R1")!.v;
    const m1 = judge(tv, ref, v1);
    if (m1.kind === "mistake") expect(m1.message).toMatch(/R1/);
    expect(judge(tv, ref, ex.setup.vset).message).toMatch(/fuente/);
    // potencia con la tensión de la fuente
    const rp = referenceFor(ex, tp, b);
    const i = truth.itotal;
    expect(judge(tp, rp, ex.setup.vset * i).message).toMatch(/tensión de la fuente/);
    // el alumno cambió la fuente: la respuesta corresponde a otra tensión
    b.psu.vset = ex.setup.vset + 3;
    const refOther = referenceFor(ex, tv, b);
    const v2other = ref.value * ((ex.setup.vset + 3) / ex.setup.vset);
    expect(judge(tv, refOther, v2other).message).toMatch(/corresponde a la fuente en/);
  });

  it("τ al 50 %, 5τ; C sin los 50 Ω; fc a −6 dB y ω; valor eficaz del ripple", () => {
    // R1 chica para que los 50 Ω se noten
    let rc: { ex: Exercise; b: Bench } | null = null;
    for (let seed = 1; seed < 400 && !rc; seed++) {
      const x = setup("rc", seed);
      if (x.ex.setup.resistors.R1 <= 470) rc = x;
    }
    const { ex, b } = rc!;
    const ref = referenceFor(ex, ex.tasks[0], b);
    expect(judge(ex.tasks[0], ref, ref.value * Math.LN2).message).toMatch(/50 %/);
    expect(judge(ex.tasks[0], ref, ref.value * 5).message).toMatch(/5τ/);
    const refC = referenceFor(ex, ex.tasks[1], b);
    const R = b.parts.get("R1")!.r25;
    expect(judge(ex.tasks[1], refC, ref.value / R).message).toMatch(/50 Ω/);

    const lp = setup("pasabajos", 11);
    const fc = referenceFor(lp.ex, lp.ex.tasks[0], lp.b);
    expect(judge(lp.ex.tasks[0], fc, fc.value * Math.sqrt(3)).message).toMatch(/−6 dB/);
    expect(judge(lp.ex.tasks[0], fc, 2 * Math.PI * fc.value).message).toMatch(/rad\/s/);

    const rect = setup("rectificador", 6);
    const rip = referenceFor(rect.ex, rect.ex.tasks[0], rect.b);
    // el ripple es casi un diente de sierra: su valor eficaz es ≈ Vpp / (2√3)
    expect(judge(rect.ex.tasks[0], rip, rip.value / (2 * Math.sqrt(3))).message).toMatch(/eficaz/);
  });
});

describe("Ejercicios: respuestas, intentos y resumen", () => {
  it("lee números con coma o punto, prefijos y unidades", () => {
    const val = (t: string, u: Task["unit"], m = 1) => {
      const r = parseAnswer(t, u, m);
      return "value" in r ? r.value : r.error;
    };
    expect(val("4,7", "V")).toBeCloseTo(4.7, 12);
    expect(val("4.7", "A", 1e-3)).toBeCloseTo(4.7e-3, 15);
    expect(val("4,7 mA", "A")).toBeCloseTo(4.7e-3, 15);
    expect(val("1,59k", "Hz")).toBeCloseTo(1590, 9);
    expect(val("1,59 kHz", "Hz")).toBeCloseTo(1590, 9);
    expect(val("−45", "°")).toBe(-45);
    expect(val("2e-3", "s")).toBeCloseTo(2e-3, 15);
    expect(val("1,2 ms", "s")).toBeCloseTo(1.2e-3, 15);
    expect(val("47 nF", "F")).toBeCloseTo(47e-9, 18);
    expect(val("3,3 kohm", "Ω")).toBeCloseTo(3300, 9);
    expect(val("4,7 V", "A")).toMatch(/va en A/);
    expect(val("abc", "V")).toMatch(/número/);
    expect(val("", "V")).toMatch(/Escribí/);
  });

  it("puntaje por intento, solución a la vista y resumen para compartir", () => {
    const { ex, b } = setup("ohm", 3);
    const session = new ExerciseSession(ex);
    const t0 = ex.tasks[0];
    const ref = referenceFor(ex, t0, b);
    session.record(0, "1", 1, judge(t0, ref, ref.value * 3));
    session.record(0, "x", ref.value, judge(t0, ref, ref.value));
    expect(session.states[0].done).toBe(true);
    expect(session.states[0].points).toBe(TASK_POINTS[1]);
    for (let k = 0; k < 3; k++) session.record(1, "0", 0, { ok: false, kind: "far", message: "" });
    expect(session.states[1]).toMatchObject({ done: true, revealed: true, points: 0 });
    session.giveUp(2);
    expect(session.states[2]).toMatchObject({ done: true, revealed: true, points: 0 });
    expect(session.finished).toBe(false);
    expect(session.score).toBe(7);
    expect(session.max).toBe(ex.tasks.length * 10);
    const def = CIRCUITS.find((c) => c.id === "ohm")!;
    const txt = summaryText(session, def.name, "https://mesa-electronica-3d.vercel.app/?ejercicio=ohm-3");
    expect(txt).toMatch(/Puntaje: 7\/40 \(18 %\)/);
    expect(txt).toMatch(/2\.º intento · 7\/10/);
    expect(txt).toMatch(/\?ejercicio=ohm-3/);
    // el resumen no revela los valores de referencia
    expect(txt).not.toMatch(new RegExp(String(ref.value).slice(0, 5).replace(".", "[.,]")));
  });
});

// el nodo de tierra existe en el netlist (lo usan las referencias del osciloscopio)
it("los agujeros de las puntas del osciloscopio de los circuitos con generador son válidos", () => {
  for (const c of CIRCUITS.filter((x) => x.gen)) expect(() => netOfHole(c.scope!.ch2!)).not.toThrow();
  expect(EARTH).toBe("earth");
});

it("la superficie pública de exercise", async () => {
  expect(Object.keys(await import("./exercise")).sort()).toMatchInlineSnapshot(`
    [
      "EXERCISE_CIRCUITS",
      "ExerciseSession",
      "MAX_ATTEMPTS",
      "TASK_POINTS",
      "UNIT_PREFIXES",
      "applyExercise",
      "benchNotes",
      "exerciseKey",
      "formatValue",
      "generateExercise",
      "judge",
      "naturalPrefix",
      "parseAnswer",
      "parseExerciseKey",
      "referenceFor",
      "setupText",
      "summaryText",
    ]
  `);
});
