import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import { BJT_MODELS, bjtRegion } from "./bjt";
import { CIRCUITS, flatFaceFront, netOfHole, partsOf, type CircuitDef } from "./circuits";
import { VT_25, type Solution } from "./mna";
import { POT_TOLERANCE, POT_VALUES, potAW } from "./pot";

const def = (id: string): CircuitDef => {
  const d = CIRCUITS.find((c) => c.id === id);
  if (!d) throw new Error(`No existe el circuito ${id}`);
  return d;
};
function load(id: string, seed = 7): Bench {
  const b = new Bench();
  b.reseedParts(seed);
  b.loadCircuit(def(id));
  b.scope.running = false;
  return b;
}
/** Punto de operación con la fuente encendida y sin instrumentos. */
function op(b: Bench): Solution {
  b.psu.output = true;
  return b.solveAt(-1, { withDmm: false }).sol;
}
const vab = (s: Solution, a: string, z: string) => s.vab(netOfHole(a), netOfHole(z));

/** Avanza el banco en cuadros de 20 ms y junta CH1 y CH2 de los últimos `keep` segundos. */
function capture(b: Bench, settle: number, keep: number): { ch1: number[]; ch2: number[] } {
  for (let t = 0; t < settle - 1e-9; t += 0.02) b.step(0.02);
  const ch1: number[] = [];
  const ch2: number[] = [];
  b.sampler = (_t, a, z) => {
    ch1.push(a);
    ch2.push(z);
  };
  for (let t = 0; t < keep - 1e-9; t += 0.02) b.step(0.02);
  b.sampler = null;
  return { ch1, ch2 };
}
const span = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

