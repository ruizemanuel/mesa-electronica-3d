import { Netlist, solve, VT_25, type BjtParams } from "./mna";
import { AMBIENT_C } from "./resistor";
import type { Rng } from "./rng";

export type BjtType = "2N2222A" | "BC547B";
export const BJT_TYPES: BjtType[] = ["2N2222A", "BC547B"];
export type BjtPin = "c" | "b" | "e";

export interface BjtModel {
  name: string;
  spice: BjtParams;
  /** Mirando la cara plana, de izquierda a derecha. */
  pinout: [BjtPin, BjtPin, BjtPin];
  icMax: number;
  vceo: number;
  pd: number;
  rth: number;
  tau: number;
  tjMax: number;
  tBurn: number;
  tc: number;
  xtb: number;
  betaSigma: number;
  vbeSigma: number;
}

/**
 * Los modelos SPICE de las hojas de datos: Fairchild en el 2N2222A y Philips en el BC547B (el del BC546B, que
 * es el mismo chip). La dispersión de β es la que dejan los rangos de hFE. Detalle: docs/simulacion.md.
 */
export const BJT_MODELS: Record<BjtType, BjtModel> = {
  "2N2222A": {
    name: "2N2222A",
    spice: { is: 14.34e-15, bf: 255.9, br: 6.092, ise: 14.34e-15, ne: 1.307, nc: 2, vaf: 74.03, ikf: 0.2847, rb: 10, rc: 1 },
    pinout: ["e", "b", "c"],
    icMax: 0.6,
    vceo: 40,
    pd: 0.625,
    rth: 200,
    tau: 15,
    tjMax: 150,
    tBurn: 260,
    tc: -2e-3,
    xtb: 1.5,
    betaSigma: 0.2,
    vbeSigma: 0.008,
  },
  BC547B: {
    name: "BC547B",
    spice: {
      is: 2.39e-14,
      nf: 1.008,
      ise: 3.545e-15,
      ne: 1.541,
      bf: 294.3,
      ikf: 0.1357,
      vaf: 63.2,
      nr: 1.004,
      isc: 6.272e-14,
      nc: 1.243,
      br: 7.946,
      ikr: 0.1144,
      vaRev: 25.9,
      rb: 1,
      re: 0.4683,
      rc: 0.85,
    },
    pinout: ["c", "b", "e"],
    icMax: 0.1,
    vceo: 45,
    pd: 0.5,
    rth: 250,
    tau: 15,
    tjMax: 150,
    tBurn: 260,
    tc: -2e-3,
    // El modelo de Philips trae XTB = 0, pero en la hoja de datos hFE sube ≈ 1,5 veces de 25 a 125 °C.
    xtb: 1.5,
    betaSigma: 0.2,
    vbeSigma: 0.008,
  },
};

export type BjtState = "ok" | "quemado";

export class BjtPart {
  type: BjtType;
  /** Con la cara plana para el otro lado: C y E cambian de agujero. */
  reversed = false;
  tempC = AMBIENT_C;
  state: BjtState = "ok";
  betaScale = 1;
  vbeOffset = 0;
  /** `ic` e `ib` entran al transistor. */
  ic = 0;
  ib = 0;
  power = 0;
  peak = 0;

  constructor(
    readonly id: string,
    type: BjtType,
    private readonly rng: Rng,
  ) {
    this.type = type;
    this.renew(type);
  }

  get model(): BjtModel {
    return BJT_MODELS[this.type];
  }

  renew(type: BjtType = this.type): void {
    this.type = type;
    this.betaScale = Math.exp(this.rng.gaussTrunc(this.model.betaSigma, 2));
    this.vbeOffset = this.rng.gaussTrunc(this.model.vbeSigma, 2);
    this.tempC = AMBIENT_C;
    this.state = "ok";
    this.ic = 0;
    this.ib = 0;
    this.power = 0;
    this.peak = 0;
  }

  flip(): void {
    this.reversed = !this.reversed;
  }

  /**
   * A Ic constante, correr la Vbe δ voltios es escalar Is por e^(−δ/(nf·Vt)) e Ise por e^(−δ/(ne·Vt)). Como en
   * SPICE, BF se multiplica por (T/T0)^XTB e Ise se divide por lo mismo: baja toda la corriente de base.
   */
  params(): BjtParams {
    const m = this.model;
    const s = m.spice;
    const dT = this.tempC - AMBIENT_C;
    const d = this.vbeOffset + m.tc * dT;
    const T = (this.tempC + 273.15) / (AMBIENT_C + 273.15);
    return {
      ...s,
      is: s.is * Math.exp(-d / ((s.nf ?? 1) * VT_25)),
      ise: s.ise ? (s.ise * Math.exp(-d / ((s.ne ?? 1.5) * VT_25))) / T ** m.xtb : 0,
      bf: s.bf * this.betaScale * T ** m.xtb,
    };
  }

  step(ic: number, ib: number, watts: number, dt: number): void {
    const m = this.model;
    if (this.state === "quemado") {
      this.ic = 0;
      this.ib = 0;
      this.power = 0;
      this.tempC += (AMBIENT_C - this.tempC) * (1 - Math.exp(-dt / m.tau));
      return;
    }
    this.ic = ic;
    this.ib = ib;
    this.power = Math.max(0, watts);
    this.peak = Math.max(this.peak, Math.abs(ic));
    const target = AMBIENT_C + this.power * m.rth;
    this.tempC = target + (this.tempC - target) * Math.exp(-dt / m.tau);
    if (this.tempC > m.tBurn) {
      this.state = "quemado";
      this.ic = 0;
      this.ib = 0;
    }
  }
}

export type BjtRegion = "en corte" | "saturado" | "activo" | "activo inverso";

/**
 * Un TO-92 dado vuelta tiene el colector del modelo en la tira del emisor: con Vce < 0 el emisor hace de
 * colector, con la β inversa (βR, de 6 a 8). `polarity` es +1 en un NPN y −1 en un PNP.
 */
export function bjtRegion(r: { vce: number; ic: number }, polarity: 1 | -1 = 1): BjtRegion {
  if (Math.abs(r.ic) < 1e-6) return "en corte";
  const vce = polarity * r.vce;
  if (vce < 0) return "activo inverso";
  return vce < 0.3 ? "saturado" : "activo";
}

export function outputCurve(p: BjtParams, ib: number, vces: readonly number[]): number[] {
  const out: number[] = [];
  let guess: ReadonlyMap<string, number> | undefined;
  for (const vce of vces) {
    const net = new Netlist().i("ib", "0", "b", ib).v("vce", "c", "0", vce).q("Q", "c", "b", "0", p);
    const sol = solve(net, "0", undefined, guess ? { guess } : {});
    guess = sol.junctionVoltages();
    out.push(sol.icQ("Q"));
  }
  return out;
}
