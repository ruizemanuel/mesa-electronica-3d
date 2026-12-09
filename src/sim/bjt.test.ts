import { describe, expect, it } from "vitest";
import { acSolve, mag } from "./ac";
import { Netlist, solve, VT_25, type BjtParams } from "./mna";
import { BjtPart, bjtRegion, outputCurve, type BjtType } from "./bjt";
import { Rng } from "./rng";
import { Bench } from "./bench";
import { netOfHole } from "./circuits";
import { Transient } from "./transient";

/**
 * Física del transistor bipolar contra soluciones independientes del solver: las ecuaciones del modelo
 * evaluadas a mano con Vbe y Vce impuestas por fuentes ideales, una polarización resuelta por bisección,
 * el transitorio contra la continua y la ganancia de pequeña señal contra el modelo híbrido-π.
 */
const VT = VT_25;
const close = (a: number, b: number, rel = 1e-6, abs = 1e-15) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(Math.abs(b) * rel + abs);

/** Ebers-Moll de libro (modelo de transporte), sin Early ni alta inyección. */
const EM: BjtParams = { is: 1e-14, bf: 150, br: 5 };
function ebersMoll(p: BjtParams, vbe: number, vbc: number) {
  const iF = p.is * (Math.exp(vbe / VT) - 1);
  const iR = p.is * (Math.exp(vbc / VT) - 1);
  return { ic: iF - iR - iR / p.br, ib: iF / p.bf + iR / p.br };
}

/** Gummel-Poon de continua (como el .model de SPICE), escrito de nuevo a partir de las ecuaciones. */
function gummelPoon(p: BjtParams, vbe: number, vbc: number) {
  const nf = p.nf ?? 1;
  const nr = p.nr ?? 1;
  const cbe = p.is * (Math.exp(vbe / (nf * VT)) - 1);
  const cbc = p.is * (Math.exp(vbc / (nr * VT)) - 1);
  const cben = (p.ise ?? 0) * (Math.exp(vbe / ((p.ne ?? 1.5) * VT)) - 1);
  const cbcn = (p.isc ?? 0) * (Math.exp(vbc / ((p.nc ?? 2) * VT)) - 1);
  const q1 = 1 / (1 - vbc / (p.vaf ?? Infinity) - vbe / (p.vaRev ?? Infinity));
  const q2 = cbe / (p.ikf ?? Infinity) + cbc / (p.ikr ?? Infinity);
  const qb = (q1 * (1 + Math.sqrt(1 + 4 * q2))) / 2;
  return { ic: (cbe - cbc) / qb - cbc / p.br - cbcn, ib: cbe / p.bf + cben + cbc / p.br + cbcn };
}

/** Transistor con Vbe y Vce impuestas por fuentes ideales (sin resistencias): Ic e Ib salen de las fuentes. */
function forced(p: BjtParams, vbe: number, vce: number, pnp = false) {
  const s = pnp ? -1 : 1;
  const net = new Netlist().v("VB", "b", "0", s * vbe).v("VC", "c", "0", s * vce).q("Q1", "c", "b", "0", { ...p, pnp });
  return solve(net, "0");
}

// 2N2222A: modelo SPICE de la hoja de datos de Fairchild (sin las capacidades)
const Q2N2222A: BjtParams = { is: 14.34e-15, bf: 255.9, br: 6.092, ise: 14.34e-15, ne: 1.307, nc: 2, vaf: 74.03, ikf: 0.2847, rb: 10, rc: 1 };

