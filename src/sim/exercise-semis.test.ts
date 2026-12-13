import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import { netOfHole, partsOf } from "./circuits";
import { EXERCISE_CIRCUITS, applyExercise, generateExercise, judge, parseAnswer, referenceFor, type DmmMeas, type Exercise, type Task } from "./exercise";
import { VT_25 } from "./mna";
import { nextUp } from "./scope";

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

/** El multímetro de la app: apoya las puntas, espera y lee el display (como en exercise.test.ts). */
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
    const r = partsOf(def, "resistor").find((x) => x.id === meas.element)!.legs;
    b.psu.output = false;
    for (const j of def.jumpers) b.jumperPresent.set(j.id, false);
    b.dmm.setDial("OHM");
    b.dmm.red = "VOhm";
    b.probes.red = hole(r.a);
    b.probes.black = hole(r.b);
  }
  b.scope.running = false;
  b.refreshDmm();
  run(b, seconds);
  const v = b.dmm.display.value;
  if (v === null) throw new Error(`OL midiendo ${JSON.stringify(meas)}`);
  return Math.abs(v);
}

/** Lo que haría el alumno con una consigna de multímetro (V, I, R o una cuenta con dos o tres lecturas). */
function answer(b: Bench, ex: Exercise, t: Task, secs: number): number {
  const vset = t.vset ?? ex.setup.vset;
  const s = t.spec;
  const read = (m: DmmMeas) => measure(b, m, vset, secs);
  if (s.kind === "dmm") return read(s.meas);
  if (s.kind === "calc") {
    const a = read(s.a);
    const z = read(s.b);
    return s.op === "mul" ? a * z : a / z;
  }
  if (s.kind === "beta") {
    const ic = read(s.ic);
    const ib = s.ib ? read(s.ib) : read(s.vb!) / read({ m: "R", element: s.rb! });
    return ic / ib;
  }
  throw new Error(`Consigna sin multímetro: ${s.kind}`);
}

const SEMIS = ["llave", "emisor", "salida", "zener"];

describe("Ejercicios de transistores y zener: generación", () => {
  it("los cuatro circuitos nuevos tienen ejercicio y el divisor con potenciómetro no", () => {
    for (const c of SEMIS) expect(EXERCISE_CIRCUITS).toContain(c);
    expect(EXERCISE_CIRCUITS).not.toContain("pote");
    expect(() => generateExercise("pote", 1)).toThrow();
  });

  it("las plantillas eligen puntos de trabajo válidos: llave saturada, emisor y salida en la región activa", () => {
    for (let seed = 1; seed <= 8; seed++) {
      for (const c of ["llave", "emisor", "salida"]) {
        const { ex, b } = setup(c, seed * 97);
        b.psu.output = true;
        const { sol } = b.solveAt(-1, { withDmm: false });
        const q = partsOf(b.circuit, "bjt")[0].legs;
        const vce = sol.vab(netOfHole(q.c), netOfHole(q.e));
        if (c === "llave") expect(vce, `${c}/${seed}`).toBeLessThan(0.2);
        else expect(vce, `${c}/${seed}`).toBeGreaterThan(1.5);
        if (c === "emisor") {
          // la salida (ganancia ≈ RC/RE por la entrada) entra sin recortarse
          const g = b.parts.get("RC")!.ohms / b.parts.get("RE")!.ohms;
          const swing = (g * ex.setup.gen!.vpp) / 2;
          const vc = sol.vab(netOfHole(q.c), "RB-");
          const ve = sol.vab(netOfHole(q.e), "RB-");
          expect(vc - swing, `${c}/${seed}`).toBeGreaterThan(ve + 1);
          expect(vc + swing, `${c}/${seed}`).toBeLessThan(ex.setup.vset - 0.5);
        }
      }
    }
  });

  it("la misma semilla da las mismas muestras de transistores y potenciómetros", () => {
    for (const c of ["llave", "salida"]) {
      const a = setup(c, 321);
      const z = setup(c, 321);
      for (const [id, q] of a.b.bjts) {
        expect(z.b.bjts.get(id)!.betaScale).toBe(q.betaScale);
        expect(z.b.bjts.get(id)!.vbeOffset).toBe(q.vbeOffset);
      }
      for (const [id, p] of a.b.pots) {
        expect(z.b.pots.get(id)!.r25).toBe(p.r25);
        expect(z.b.pots.get(id)!.pos).toBe(p.pos);
      }
    }
  });

  it("β y la ganancia se contestan como un número sin unidad", () => {
    expect(parseAnswer("4,5", "×")).toEqual({ value: 4.5 });
    expect(parseAnswer("291 veces", "×")).toEqual({ value: 291 });
    expect("error" in parseAnswer("4 k", "×")).toBe(true);
  });
});