describe("Circuitos guía nuevos", () => {
  it("van al final de la lista (los 11 de antes no cambian de lugar) y en su grupo", () => {
    expect(CIRCUITS.slice(0, 11).map((c) => c.id)).toEqual(["ohm", "serie", "paralelo", "mixto", "carga", "led", "diodo", "curva", "rectificador", "rc", "pasabajos"]);
    expect(CIRCUITS.slice(11).map((c) => [c.id, c.group])).toEqual([
      ["llave", "Transistores"],
      ["emisor", "Transistores"],
      ["salida", "Transistores"],
      ["zener", "Diodos y LED"],
      ["pote", "Resistores"],
    ]);
  });

  it("llave: con J3 el BC547B satura (Vce ≈ 0,1 V, Ic ≈ 9 mA y Ic/Ib ≈ 20); sin J3 se corta", () => {
    const b = load("llave");
    const s = op(b);
    const vce = vab(s, "13f", "15f");
    expect(vce).toBeGreaterThan(0.02);
    expect(vce).toBeLessThan(0.2);
    const ic = s.icQ("Q1");
    const ib = s.ibQ("Q1");
    expect(ic).toBeGreaterThan(8.5e-3);
    expect(ic).toBeLessThan(10e-3);
    // Ib a mano: lo que cae en RB sobre su valor real
    expect(ib).toBeCloseTo(vab(s, "18a", "14f") / b.parts.get("RB")!.ohms, 7);
    expect(ib).toBeGreaterThan(0.39e-3);
    expect(ib).toBeLessThan(0.46e-3);
    expect(ic / ib).toBeGreaterThan(15);
    expect(ic / ib).toBeLessThan(28);
    expect(b.diodes.get("LED1")!.type).toBe("led-rojo");

    b.jumperPresent.set("J3", false);
    const off = op(b);
    expect(off.icQ("Q1")).toBeLessThan(1e-6);
    expect(vab(off, "13f", "15f")).toBeGreaterThan(3);

    // con RB de 470 kΩ sale de saturación: región activa, Ic ≈ β·Ib
    b.jumperPresent.set("J3", true);
    b.setResistor("RB", { nominal: 470e3, tolerance: 0.05, power: 0.25 });
    const act = op(b);
    expect(vab(act, "13f", "15f")).toBeGreaterThan(1);
    expect(act.icQ("Q1") / act.ibQ("Q1")).toBeGreaterThan(150);
  });

  it("emisor: polarización por divisor (Vc ≈ 5,2 V, Ve ≈ 1,45 V) y ganancia ≈ RC / (RE + re), inversora", () => {
    const b = load("emisor");
    const s = op(b);
    const vc = vab(s, "14j", "RB-:12");
    const ve = vab(s, "16i", "RB-:12");
    expect(vc).toBeGreaterThan(4.6);
    expect(vc).toBeLessThan(6.2);
    expect(ve).toBeGreaterThan(1.2);
    expect(ve).toBeLessThan(1.6);
    const ie = ve / b.parts.get("RE")!.ohms;
    const re = VT_25 / ie;
    const rc = b.parts.get("RC")!.ohms;
    const hand = rc / (b.parts.get("RE")!.ohms + re);
    expect(hand).toBeGreaterThan(4);
    expect(hand).toBeLessThan(5);

    // con el generador (senoidal de 1 kHz) y el osciloscopio de la guía: CH1 en la entrada, CH2 en el colector
    expect(b.gen.freq).toBe(1000);
    expect(b.gen.vpp).toBeCloseTo(0.5, 9);
    b.gen.setOutput(true);
    const { ch1, ch2 } = capture(b, 0.1, 0.04);
    const g = span(ch2) / span(ch1);
    expect(Math.abs(g / hand - 1)).toBeLessThan(0.04);
    // inversora: cuando la entrada está en su máximo, la salida está cerca de su mínimo
    const iMax = ch1.indexOf(Math.max(...ch1));
    expect(ch2[iMax]).toBeLessThan(Math.min(...ch2) + 0.2 * span(ch2));
  });

  it("emisor: con 2 Vpp de entrada la salida se recorta abajo (saturación) antes que arriba (corte)", () => {
    const b = load("emisor");
    const vc = vab(op(b), "14j", "RB-:12");
    b.gen.setVpp(2);
    b.gen.setOutput(true);
    const { ch2 } = capture(b, 0.1, 0.04);
    const up = Math.max(...ch2) - vc;
    const down = vc - Math.min(...ch2);
    expect(Math.max(...ch2)).toBeLessThan(12);
    expect(down).toBeLessThan(0.8 * up); // el semiciclo de abajo queda achatado
  });

  it("salida: P1 fija Ib y P2 mueve Vce; en la región activa Ic casi no cambia y con mucha R de colector satura", () => {
    const b = load("salida");
    expect(b.pots.get("P1")!.nominal).toBe(1e6);
    expect(b.pots.get("P2")!.nominal).toBe(5e3);
    b.setPot("P2", 0);
    const a = op(b);
    const ib = a.ibQ("Q1");
    // Ib a mano: 10 V − Vbe sobre RB + la parte de P1 en uso
    const rb = b.parts.get("RB")!.ohms + potAW(b.pots.get("P1")!.r25, b.pots.get("P1")!.pos);
    expect(ib).toBeCloseTo((10 - vab(a, "15f", "16j")) / rb, 8);
    expect(ib).toBeGreaterThan(15e-6);
    expect(ib).toBeLessThan(25e-6);
    const vceA = vab(a, "14j", "16j");
    expect(vceA).toBeGreaterThan(8);
    // bajando Vce a ≈ 3 V (más R de colector), Ic baja apenas (efecto Early)
    let pos = 0;
    while (vab(op(b), "14j", "16j") > 3 && pos < 1) b.setPot("P2", (pos += 0.005));
    const m = op(b);
    expect(vab(m, "14j", "16j")).toBeGreaterThan(2);
    expect(m.ibQ("Q1") / ib).toBeGreaterThan(0.99);
    const drop = 1 - m.icQ("Q1") / a.icQ("Q1");
    expect(drop).toBeGreaterThan(0.02);
    expect(drop).toBeLessThan(0.15);
    // todo P2: saturado
    b.setPot("P2", 1);
    expect(vab(op(b), "14j", "16j")).toBeLessThan(0.3);
  });

  it("zener: ≈ 5,1 V con 9 V; de 7 a 12 V la salida cambia unas décimas; con la carga de 2,2 kΩ, apenas", () => {
    const b = load("zener");
    expect(b.diodes.get("DZ1")!.type).toBe("BZX79-C5V1");
    const at = (v: number) => {
      b.psu.vset = v;
      return vab(op(b), "12j", "RB-:16");
    };
    const v9 = at(9);
    expect(v9).toBeGreaterThan(4.8);
    expect(v9).toBeLessThan(5.6);
    const line = at(12) - at(7);
    expect(line).toBeGreaterThan(0.15);
    expect(line).toBeLessThan(0.6);
    b.psu.vset = 9;
    const iz = op(b).iD("DZ1:bv");
    expect(iz).toBeGreaterThan(6e-3);
    b.jumperPresent.set("JL", true);
    const loaded = at(9);
    expect(v9 - loaded).toBeGreaterThan(0.01);
    expect(v9 - loaded).toBeLessThan(0.2);
  });

  it("pote: el cursor reparte la tensión (2,5 V al medio) y una carga de 10 kΩ la baja (≈ 2 V)", () => {
    const b = load("pote");
    const p = b.pots.get("P1")!;
    expect(p.nominal).toBe(10e3);
    expect(p.pos).toBe(0.5);
    const out = () => vab(op(b), "15j", "RB-:16");
    expect(out()).toBeCloseTo((5 * p.rWB) / p.r25, 3);
    b.setPot("P1", 0.2);
    expect(out()).toBeCloseTo((5 * p.rWB) / p.r25, 3);
    b.setPot("P1", 0.5);
    b.jumperPresent.set("JL", true);
    const rl = b.parts.get("RL")!.ohms;
    const low = (p.rWB * rl) / (p.rWB + rl);
    expect(out()).toBeCloseTo((5 * low) / (p.rAW + low), 2);
    expect(out()).toBeGreaterThan(1.8);
    expect(out()).toBeLessThan(2.25);
  });

  it("teoría y solución real: el transistor (Vbe, Vce, Ic, Ib, P) y las dos mitades del potenciómetro", () => {
    // llave con valores nominales: KVL en la malla del colector con lo que dan las propias filas
    const b = load("llave");
    b.psu.output = true;
    const th = b.theory();
    const q = th.bjts.find((x) => x.id === "Q1")!;
    const led = th.diodes.find((x) => x.id === "LED1")!;
    expect(q.vce).toBeLessThan(0.15);
    expect(q.ic).toBeCloseTo((5 - led.v - q.vce) / 330, 5);
    expect(q.ib).toBeCloseTo((5 - q.vbe) / 10e3, 6);
    expect(q.p).toBeCloseTo(q.vce * q.ic + q.vbe * q.ib, 4);
    // la solución real coincide con la del banco en el mismo estado
    const sol = op(b);
    const t = b.truth().bjts.find((x) => x.id === "Q1")!;
    expect(t.ic).toBeCloseTo(sol.icQ("Q1"), 9);
    expect(t.vbe).toBeCloseTo(vab(sol, "14f", "15f"), 9);
    // pote al medio y sin carga: 2,5 V en cada mitad con los nominales, y la misma corriente
    const pb = load("pote");
    pb.psu.output = true;
    const pt = pb.theory().pots.find((x) => x.id === "P1")!;
    expect(pt.vaw).toBeCloseTo(2.5, 6);
    expect(pt.vwb).toBeCloseTo(2.5, 6);
    expect(pt.iaw).toBeCloseTo(2.5 / 5000, 9);
    expect(pt.iwb).toBeCloseTo(pt.iaw, 9);
    // con la carga, por la mitad de abajo circula menos (parte se va por RL)
    pb.jumperPresent.set("JL", true);
    const pl = pb.truth().pots.find((x) => x.id === "P1")!;
    const rl = pb.truth().parts.find((x) => x.id === "RL")!;
    expect(pl.iaw).toBeCloseTo(pl.iwb + rl.i, 9);
  });

  it("cambiar el valor del pote pone otra muestra de ese valor y deja el cursor donde estaba", () => {
    expect(POT_VALUES).toEqual([1e3, 2e3, 5e3, 10e3, 20e3, 50e3, 100e3, 250e3, 500e3, 1e6]);
    const b = load("pote");
    b.setPot("P1", 0.3);
    b.setPotNominal("P1", 100e3);
    const p = b.pots.get("P1")!;
    expect(p.nominal).toBe(100e3);
    expect(p.pos).toBe(0.3);
    expect(Math.abs(p.r25 / 100e3 - 1)).toBeLessThanOrEqual(POT_TOLERANCE);
    const out = vab(op(b), "15j", "RB-:16");
    expect(out).toBeCloseTo((5 * p.rWB) / p.r25, 3);
  });
});