describe("BJT en continua (MNA)", () => {
  it("con Vbe y Vce impuestas da las corrientes de Ebers-Moll, en activa directa y en saturación", () => {
    for (const [vbe, vce] of [
      [0.6, 5],
      [0.7, 2],
      [0.72, 0.1], // saturación: la juntura B-C también conduce
      [0.3, 3], // casi cortado
    ]) {
      const sol = forced(EM, vbe, vce);
      const ref = ebersMoll(EM, vbe, vbe - vce);
      close(sol.icQ("Q1"), ref.ic, 1e-6, 1e-16);
      close(sol.ibQ("Q1"), ref.ib, 1e-6, 1e-16);
      // las mismas corrientes las entregan las fuentes (KCL en los terminales), más el gmin de SPICE
      // (1 pS de cada nodo a masa y en paralelo con cada juntura)
      close(-sol.iV("VC"), ref.ic, 1e-6, 1e-11);
      close(-sol.iV("VB"), ref.ib, 1e-6, 1e-11);
      close(sol.pQ("Q1"), ref.ic * vce + ref.ib * vbe, 1e-6, 1e-16);
    }
  });

  it("Early, fugas y alta inyección: las ecuaciones de Gummel-Poon del 2N2222A", () => {
    const p = { ...Q2N2222A, rb: 0, rc: 0 };
    for (const [vbe, vce] of [
      [0.62, 10],
      [0.66, 1],
      [0.8, 5], // alta inyección: β cae
      [0.75, 0.15],
    ]) {
      const sol = forced(p, vbe, vce);
      const ref = gummelPoon(p, vbe, vbe - vce);
      close(sol.icQ("Q1"), ref.ic, 1e-6, 1e-15);
      close(sol.ibQ("Q1"), ref.ib, 1e-6, 1e-15);
    }
    // Early: la corriente de colector crece con Vce a Vbe constante, ≈ (1 − Vbc/VAF)
    const a = forced(p, 0.62, 2).icQ("Q1");
    const b = forced(p, 0.62, 12).icQ("Q1");
    expect(b / a).toBeCloseTo((1 + (12 - 0.62) / 74.03) / (1 + (2 - 0.62) / 74.03), 3);
  });

  it("un PNP es el espejo del NPN: mismas corrientes con todos los signos cambiados", () => {
    for (const [vbe, vce] of [
      [0.65, 4],
      [0.7, 0.1],
    ]) {
      const n = forced(Q2N2222A, vbe, vce);
      const p = forced(Q2N2222A, vbe, vce, true);
      close(p.icQ("Q1"), -n.icQ("Q1"), 1e-6, 1e-15);
      close(p.ibQ("Q1"), -n.ibQ("Q1"), 1e-6, 1e-15);
      close(p.pQ("Q1"), n.pQ("Q1"), 1e-6, 1e-15);
    }
  });

  it("las resistencias internas rb, rc y re equivalen a resistores externos en cada pata", () => {
    const p: BjtParams = { ...Q2N2222A, re: 0.5 };
    const inner = new Netlist().v("VCC", "vcc", "0", 9).r("RB", "vcc", "b", 220e3).r("RC", "vcc", "c", 1000).q("Q1", "c", "b", "0", p);
    const outer = new Netlist()
      .v("VCC", "vcc", "0", 9)
      .r("RB", "vcc", "b", 220e3)
      .r("RC", "vcc", "c", 1000)
      .r("rb", "b", "bi", 10)
      .r("rc", "c", "ci", 1)
      .r("re", "ei", "0", 0.5)
      .q("Q1", "ci", "bi", "ei", { ...p, rb: 0, rc: 0, re: 0 });
    const a = solve(inner, "0");
    const b = solve(outer, "0");
    for (const n of ["b", "c"]) close(a.v(n), b.v(n), 1e-7, 1e-9);
    close(a.icQ("Q1"), b.icQ("Q1"), 1e-7, 1e-12);
    // la potencia incluye la de las resistencias internas (en bornes del transistor)
    close(a.pQ("Q1"), b.pQ("Q1") + b.pR("rb") + b.pR("rc") + b.pR("re"), 1e-6, 1e-12);
  });

  it("polarización por resistencia de base: igual a la solución por bisección del modelo", () => {
    const p = { ...Q2N2222A, rb: 0, rc: 0 };
    const vcc = 10;
    const RB = 470e3;
    const RC = 1000;
    // dado Vbe, Vce sale de vce = Vcc − Ic(vbe, vce)·RC (monótona en vce); Vbe sale de Ib = (Vcc − Vbe)/RB
    const vceAt = (vbe: number) => {
      let lo = 0;
      let hi = vcc;
      for (let k = 0; k < 200; k++) {
        const mid = (lo + hi) / 2;
        if (mid + gummelPoon(p, vbe, vbe - mid).ic * RC > vcc) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    };
    let lo = 0.3;
    let hi = 0.9;
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      if (gummelPoon(p, mid, mid - vceAt(mid)).ib > (vcc - mid) / RB) hi = mid;
      else lo = mid;
    }
    const vbe = (lo + hi) / 2;
    const vce = vceAt(vbe);
    const sol = solve(new Netlist().v("VCC", "vcc", "0", vcc).r("RB", "vcc", "b", RB).r("RC", "vcc", "c", RC).q("Q1", "c", "b", "0", p), "0");
    close(sol.v("b"), vbe, 1e-7);
    close(sol.v("c"), vce, 1e-6);
    expect(sol.converged).toBe(true);
  });

  it("arranca en caliente desde las tensiones de juntura de la solución anterior", () => {
    const net = new Netlist().v("VCC", "vcc", "0", 12).r("RB", "vcc", "b", 100e3).r("RC", "vcc", "c", 2200).q("Q1", "c", "b", "0", Q2N2222A);
    const cold = solve(net, "0");
    const guess = cold.junctionVoltages();
    expect([...guess.keys()].sort()).toEqual(["Q1:bc", "Q1:be"]);
    const warm = solve(net, "0", undefined, { guess });
    expect(warm.iterations).toBeLessThan(cold.iterations);
    close(warm.v("c"), cold.v("c"), 1e-7);
  });
});