describe("Ejercicios de transistores y zener: referencias contra soluciones a mano", () => {
  it("emisor: la ganancia es la de RC / (RE + re) con los valores reales (±4 %)", () => {
    for (const seed of [5, 61]) {
      const { ex, b } = setup("emisor", seed);
      const t = ex.tasks.find((x) => x.spec.kind === "gain")!;
      const ref = referenceFor(ex, t, b);
      b.psu.output = true;
      const { sol } = b.solveAt(-1, { withDmm: false });
      const ie = sol.vab(netOfHole("16i"), "RB-") / b.parts.get("RE")!.ohms;
      const hand = b.parts.get("RC")!.ohms / (b.parts.get("RE")!.ohms + VT_25 / ie);
      expect(Math.abs(ref.value / hand - 1), `${seed}: ${ref.value} vs ${hand}`).toBeLessThan(0.04);
      expect(t.unit).toBe("×");
    }
  });

  it("salida: β = Ic / Ib del transistor en su punto de trabajo, sin instrumentos (dentro de la banda)", () => {
    for (const seed of [4, 44]) {
      const { ex, b } = setup("salida", seed);
      const t = ex.tasks.find((x) => x.spec.kind === "beta")!;
      const ref = referenceFor(ex, t, b);
      b.psu.output = true;
      b.scope.running = false;
      const betaNow = () => {
        const { sol } = b.solveAt(-1, { withDmm: false });
        return sol.icQ("Q1") / sol.ibQ("Q1");
      };
      const cold = betaNow();
      expect(cold).toBeGreaterThan(150);
      // la banda va de recién conectado a régimen térmico (β sube al calentarse); el voltímetro sobre RB
      // y el amperímetro en el colector cambian el punto de trabajo muy poco
      expect(Math.abs(ref.lo / cold - 1), `${seed}: ${ref.lo} vs ${cold} (frío)`).toBeLessThan(0.04);
      for (let k = 0; k < 6000; k++) b.step(0.02); // 2 minutos: 8 constantes de tiempo térmicas
      const hot = betaNow();
      expect(hot).toBeGreaterThan(cold);
      expect(Math.abs(ref.hi / hot - 1), `${seed}: ${ref.hi} vs ${hot} (régimen)`).toBeLessThan(0.04);
    }
  });

  it("zener: Vz con 5 mA es la del diodo con la fuente que da 5 mA por el zener (búsqueda a mano)", () => {
    for (const seed of [3, 30]) {
      const { ex, b } = setup("zener", seed);
      const t = ex.tasks[0];
      expect(t.spec.kind).toBe("atCurrent");
      const ref = referenceFor(ex, t, b);
      // a mano: la fuente que da 5 mA por el zener, sin instrumentos
      b.psu.output = true;
      let lo = 5;
      let hi = 15;
      for (let k = 0; k < 50; k++) {
        const m = (lo + hi) / 2;
        b.psu.vset = m;
        const iz = b.solveAt(-1, { withDmm: false }).sol.iD("DZ1:bv");
        if (iz < 5e-3) lo = m;
        else hi = m;
      }
      b.psu.vset = (lo + hi) / 2;
      const vz = b.solveAt(-1, { withDmm: false }).sol.vab(netOfHole("12i"), netOfHole("16i"));
      expect(ref.bands[0].lo).toBeLessThan(vz);
      expect(ref.bands[0].hi).toBeGreaterThan(vz);
      expect(vz).toBeGreaterThan(4.8);
      expect(vz).toBeLessThan(5.4);
    }
  });
});

describe("Ejercicios de transistores y zener: la ayuda de los 5 mA", () => {
  it("lleva la fuente para el lado correcto: con la tensión del armado pasan más de 5 mA, hay que bajarla", () => {
    for (const seed of [1, 7, 115]) {
      const { ex, b } = setup("zener", seed);
      b.psu.vset = ex.setup.vset;
      b.psu.output = true;
      b.scope.running = false;
      const iz = Math.abs(b.solveAt(-1, { withDmm: false }).sol.iD("DZ1:bv"));
      expect(iz, `zener/${seed}`).toBeGreaterThan(5e-3);
      const t = ex.tasks.find((x) => x.spec.kind === "atCurrent")!;
      expect(t.how).toMatch(/bajá/i);
      expect(t.how).not.toMatch(/subí/i);
    }
  });
});

