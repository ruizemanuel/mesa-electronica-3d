import { describe, expect, it } from "vitest";
import { acSolve, argDeg, cdiv, mag } from "./ac";
import { Netlist, VT_25, solve } from "./mna";

describe("Análisis AC (pequeña señal)", () => {
  it("RC pasabajos: |H| = 1/√(1+(f/fc)²) y fase −atan(f/fc)", () => {
    const R = 1000;
    const C = 100e-9;
    const fc = 1 / (2 * Math.PI * R * C);
    const net = new Netlist().v("Vin", "in", "0", 0).r("R", "in", "out", R).c("C", "out", "0", C);
    for (const f of [10, fc / 3, fc, 2 * fc, 10 * fc]) {
      const s = acSolve(net, "0", f, "Vin");
      const h = s.v("out");
      expect(mag(h)).toBeCloseTo(1 / Math.sqrt(1 + (f / fc) ** 2), 7); // El gmin de 1 pS deja ≈ 1e-9 relativo.
      expect(argDeg(h)).toBeCloseTo((-Math.atan(f / fc) * 180) / Math.PI, 7);
      expect(mag(s.v("in"))).toBeCloseTo(1, 12);
    }
  });

  it("con resistencia de fuente: la relación salida/entrada del filtro no la incluye", () => {
    // Los 50 Ω del generador bajan la entrada, pero salida / entrada es el mismo RC.
    const R = 330;
    const C = 220e-9;
    const fc = 1 / (2 * Math.PI * R * C);
    const net = new Netlist().v("G", "g", "0", 0).r("Rg", "g", "in", 50).r("R", "in", "out", R).c("C", "out", "0", C);
    const s = acSolve(net, "0", fc, "G");
    const h = cdiv(s.v("out"), s.v("in"));
    expect(mag(h)).toBeCloseTo(Math.SQRT1_2, 9);
    expect(argDeg(h)).toBeCloseTo(-45, 7);
    // Respecto de la tensión a circuito abierto del generador, los 50 Ω sí cuentan.
    const fcG = 1 / (2 * Math.PI * (R + 50) * C);
    const sG = acSolve(net, "0", fcG, "G");
    expect(mag(sG.v("out"))).toBeGreaterThan(0.69);
    expect(mag(sG.v("out"))).toBeLessThan(Math.SQRT1_2 + 0.01);
  });

  it("un cable ideal une los nodos, y suelto no hace singular la matriz", () => {
    const net = new Netlist().v("V", "a", "0", 0).c("C1", "a", "m", 10e-9).c("C2", "n", "0", 40e-9).wire("m", "n").wire("x", "y");
    const s = acSolve(net, "0", 5e3, "V");
    expect(mag(s.v("m"))).toBeCloseTo(0.2, 6);
    expect(s.v("n")).toEqual(s.v("m"));
    expect(mag(s.vab("x", "y"))).toBe(0);
  });

  it("divisor capacitivo: C1/(C1+C2) a cualquier frecuencia", () => {
    const net = new Netlist().v("V", "a", "0", 0).c("C1", "a", "m", 10e-9).c("C2", "m", "0", 40e-9);
    for (const f of [50, 5e3, 1e6]) expect(mag(acSolve(net, "0", f, "V").v("m"))).toBeCloseTo(0.2, 6);
  });

  it("las otras fuentes de tensión son un corto y las de corriente, abiertas", () => {
    const net = new Netlist().v("Vin", "in", "0", 0).r("R1", "in", "m", 1000).r("R2", "m", "x", 1000).v("Vdc", "x", "0", 12).i("I", "0", "m", 1);
    expect(mag(acSolve(net, "0", 1000, "Vin").v("m"))).toBeCloseTo(0.5, 9);
  });

  it("diodo: su resistencia dinámica nVt/I en el punto de trabajo de continua", () => {
    const p = { is: 1e-14, n: 1, rs: 0 };
    const dc = new Netlist().v("V", "a", "0", 5).r("R", "a", "d", 1000).d("D", "d", "0", p);
    const op = solve(dc, "0");
    const id = op.iD("D");
    const rd = VT_25 / id;
    const s = acSolve(dc, "0", 1000, "V", { junctions: op.junctionVoltages() });
    expect(mag(s.v("d"))).toBeCloseTo(rd / (1000 + rd), 4);
  });
});
