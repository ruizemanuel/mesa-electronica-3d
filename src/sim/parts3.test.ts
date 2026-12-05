import { describe, expect, it } from "vitest";
import { BJT_MODELS, BjtPart, type BjtType } from "./bjt";
import { DIODE_MODELS, DiodePart } from "./diode";
import { Netlist, solve, type BjtParams } from "./mna";
import { Bench } from "./bench";
import { netOfHole, type CircuitDef, type PartDef } from "./circuits";
import { PotPart } from "./pot";
import { AMBIENT_C } from "./resistor";
import { Rng } from "./rng";

/**
 * Transistores, zener y potenciómetro contra sus hojas de datos: la muestra típica (sin dispersión) tiene
 * que caer dentro de los límites garantizados, y las muestras del lote, dentro de la dispersión.
 */

/** Vbe que da la corriente de colector pedida con Vce impuesta (bisección con el solver). */
function atIc(p: BjtParams, ic: number, vce: number): { vbe: number; ib: number } {
  let lo = 0.2;
  let hi = 1.3;
  let ib = 0;
  for (let k = 0; k < 80; k++) {
    const vbe = (lo + hi) / 2;
    const sol = solve(new Netlist().v("VB", "b", "0", vbe).v("VC", "c", "0", vce).q("Q", "c", "b", "0", p), "0");
    ib = sol.ibQ("Q");
    if (sol.icQ("Q") > ic) hi = vbe;
    else lo = vbe;
  }
  return { vbe: (lo + hi) / 2, ib };
}
/** Vce de saturación con Ic e Ib forzadas por fuentes de corriente. */
function vceSat(p: BjtParams, ic: number, ib: number): { vce: number; vbe: number } {
  const sol = solve(new Netlist().i("IB", "0", "b", ib).i("IC", "0", "c", ic).q("Q", "c", "b", "0", p), "0");
  return { vce: sol.v("c"), vbe: sol.v("b") };
}
const typical = (t: BjtType) => {
  const q = new BjtPart("Q", t, new Rng(1));
  q.betaScale = 1;
  q.vbeOffset = 0;
  return q;
};

describe("Transistores contra la hoja de datos", () => {
  it("2N2222A: hFE, Vce(sat) y Vbe(sat) dentro de los límites garantizados", () => {
    const p = typical("2N2222A").params();
    const hfe = (ic: number) => ic / atIc(p, ic, 10).ib;
    expect(hfe(10e-3)).toBeGreaterThanOrEqual(75);
    expect(hfe(150e-3)).toBeGreaterThanOrEqual(100);
    expect(hfe(150e-3)).toBeLessThanOrEqual(300);
    expect(hfe(500e-3)).toBeGreaterThanOrEqual(40);
    const s150 = vceSat(p, 150e-3, 15e-3);
    expect(s150.vce).toBeLessThanOrEqual(0.3);
    expect(s150.vbe).toBeGreaterThanOrEqual(0.6);
    expect(s150.vbe).toBeLessThanOrEqual(1.2);
    expect(vceSat(p, 500e-3, 50e-3).vce).toBeLessThanOrEqual(1.0);
  });

  it("BC547B: hFE del grupo B, Vbe(on) y Vce(sat)", () => {
    const p = typical("BC547B").params();
    const on = atIc(p, 2e-3, 5);
    expect(2e-3 / on.ib).toBeGreaterThanOrEqual(200);
    expect(2e-3 / on.ib).toBeLessThanOrEqual(450);
    expect(on.vbe).toBeGreaterThanOrEqual(0.58);
    expect(on.vbe).toBeLessThanOrEqual(0.7);
    expect(vceSat(p, 10e-3, 0.5e-3).vce).toBeLessThanOrEqual(0.25);
    expect(vceSat(p, 100e-3, 5e-3).vce).toBeLessThanOrEqual(0.6);
  });

  it("patas del TO-92 mirando la cara plana: E-B-C en el 2N2222A y C-B-E en el BC547", () => {
    expect(BJT_MODELS["2N2222A"].pinout).toEqual(["e", "b", "c"]);
    expect(BJT_MODELS.BC547B.pinout).toEqual(["c", "b", "e"]);
  });

  it("cada muestra tiene su β y su Vbe, dentro de la dispersión del lote", () => {
    const rng = new Rng(7);
    const q = new BjtPart("Q", "BC547B", rng);
    const betas: number[] = [];
    const vbes: number[] = [];
    for (let k = 0; k < 300; k++) {
      q.renew();
      betas.push(q.betaScale);
      vbes.push(q.vbeOffset);
    }
    const s = BJT_MODELS.BC547B.betaSigma;
    expect(Math.min(...betas)).toBeGreaterThanOrEqual(Math.exp(-2 * s) - 1e-12);
    expect(Math.max(...betas)).toBeLessThanOrEqual(Math.exp(2 * s) + 1e-12);
    expect(Math.max(...betas) / Math.min(...betas)).toBeGreaterThan(1.5);
    expect(Math.max(...vbes.map(Math.abs))).toBeLessThanOrEqual(2 * BJT_MODELS.BC547B.vbeSigma + 1e-12);
    // el β de la muestra es el que mide el circuito
    q.renew();
    const b0 = typical("BC547B");
    const ratio = 2e-3 / atIc(q.params(), 2e-3, 5).ib / (2e-3 / atIc(b0.params(), 2e-3, 5).ib);
    expect(ratio).toBeCloseTo(q.betaScale, 1);
  });

  it("caliente, la Vbe baja ≈ 2 mV/°C a Ic constante; el modelo térmico llega a Ta + P·Rth y se quema", () => {
    const q = typical("2N2222A");
    const cold = atIc(q.params(), 10e-3, 5).vbe;
    q.tempC = AMBIENT_C + 50;
    const hot = atIc(q.params(), 10e-3, 5).vbe;
    expect((hot - cold) / 50).toBeCloseTo(BJT_MODELS["2N2222A"].tc, 4);
    q.tempC = AMBIENT_C;
    for (let k = 0; k < 400; k++) q.step(0.1, 1e-3, 0.4, 1);
    expect(q.tempC).toBeCloseTo(AMBIENT_C + 0.4 * BJT_MODELS["2N2222A"].rth, 0);
    expect(q.state).toBe("ok");
    for (let k = 0; k < 400; k++) q.step(0.5, 5e-3, 2, 1);
    expect(q.state).toBe("quemado");
  });
});