describe("Ejercicios de transistores y zener: lo que miden los instrumentos de la app se acepta", () => {
  it("multímetro: llave (Vce, Ic, Ib, Ic/Ib), salida (V_RB, RB, Ic, β) y el reposo del emisor, recién conectado y en régimen", () => {
    for (const c of ["llave", "salida", "emisor"]) {
      for (const seed of [2, 23]) {
        const { ex, b } = setup(c, seed);
        for (const t of ex.tasks) {
          if (t.spec.kind === "gain") continue;
          const ref = referenceFor(ex, t, b);
          for (const secs of [1, 25]) {
            const x = answer(b, ex, t, secs);
            const v = judge(t, ref, x);
            expect(v.ok, `${c}/${seed} «${t.prompt}» a los ${secs} s: ${x} (ref ${ref.value}: ${v.message})`).toBe(true);
          }
        }
      }
    }
  }, 120000);

  it("zener: Vz y R1 con la fuente fija, recién conectado y en régimen (la ruptura también calienta el zener)", () => {
    // zener-115: 10 V con R1 = 270 Ω, el zener llega a ≈ 59 °C y su Vz baja ≈ 17 mV
    for (const seed of [115, 2, 23]) {
      const { ex, b } = setup("zener", seed);
      for (const t of ex.tasks) {
        if (t.spec.kind !== "dmm") continue;
        const ref = referenceFor(ex, t, b);
        for (const secs of [1, 40]) {
          const x = answer(b, ex, t, secs);
          const v = judge(t, ref, x);
          expect(v.ok, `zener/${seed} «${t.prompt}» a los ${secs} s: ${x} (ref ${ref.lo}…${ref.hi}: ${v.message})`).toBe(true);
        }
      }
    }
  }, 120000);

  it("osciloscopio: la ganancia del emisor común con el Vpp de CH2 y de CH1 después de AUTOSET", () => {
    for (const seed of [9, 77]) {
      const { ex, b } = setup("emisor", seed);
      const t = ex.tasks.find((x) => x.spec.kind === "gain")!;
      const ref = referenceFor(ex, t, b);
      const f = (t.spec as { freq: number }).freq;
      b.psu.vset = ex.setup.vset;
      b.psu.output = true;
      b.gen.setOutput(true);
      const s = b.scope;
      s.setTdiv(nextUp([1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3], 2.5 / f / 10));
      run(b, 0.25);
      s.autoset();
      run(b, 0.12);
      const [m1, m2] = s.measures;
      const g = m2!.vpp / m1!.vpp;
      expect(judge(t, ref, g).ok, `${seed}: ${g} vs ${ref.value} [${ref.bands[0].lo}, ${ref.bands[0].hi}]`).toBe(true);
      expect(judge(t, ref, -g).ok).toBe(true); // invertida: el signo no importa
    }
  }, 60000);

  it("zener: ajustando la fuente de a 0,01 V hasta que el amperímetro marca 5,00 mA, Vz y la tensión de la fuente se aceptan", () => {
    for (const seed of [6, 50]) {
      const { ex, b } = setup("zener", seed);
      const [tVz, tPsu, tV] = ex.tasks;
      const refVz = referenceFor(ex, tVz, b);
      const refPsu = referenceFor(ex, tPsu, b);
      const refV = referenceFor(ex, tV, b);
      // amperímetro en lugar de J2 (en serie con el zener)
      const j = b.circuit.jumpers.find((x) => x.id === "J2")!;
      b.jumperPresent.set("J2", false);
      b.dmm.setDial("mA");
      b.dmm.red = "mA";
      b.probes.red = target(j.a);
      b.probes.black = target(j.b);
      b.scope.running = false;
      b.psu.output = true;
      const reading = (v: number) => {
        b.psu.vset = v;
        b.refreshDmm();
        run(b, 0.6);
        return b.dmm.display.value!;
      };
      let v = 5;
      while (reading(v) < 5e-3) v = Math.round((v + 0.1) * 100) / 100;
      while (reading(v) > 5.004e-3) v = Math.round((v - 0.01) * 100) / 100;
      if (Math.abs(reading(v + 0.01) - 5e-3) < Math.abs(reading(v) - 5e-3)) v = Math.round((v + 0.01) * 100) / 100;
      reading(v);
      const shown = Number(b.psu.display(b.time).v);
      expect(judge(tPsu, refPsu, shown).ok, `${seed}: fuente ${shown} vs ${refPsu.value}`).toBe(true);
      // vuelve J2 y mide Vz con el voltímetro
      const vz = measure(b, (tVz.spec as { meas: DmmMeas }).meas, v, 1);
      expect(judge(tVz, refVz, vz).ok, `${seed}: Vz ${vz} vs ${refVz.value} [${refVz.bands[0].lo}, ${refVz.bands[0].hi}]`).toBe(true);
      // con la fuente de la consigna siguiente, Vz es otra: no vale para la de 5 mA
      const other = measure(b, (tV.spec as { meas: DmmMeas }).meas, tV.vset!, 1);
      expect(judge(tV, refV, other).ok).toBe(true);
      const wrong = judge(tVz, refVz, other);
      expect(wrong.ok).toBe(false);
      expect(wrong.message).toMatch(/5 mA/);
    }
  }, 60000);
});