describe("Dar vuelta el TO-92", () => {
  const q1 = (b: Bench) => partsOf(b.circuit, "bjt").find((x) => x.id === "Q1")!;
  /** Corriente del LED1 de «llave» en la solución real, con la fuente encendida. */
  const ledCurrent = (b: Bench) => {
    b.psu.output = true;
    return b.truth().diodes.find((d) => d.id === "LED1")!.i;
  };

  it("dado vuelta, el BC547B de «llave» da lo mismo que el netlist con C y E intercambiados a mano", () => {
    const b = load("llave");
    b.flipBjt("Q1");
    // referencia: el mismo circuito, con Q1 armado a mano con el colector en la tira 15 y el emisor en la 13
    const base = def("llave");
    const swapped: CircuitDef = { ...base, parts: base.parts.map((p) => (p.kind === "bjt" && p.id === "Q1" ? { ...p, legs: { c: "15f", b: "14f", e: "13f" } } : p)) };
    const b2 = new Bench();
    b2.reseedParts(7);
    b2.loadCircuit(swapped);
    b2.scope.running = false;
    const s = op(b);
    const s2 = op(b2);
    for (let col = 12; col <= 18; col++) {
      for (const row of ["a", "f"]) {
        const hole = `${col}${row}`;
        expect(vab(s, hole, "RB-:2")).toBeCloseTo(vab(s2, hole, "RB-:2"), 6);
      }
    }
    expect(ledCurrent(b)).toBeCloseTo(ledCurrent(b2), 9);
  });

  it("dado vuelta en «llave», el LED conduce ≈ βR·Ib (activa inversa)", () => {
    const up = load("llave");
    const iUp = ledCurrent(up);
    expect(iUp).toBeGreaterThan(8.5e-3); // al derecho: ≈ 9,5 mA

    const b = load("llave");
    b.flipBjt("Q1");
    const sol = op(b);
    const iLed = Math.abs(ledCurrent(b));
    const expected = BJT_MODELS.BC547B.spice.br! * Math.abs(sol.ibQ("Q1"));
    expect(Math.abs(iLed / expected - 1)).toBeLessThan(0.25);
    expect(iLed).toBeLessThan(0.4 * iUp);
  });

  it("dado vuelta, la tabla lo marca en activa inversa (no saturado); al derecho, no", () => {
    const up = load("llave");
    up.psu.output = true;
    const r = up.truth().bjts.find((q) => q.id === "Q1")!;
    expect(r.vce).toBeGreaterThan(0);
    expect(bjtRegion(r)).not.toBe("activo inverso");

    const b = load("llave");
    b.flipBjt("Q1");
    b.psu.output = true;
    for (const reading of [b.truth(), b.theory()]) {
      const q = reading.bjts.find((x) => x.id === "Q1")!;
      // el colector del modelo quedó del lado de masa: Vce < 0 y la corriente sale por el colector
      expect(q.vce).toBeLessThan(0);
      expect(q.ic).toBeLessThan(0);
      expect(bjtRegion(q)).toBe("activo inverso");
    }
  });

  it("cambiar BC547B por 2N2222A conserva la orientación física: C y E cambian de tira", () => {
    const b = load("llave");
    expect(b.bjtHoles(q1(b))).toEqual({ c: "13f", b: "14f", e: "15f" });
    b.setBjt("Q1", "2N2222A");
    const holes = b.bjtHoles(q1(b));
    expect(holes).toEqual({ c: "15f", b: "14f", e: "13f" });
    // la cara plana no se movió: la pata E del pinout E-B-C queda en la columna menor
    expect(flatFaceFront(BJT_MODELS["2N2222A"].pinout, holes)).toBe(true);
    // el colector quedó en la tira de RB-: el LED brilla mucho menos, en activa inversa (βR del 2N2222A)
    const sol = op(b);
    const iLed = Math.abs(ledCurrent(b));
    const expected = BJT_MODELS["2N2222A"].spice.br! * Math.abs(sol.ibQ("Q1"));
    expect(Math.abs(iLed / expected - 1)).toBeLessThan(0.25);
    expect(iLed).toBeLessThan(0.4 * ledCurrent(load("llave")));
    // y al volver a BC547B, la orientación sigue conservada
    b.setBjt("Q1", "BC547B");
    expect(b.bjtHoles(q1(b))).toEqual({ c: "13f", b: "14f", e: "15f" });
    expect(flatFaceFront(BJT_MODELS.BC547B.pinout, b.bjtHoles(q1(b)))).toBe(true);
  });

  it("dar vuelta dos veces vuelve al original, y reemplazar no cambia la orientación", () => {
    const b = load("llave");
    const q = b.bjts.get("Q1")!;
    expect(q.reversed).toBe(false);
    b.flipBjt("Q1");
    expect(q.reversed).toBe(true);
    b.flipBjt("Q1");
    expect(q.reversed).toBe(false);
    b.flipBjt("Q1");
    b.setBjt("Q1");
    expect(q.reversed).toBe(true);
  });

  it("flatFaceFront: la cara plana mira al alumno cuando la pata del pinout[0] está en la columna menor", () => {
    expect(flatFaceFront(["c", "b", "e"], { c: "13f", b: "14f", e: "15f" })).toBe(true);
    expect(flatFaceFront(["c", "b", "e"], { c: "15f", b: "14f", e: "13f" })).toBe(false);
    expect(flatFaceFront(["e", "b", "c"], { c: "13f", b: "14f", e: "15f" })).toBe(false);
    expect(flatFaceFront(["e", "b", "c"], { c: "15f", b: "14f", e: "13f" })).toBe(true);
  });
});
