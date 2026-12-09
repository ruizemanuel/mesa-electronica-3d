import { Netlist, solve, VT_25, type BjtParams } from "./mna";
import { AMBIENT_C } from "./resistor";
import type { Rng } from "./rng";

export type BjtType = "2N2222A" | "BC547B";
export const BJT_TYPES: BjtType[] = ["2N2222A", "BC547B"];
export type BjtPin = "c" | "b" | "e";

export interface BjtModel {
  name: string;
  /** Parámetros de continua del modelo SPICE del fabricante (sin las capacidades de juntura). */
  spice: BjtParams;
  /** Patas del TO-92 mirando la cara plana, de izquierda a derecha. */
  pinout: [BjtPin, BjtPin, BjtPin];
  /** Máximos absolutos de la hoja de datos: corriente de colector (A), Vceo (V) y potencia a 25 °C (W). */
  icMax: number;
  vceo: number;
  pd: number;
  /** Resistencia térmica juntura-ambiente (°C/W) y constante de tiempo térmica (s). */
  rth: number;
  tau: number;
  /** Temperatura de juntura máxima de la hoja de datos y temperatura a la que se destruye (°C). */
  tjMax: number;
  tBurn: number;
  /** Coeficiente de temperatura de Vbe a Ic constante (V/°C) y exponente de β con la temperatura (XTB). */
  tc: number;
  xtb: number;
  /** Dispersión del β entre muestras del lote (σ del logaritmo) y de la Vbe (σ, V). */
  betaSigma: number;
  vbeSigma: number;
}

/**
 * - 2N2222A / PN2222A: el modelo SPICE de la hoja de datos de Fairchild (Is = 14,34 fA, BF = 255,9,
 *   VAF = 74 V, IKF = 0,28 A). TO-92 de 625 mW, RθJA = 200 °C/W, Ic máx. 600 mA, Vceo 40 V.
 * - BC547B: el modelo SPICE de Philips del BC546B (el mismo chip; los BC546/547/548 se separan por la
 *   tensión de ruptura). 500 mW, RθJA = 250 °C/W, Ic máx. 100 mA, Vceo 45 V, hFE del grupo B: 200 a 450.
 *   Ese modelo trae XTB = 0 (β fijo con la temperatura), pero la curva de hFE de la hoja de datos sube
 *   ≈ 1,5 veces de 25 a 125 °C: va XTB = 1,5, como en el 2N2222A.
 * La dispersión de β entre muestras es la que dejan los rangos de hFE de las hojas de datos.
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
    xtb: 1.5,
    betaSigma: 0.2,
    vbeSigma: 0.008,
  },
};

export type BjtState = "ok" | "quemado";

/**
 * Transistor físico: β y Vbe propios de la muestra (dentro de la dispersión del lote), Vbe que baja
 * con la temperatura y β que sube (XTB), y el mismo modelo térmico de primer orden que los diodos. Si la
 * juntura pasa `tBurn` se destruye y queda abierto.
 */
export class BjtPart {
  type: BjtType;
  /** Dado vuelta: el colector y el emisor intercambiados respecto de los agujeros previstos (la cara plana mira para el otro lado). */
  reversed = false;
  tempC = AMBIENT_C;
  state: BjtState = "ok";
  /** β de esta muestra respecto del típico (factor) y corrimiento de su Vbe (V). */
  betaScale = 1;
  vbeOffset = 0;
  /** Último punto de trabajo: corrientes que entran por colector y base, y potencia. */
  ic = 0;
  ib = 0;
  power = 0;
  /** Mayor corriente de colector alcanzada (para explicar por qué se quemó). */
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

  /** Coloca uno nuevo (otra muestra del lote), opcionalmente de otro tipo. Mantiene la orientación. */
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

  /** Lo saca y lo vuelve a poner dado vuelta (el colector y el emisor cambian de agujero). */
  flip(): void {
    this.reversed = !this.reversed;
  }

  /**
   * Parámetros eléctricos actuales. Correr la Vbe δ voltios a Ic constante es escalar Is por
   * e^(−δ/(nf·Vt)) (y la fuga Ise por e^(−δ/(ne·Vt)), para que todo el codo se corra junto). Con la
   * temperatura, BF se multiplica por (T/T0)^XTB y la fuga Ise se divide por lo mismo, como en SPICE:
   * a Ic constante, toda la corriente de base baja y β sube (T/T0)^XTB.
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

  /** Avanza el modelo térmico con las corrientes y la potencia del último paso. */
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

/** Región de trabajo de libro de un transistor, para la tabla del panel. */
export type BjtRegion = "en corte" | "saturado" | "activo" | "activo inverso";

/**
 * Región de trabajo a partir de Vce = V(C) − V(E) y de la corriente que entra por el colector, con C y E donde quedaron
 * las patas del modelo (un TO-92 dado vuelta tiene el colector del modelo en la tira del emisor del circuito). En corte
 * sin corriente (menos de 1 µA); con Vce del signo contrario al de la activa (negativa en un NPN), activo inverso: el
 * emisor hace de colector, con la β inversa (βR: 6 a 8 en estos modelos); si no, saturado con |Vce| por debajo de ≈ 0,3 V y
 * activo por encima. `polarity` es +1 en un NPN (todos los modelos de la mesa) y −1 en un PNP, con los signos al revés.
 */
export function bjtRegion(r: { vce: number; ic: number }, polarity: 1 | -1 = 1): BjtRegion {
  if (Math.abs(r.ic) < 1e-6) return "en corte";
  const vce = polarity * r.vce;
  if (vce < 0) return "activo inverso";
  return vce < 0.3 ? "saturado" : "activo";
}

/**
 * Curva de salida en emisor común: la corriente de colector para cada Vce con la corriente de base
 * fija (una fuente de corriente en la base y una de tensión entre colector y emisor). Cada punto arranca
 * desde las junturas del anterior.
 */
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