describe("Ejercicios de transistores y zener: errores típicos", () => {
  it("llave: Vbe en lugar de Vce; emisor: la ganancia en dB; salida: Ib / Ic al revés", () => {
    const l = setup("llave", 12);
    const tVce = l.ex.tasks[0];
    const rVce = referenceFor(l.ex, tVce, l.b);
    l.b.psu.output = true;
    const vbe = l.b.solveAt(-1, { withDmm: false }).sol.vab(netOfHole("14f"), netOfHole("15f"));
    const v1 = judge(tVce, rVce, vbe);
    expect(v1.kind).toBe("mistake");
    expect(v1.message).toMatch(/base/);

    const e = setup("emisor", 12);
    const tG = e.ex.tasks.find((x) => x.spec.kind === "gain")!;
    const rG = referenceFor(e.ex, tG, e.b);
    const v2 = judge(tG, rG, 20 * Math.log10(rG.value));
    expect(v2.kind).toBe("mistake");
    expect(v2.message).toMatch(/dB/);

    const s = setup("salida", 12);
    const tB = s.ex.tasks.find((x) => x.spec.kind === "beta")!;
    const rB = referenceFor(s.ex, tB, s.b);
    const v3 = judge(tB, rB, 1 / rB.value);
    expect(v3.ok).toBe(false);
    expect(v3.message).toMatch(/Ib/);
  });
});

describe("Curvas de salida: el rearmado del circuito no cambia el ejercicio", () => {
  it("curvas de salida: las mismas referencias con cada semilla (antes y después de rearmar el circuito)", () => {
    const sig = (x: number) => Number(x.toPrecision(6));
    const out = [1, 7, 42, 4821, 12345].map((seed) => {
      const { ex, b } = setup("salida", seed);
      return {
        seed,
        prompts: ex.tasks.map((t) => t.prompt),
        refs: ex.tasks.map((t) => {
          const r = referenceFor(ex, t, b);
          return [sig(r.value), sig(r.lo), sig(r.hi)];
        }),
      };
    });
    expect(out).toMatchInlineSnapshot(`
      [
        {
          "prompts": [
            "Medí la tensión sobre RB.",
            "Medí la resistencia de RB.",
            "Medí la corriente de colector Ic.",
            "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
          ],
          "refs": [
            [
              4.71305,
              4.70801,
              4.71809,
            ],
            [
              324795,
              324793,
              324797,
            ],
            [
              0.00487991,
              0.00475026,
              0.00500956,
            ],
            [
              336.286,
              327.01,
              345.6,
            ],
          ],
          "seed": 1,
        },
        {
          "prompts": [
            "Medí la tensión sobre RB.",
            "Medí la resistencia de RB.",
            "Medí la corriente de colector Ic.",
            "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
          ],
          "refs": [
            [
              7.06883,
              7.06287,
              7.07478,
            ],
            [
              326542,
              326537,
              326547,
            ],
            [
              0.00650089,
              0.00637072,
              0.00663105,
            ],
            [
              300.306,
              294.05,
              306.582,
            ],
          ],
          "seed": 7,
        },
        {
          "prompts": [
            "Medí la tensión sobre RB.",
            "Medí la resistencia de RB.",
            "Medí la corriente de colector Ic.",
            "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
          ],
          "refs": [
            [
              3.74608,
              3.74277,
              3.7494,
            ],
            [
              343733,
              343731,
              343735,
            ],
            [
              0.00470668,
              0.00460417,
              0.0048092,
            ],
            [
              431.87,
              422.098,
              441.675,
            ],
          ],
          "seed": 42,
        },
        {
          "prompts": [
            "Medí la tensión sobre RB.",
            "Medí la resistencia de RB.",
            "Medí la corriente de colector Ic.",
            "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
          ],
          "refs": [
            [
              5.55928,
              5.55461,
              5.56395,
            ],
            [
              269195,
              269192,
              269198,
            ],
            [
              0.00496551,
              0.0048435,
              0.00508751,
            ],
            [
              240.441,
              234.341,
              246.561,
            ],
          ],
          "seed": 4821,
        },
        {
          "prompts": [
            "Medí la tensión sobre RB.",
            "Medí la resistencia de RB.",
            "Medí la corriente de colector Ic.",
            "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
          ],
          "refs": [
            [
              4.29214,
              4.2888,
              4.29549,
            ],
            [
              271946,
              271944,
              271947,
            ],
            [
              0.00391077,
              0.00381943,
              0.00400212,
            ],
            [
              247.78,
              241.808,
              253.77,
            ],
          ],
          "seed": 12345,
        },
      ]
    `);
  }, 60000);
});