describe("Zener BZX79-C5V1", () => {
  /** Corriente inversa forzada: devuelve la tensión cátodo-ánodo. */
  const vz = (z: DiodePart, amps: number) => {
    const net = new Netlist().i("I", "0", "k", amps).d("Z", "0", "k", z.params()).d("Z:bv", "k", "0", z.breakdownParams()!);
    const sol = solve(net, "0");
    expect(sol.iD("Z:bv") - sol.iD("Z")).toBeCloseTo(amps, 9);
    return sol.v("k");
  };
  it("la muestra típica: 5,1 V a 5 mA, rdif por debajo de 60 Ω y Vf ≤ 0,9 V a 10 mA", () => {
    const z = new DiodePart("Z", "BZX79-C5V1", new Rng(3));
    z.vzOffset = 0;
    expect(vz(z, 5e-3)).toBeCloseTo(5.1, 2);
    const rdif = (vz(z, 6e-3) - vz(z, 4e-3)) / 2e-3;
    expect(rdif).toBeGreaterThan(20);
    expect(rdif).toBeLessThanOrEqual(60);
    // por debajo del codo casi no conduce
    expect(vz(z, 1e-6)).toBeLessThan(4.6);
    const fwd = solve(new Netlist().i("I", "0", "a", 10e-3).d("Z", "a", "0", z.params()).d("Z:bv", "0", "a", z.breakdownParams()!), "0");
    expect(fwd.v("a")).toBeLessThanOrEqual(0.9);
    expect(fwd.v("a")).toBeGreaterThan(0.6);
  });
  it("las muestras del lote van de 4,8 a 5,4 V a 5 mA; con temperatura se corre con su coeficiente", () => {
    const z = new DiodePart("Z", "BZX79-C5V1", new Rng(11));
    const vs: number[] = [];
    for (let k = 0; k < 200; k++) {
      z.renew();
      vs.push(vz(z, 5e-3));
    }
    expect(Math.min(...vs)).toBeGreaterThanOrEqual(4.8 - 1e-3);
    expect(Math.max(...vs)).toBeLessThanOrEqual(5.4 + 1e-3);
    const v0 = vz(z, 5e-3);
    z.tempC = AMBIENT_C + 40;
    expect((vz(z, 5e-3) - v0) / 40).toBeCloseTo(DIODE_MODELS["BZX79-C5V1"].zener!.tcz, 5);
  });
  it("un diodo común no tiene ruptura en el modelo (ni consume más sorteo)", () => {
    const a = new Rng(5);
    const b = new Rng(5);
    const d = new DiodePart("D", "1N4007", a);
    expect(d.breakdownParams()).toBeNull();
    b.gaussTrunc(1, 2);
    expect(a.next()).toBe(b.next());
  });
});