describe("BJT en el transitorio", () => {
  it("con un capacitor en la base, el régimen permanente es la solución de continua", () => {
    const net = new Netlist()
      .v("VCC", "vcc", "0", 12)
      .r("RB", "vcc", "b", 100e3)
      .r("RC", "vcc", "c", 2200)
      .c("CB", "b", "0", 1e-7)
      .q("Q1", "c", "b", "0", Q2N2222A)
      .d("D1", "c", "led", { is: 1e-18, n: 1.9, rs: 2.5 })
      .r("RL", "led", "0", 10e3);
    const dc = solve(net, "0");
    const sys = new Transient(net, "0", 1e-4);
    sys.loadState();
    for (let k = 0; k < 3000; k++) {
      expect(sys.step(k < 3 ? "be" : "trap")).toBe(true);
      sys.commit();
    }
    for (const n of ["b", "c", "led"]) close(sys.v(n), dc.v(n), 1e-5, 1e-6);
    close(sys.icQ("Q1"), dc.icQ("Q1"), 1e-5, 1e-9);
    close(sys.ibQ("Q1"), dc.ibQ("Q1"), 1e-5, 1e-11);
    close(sys.pQ("Q1"), dc.pQ("Q1"), 1e-5, 1e-9);
    close(sys.iD("D1"), dc.iD("D1"), 1e-5, 1e-12);
    const st = new Map<string, number>();
    sys.saveState(new Map(), st);
    expect(st.get("Q1:be")).toBeCloseTo(dc.junctionVoltages().get("Q1:be")!, 6);
  });

  it("la carga del capacitor de base sigue a la de un RC con la base como carga no lineal (paso fino vs grueso)", () => {
    const net = new Netlist().v("VCC", "vcc", "0", 5).r("RB", "vcc", "b", 10e3).c("CB", "b", "0", 1e-6).r("RC", "vcc", "c", 1000).q("Q1", "c", "b", "0", Q2N2222A);
    const run = (h: number) => {
      const sys = new Transient(net, "0", h);
      sys.loadState();
      for (let t = 0; t < 5e-3 - 1e-12; t += h) {
        sys.step("trap");
        sys.commit();
      }
      return sys.v("c");
    };
    close(run(2e-6), run(1e-6), 1e-3, 1e-4);
  });
});

describe("BJT en pequeña señal (AC)", () => {
  it("emisor común con la base forzada: ganancia −gm·RC/(1 + go·RC) con gm y go del modelo", () => {
    const p = { ...Q2N2222A, rb: 0, rc: 0 };
    const vbe = 0.63;
    const RC = 2200;
    const net = new Netlist().v("VCC", "vcc", "0", 12).v("VIN", "b", "0", vbe).r("RC", "vcc", "c", RC).q("Q1", "c", "b", "0", p);
    const op = solve(net, "0");
    const vce = op.v("c");
    // derivadas numéricas de las ecuaciones (independientes de los estampados del solver)
    const ic = (be: number, ce: number) => gummelPoon(p, be, be - ce).ic;
    const dv = 1e-6;
    const gm = (ic(vbe + dv, vce) - ic(vbe - dv, vce)) / (2 * dv);
    const go = (ic(vbe, vce + dv) - ic(vbe, vce - dv)) / (2 * dv);
    const ac = acSolve(net, "0", 1000, "VIN", { junctions: op.junctionVoltages() });
    const gain = ac.v("c");
    expect(gain.re).toBeLessThan(0);
    close(mag(gain), (gm * RC) / (1 + go * RC), 1e-4);
    // gm ≈ Ic / Vt en activa directa (n = 1)
    expect(gm / (op.icQ("Q1") / VT)).toBeCloseTo(1, 1);
  });
});

