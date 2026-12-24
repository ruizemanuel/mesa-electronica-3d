import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import { bodePoint, bodeSlope, bodeTheory, logSpace } from "./bode";
import { addJumper, freeFromGuided } from "./freebuild";

describe("Bode", () => {
  it("un punto anotado: dB = 20·log₁₀(Vpp CH2 / Vpp CH1) y la fase tal cual", () => {
    const p = bodePoint(1000, 4, 2, -60);
    expect(p.f).toBe(1000);
    expect(p.db).toBeCloseTo(20 * Math.log10(0.5), 9);
    expect(p.deg).toBe(-60);
    expect(bodePoint(1000, 4, 4, null).deg).toBeNull();
  });

  it("pendiente entre dos puntos en dB por década, en cualquier orden y con cualquier separación", () => {
    const a = { f: 2000, db: -7, deg: null };
    const b = { f: 20000, db: -26, deg: null };
    expect(bodeSlope(a, b)).toBeCloseTo(-19, 9);
    expect(bodeSlope(b, a)).toBeCloseTo(-19, 9);
    // Media década (×√10) con −10 dB.
    expect(bodeSlope({ f: 1000, db: 0, deg: null }, { f: 1000 * Math.sqrt(10), db: -10, deg: null })).toBeCloseTo(-20, 9);
    expect(bodeSlope(a, { f: 2000, db: -9, deg: null })).toBeNull();
  });

  it("logSpace reparte las frecuencias en escala logarítmica, extremos incluidos", () => {
    const f = logSpace(10, 1e4, 4);
    expect(f).toHaveLength(4);
    [10, 100, 1000, 10000].forEach((x, i) => expect(f[i]).toBeCloseTo(x, 6));
  });

  it("la curva teórica del pasabajos (CH2 / CH1) es la de 1/(1 + jωRC) con los valores nominales", () => {
    const b = new Bench();
    b.loadCircuit("pasabajos");
    const fc = 1 / (2 * Math.PI * 1000 * 100e-9);
    const fs = [100, fc, 10 * fc, 20000];
    const pts = bodeTheory(b, fs);
    expect(pts).toHaveLength(fs.length);
    pts.forEach((p, i) => {
      const x = fs[i] / fc;
      expect(p.f).toBe(fs[i]);
      expect(p.db).toBeCloseTo(-10 * Math.log10(1 + x * x), 3);
      expect(p.deg!).toBeCloseTo((-Math.atan(x) * 180) / Math.PI, 2);
    });
    // El banco del alumno no se toca.
    expect(b.gen.output).toBe(false);
  });

  it("un puente suelto en el protoboard no cambia la curva teórica", () => {
    const guided = new Bench();
    guided.loadCircuit("pasabajos");
    const fc = freeFromGuided(guided, 1);
    const curve = (def: typeof fc.def) => {
      const b = new Bench();
      b.loadCircuit(def);
      return bodeTheory(b, [100, 1600, 20000]);
    };
    const base = curve(fc.def);
    expect(base).toHaveLength(3);
    curve(addJumper(fc, "28a", "30a").def).forEach((p, i) => {
      expect(p.db).toBeCloseTo(base[i].db, 9);
      expect(p.deg!).toBeCloseTo(base[i].deg!, 9);
    });
  });

  it("sin generador o sin las dos puntas del osciloscopio no hay curva", () => {
    const b = new Bench();
    b.loadCircuit("ohm");
    expect(bodeTheory(b, [100, 1000])).toEqual([]);
    b.loadCircuit("pasabajos");
    b.probes.ch2 = null;
    expect(bodeTheory(b, [100, 1000])).toEqual([]);
  });
});