describe("Potenciómetro", () => {
  it("divide la tensión según el cursor; entre los extremos mide su valor real", () => {
    const pot = new PotPart("P1", 10e3, new Rng(9));
    expect(Math.abs(pot.r25 / 10e3 - 1)).toBeLessThanOrEqual(0.2);
    for (const pos of [0.1, 0.3, 0.5, 0.9]) {
      pot.pos = pos;
      const net = new Netlist().v("V", "a", "0", 10).r("aw", "a", "w", pot.rAW).r("wb", "w", "0", pot.rWB);
      const sol = solve(net, "0");
      expect(sol.v("w")).toBeCloseTo(10 * (1 - pos), 6);
      expect(pot.rAW + pot.rWB).toBeCloseTo(pot.r25, 6);
    }
    // en los topes queda la resistencia residual, no un corto
    pot.pos = 0;
    expect(pot.rAW).toBeGreaterThan(0);
    expect(pot.rAW).toBeLessThan(0.01 * pot.r25);
    pot.pos = 1;
    expect(pot.rWB).toBeGreaterThan(0);
  });
});

describe("En el banco", () => {
  const R = (id: string, a: string, b: string, nominal: number): PartDef => ({ kind: "resistor", id, legs: { a, b }, spec: { nominal, tolerance: 0.05, power: 0.25 } });
  const def = (parts: PartDef[], jumpers: CircuitDef["jumpers"], vset = 9): CircuitDef => ({
    id: "prueba",
    name: "prueba",
    group: "Diodos y LED",
    description: "",
    vset,
    iset: 0.5,
    parts,
    jumpers,
    tasks: [],
  });
  const on = (b: Bench, secs = 0.2) => {
    b.psu.output = true;
    for (let t = 0; t < secs - 1e-9; t += 0.05) b.step(0.05);
  };
  // + → RB → base; + → RC → LED → colector; emisor a masa. BC547 de frente: C-B-E en 6e, 7e, 8e
  const LLAVE = def(
    [
      R("RB", "2c", "7c", 10e3),
      R("RC", "2d", "12d", 330),
      { kind: "diode", id: "LED1", legs: { a: "12b", k: "6b" }, type: "led-rojo" },
      { kind: "bjt", id: "Q1", legs: { c: "6e", b: "7e", e: "8e" }, type: "BC547B" },
    ],
    [
      { id: "J1", a: "RT+:2", b: "2a", color: "#c00" },
      { id: "J2", a: "8a", b: "RB-:8", color: "#000" },
    ],
  );

  it("llave con transistor: las patas van al colector, la base y el emisor que dice la pieza", () => {
    const b = new Bench(42);
    b.loadCircuit(LLAVE);
    on(b);
    const q = b.bjts.get("Q1")!;
    const led = b.diodes.get("LED1")!;
    // el mismo circuito armado a mano, con las muestras del banco y una fuente ideal
    const net = new Netlist()
      .v("V", "vcc", "0", 9)
      .r("RB", "vcc", "b", b.parts.get("RB")!.ohms)
      .r("RC", "vcc", "a", b.parts.get("RC")!.ohms)
      .d("LED1", "a", "c", led.params())
      .q("Q1", "c", "b", "0", q.params());
    const ref = solve(net, "0");
    expect(led.current).toBeCloseTo(ref.iD("LED1"), 4);
    expect(q.ic).toBeCloseTo(ref.icQ("Q1"), 4);
    expect(q.ib).toBeCloseTo(ref.ibQ("Q1"), 6);
    // saturado: la corriente la fija el LED, no β·Ib
    expect(q.ic).toBeLessThan(0.2 * q.betaScale * 294 * q.ib);
    expect(b.sol!.vab(netOfHole("6e"), netOfHole("8e"))).toBeLessThan(0.25);
  });

  it("con un capacitor en la base (transitorio), el régimen permanente es el de continua", () => {
    const b = new Bench(42);
    b.loadCircuit({ ...LLAVE, parts: [...LLAVE.parts, { kind: "capacitor", id: "C1", legs: { a: "7b", b: "8b" }, nominal: 100e-9 }] });
    expect(b.transient).toBe(true);
    expect(b.caps.get("C1")!.polarized).toBe(false); // un electrolítico sumaría su fuga a la base
    on(b, 1);
    const q = b.bjts.get("Q1")!;
    const led = b.diodes.get("LED1")!;
    const net = new Netlist()
      .v("V", "vcc", "0", 9)
      .r("RB", "vcc", "b", b.parts.get("RB")!.ohms)
      .r("RC", "vcc", "a", b.parts.get("RC")!.ohms)
      .d("LED1", "a", "c", led.params())
      .q("Q1", "c", "b", "0", q.params());
    const ref = solve(net, "0");
    expect(q.ic).toBeCloseTo(ref.icQ("Q1"), 4);
    expect(q.ib).toBeCloseTo(ref.ibQ("Q1"), 6);
    expect(q.power).toBeCloseTo(ref.pQ("Q1"), 4);
  });

  it("si se queda sin disipación se quema y queda abierto", () => {
    const b = new Bench(1);
    const events: string[] = [];
    b.on((e) => events.push(e.kind));
    // colector directo al +, base con 1 kΩ: la fuente entra en CC y el transistor disipa vatios
    b.loadCircuit(
      def(
        [R("RB", "2c", "7c", 1000), { kind: "bjt", id: "Q1", legs: { e: "6e", b: "7e", c: "8e" }, type: "2N2222A" }],
        [
          { id: "J1", a: "RT+:2", b: "2a", color: "#c00" },
          { id: "J2", a: "RT+:8", b: "8a", color: "#c00" },
          { id: "J3", a: "6a", b: "RB-:6", color: "#000" },
        ],
      ),
    );
    on(b, 0.1);
    expect(b.bjts.get("Q1")!.power).toBeGreaterThan(1);
    on(b, 120);
    expect(b.bjts.get("Q1")!.state).toBe("quemado");
    expect(events).toContain("bjtBurn");
    on(b, 0.2);
    expect(Math.abs(b.bjts.get("Q1")!.ic)).toBe(0);
  });

  it("regulador zener: la corriente inversa y la potencia salen de las dos exponenciales", () => {
    const b = new Bench(5);
    b.loadCircuit(
      def(
        [R("R1", "2c", "7c", 470), { kind: "diode", id: "DZ1", legs: { a: "9e", k: "7e" }, type: "BZX79-C5V1" }],
        [
          { id: "J1", a: "RT+:2", b: "2a", color: "#c00" },
          { id: "J2", a: "9a", b: "RB-:9", color: "#000" },
        ],
      ),
    );
    on(b);
    const z = b.diodes.get("DZ1")!;
    const net = new Netlist().v("V", "vcc", "0", 9).r("R1", "vcc", "k", b.parts.get("R1")!.ohms).d("DZ1", "0", "k", z.params()).d("DZ1:bv", "k", "0", z.breakdownParams()!);
    const ref = solve(net, "0");
    const vz = b.sol!.vab(netOfHole("7e"), netOfHole("9e"));
    expect(vz).toBeCloseTo(ref.v("k"), 2);
    expect(vz).toBeGreaterThan(4.7);
    expect(vz).toBeLessThan(5.5);
    expect(z.current).toBeCloseTo(-(9 - ref.v("k")) / b.parts.get("R1")!.ohms, 4);
    expect(z.power).toBeCloseTo(vz * -z.current, 4);
    expect(b.truth().diodes[0].i).toBeCloseTo(z.current, 4);
  });

  it("potenciómetro: el cursor divide la tensión; moverlo cambia el circuito", () => {
    const b = new Bench(9);
    b.loadCircuit(
      def(
        [{ kind: "pot", id: "P1", legs: { a: "4e", w: "5e", b: "6e" }, nominal: 10e3 }],
        [
          { id: "J1", a: "RT+:4", b: "4a", color: "#c00" },
          { id: "J2", a: "6a", b: "RB-:6", color: "#000" },
        ],
      ),
    );
    for (const pos of [0.25, 0.8]) {
      b.setPot("P1", pos);
      on(b, 0.1);
      const vout = b.sol!.vab("psu+", "psu-");
      expect(b.sol!.vab(netOfHole("5e"), netOfHole("6e")) / vout).toBeCloseTo(1 - pos, 3);
    }
  });

  it("el gemelo tiene las mismas muestras de transistor, zener y potenciómetro", () => {
    const b = new Bench(77);
    b.loadCircuit(
      def(
        [
          { kind: "bjt", id: "Q1", legs: { c: "6e", b: "7e", e: "8e" }, type: "BC547B" },
          { kind: "diode", id: "DZ1", legs: { a: "12e", k: "11e" }, type: "BZX79-C5V1" },
          { kind: "pot", id: "P1", legs: { a: "14e", w: "15e", b: "16e" }, nominal: 1e3 },
        ],
        [],
      ),
    );
    b.setPot("P1", 0.3);
    const t = b.twin();
    expect(t.bjts.get("Q1")!.betaScale).toBe(b.bjts.get("Q1")!.betaScale);
    expect(t.bjts.get("Q1")!.vbeOffset).toBe(b.bjts.get("Q1")!.vbeOffset);
    expect(t.diodes.get("DZ1")!.vzOffset).toBe(b.diodes.get("DZ1")!.vzOffset);
    expect(t.pots.get("P1")!.r25).toBe(b.pots.get("P1")!.r25);
    expect(t.pots.get("P1")!.pos).toBe(0.3);
  });
});