describe("BJT con la temperatura", () => {
  // SPICE: BF(T) = BF·(T/T0)^XTB e ISE(T) = ISE·(T/T0)^−XTB·(IS(T)/IS)^(1/NE), así que a Ic constante
  // toda la corriente de base se divide por (T/T0)^XTB. Con XTB = 1,5, de 25 a 125 °C: (398,15 / 298,15)^1,5
  // = 1,543, lo que muestran las curvas de hFE de las hojas de datos. La Ib se elige para que la Ic sea la
  // misma (2 mA) en frío y en caliente.
  for (const type of ["BC547B", "2N2222A"] as BjtType[]) {
    it(`${type}: a Ic constante, hFE a 125 °C ≈ 1,5 veces la de 25 °C`, () => {
      const q = new BjtPart("Q", type, new Rng(1));
      q.betaScale = 1;
      q.vbeOffset = 0;
      const hfeAt = (tempC: number) => {
        q.tempC = tempC;
        const p = q.params();
        // bisección de Ib (en escala logarítmica) hasta Ic = 2 mA con Vce = 5 V
        let lo = 1e-7;
        let hi = 1e-4;
        for (let i = 0; i < 60; i++) {
          const ib = Math.sqrt(lo * hi);
          if (outputCurve(p, ib, [5])[0] > 2e-3) hi = ib;
          else lo = ib;
        }
        return 2e-3 / Math.sqrt(lo * hi);
      };
      const ratio = hfeAt(125) / hfeAt(25);
      expect(ratio).toBeGreaterThan(1.543 * 0.96);
      expect(ratio).toBeLessThan(1.543 * 1.04);
    });
  }
});

describe("Curva de salida (Ic contra Vce con Ib fija)", () => {
  it("coincide con el modelo resuelto a mano: Vbe por bisección para la Ib pedida, en saturación y en activa", () => {
    const p = { ...Q2N2222A, rb: 0, rc: 0 };
    const ib = 20e-6;
    const vces = [0.05, 0.1, 0.2, 0.5, 2, 5, 10];
    const got = outputCurve(p, ib, vces);
    vces.forEach((vce, k) => {
      let lo = 0;
      let hi = 1;
      for (let n = 0; n < 200; n++) {
        const mid = (lo + hi) / 2;
        if (gummelPoon(p, mid, mid - vce).ib > ib) hi = mid;
        else lo = mid;
      }
      const vbe = (lo + hi) / 2;
      close(got[k], gummelPoon(p, vbe, vbe - vce).ic, 1e-6, 1e-12);
    });
    // la forma de libro: casi cero en el origen, sube en saturación y en activa crece apenas (Early)
    expect(got[0]).toBeLessThan(0.5 * got[6]);
    expect(got[6] / got[4]).toBeGreaterThan(1.05);
    expect(got[6] / got[4]).toBeLessThan(1.15);
  });

  it("pasa por el punto de trabajo del circuito de curvas de salida (otro netlist, el mismo transistor)", () => {
    const b = new Bench();
    b.loadCircuit("salida");
    b.scope.running = false;
    b.psu.output = true;
    const { sol } = b.solveAt(-1, { withDmm: false });
    const q = b.bjts.get("Q1")!;
    const vce = sol.vab(netOfHole("14h"), netOfHole("16h"));
    const [ic] = outputCurve(q.params(), sol.ibQ("Q1"), [vce]);
    close(ic, sol.icQ("Q1"), 1e-4);
  });
});

describe("Región de trabajo (para la tabla del panel)", () => {
  it("NPN: corte sin corriente, saturado con Vce chica, activo, y activo inverso con Vce < 0 (C y E cambiados)", () => {
    expect(bjtRegion({ vce: 5, ic: 0.4e-9 })).toBe("en corte");
    expect(bjtRegion({ vce: -3, ic: -2e-7 })).toBe("en corte"); // sin corriente manda el corte, de cualquier lado
    expect(bjtRegion({ vce: 0.12, ic: 9.5e-3 })).toBe("saturado");
    expect(bjtRegion({ vce: 0.29, ic: 1e-3 })).toBe("saturado");
    expect(bjtRegion({ vce: 4.6, ic: 2.1e-3 })).toBe("activo");
    // dado vuelta en una llave: el emisor físico quedó del lado de la carga, Vce = −3,7 V y la corriente entra por E
    expect(bjtRegion({ vce: -3.7, ic: -1.6e-3 })).toBe("activo inverso");
    expect(bjtRegion({ vce: -0.05, ic: -4e-3 })).toBe("activo inverso");
  });

  it("PNP: los mismos criterios con los signos al revés (Vce y Ic negativas en activa)", () => {
    expect(bjtRegion({ vce: -4.6, ic: -2.1e-3 }, -1)).toBe("activo");
    expect(bjtRegion({ vce: -0.12, ic: -9.5e-3 }, -1)).toBe("saturado");
    expect(bjtRegion({ vce: 3.7, ic: 1.6e-3 }, -1)).toBe("activo inverso");
    expect(bjtRegion({ vce: -5, ic: 1e-9 }, -1)).toBe("en corte");
  });
});
