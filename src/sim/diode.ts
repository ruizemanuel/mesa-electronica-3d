import { VT_25, type DiodeParams } from "./mna";
import { AMBIENT_C } from "./resistor";
import type { Rng } from "./rng";

export type DiodeType = "1N4007" | "led-rojo" | "led-verde" | "led-azul" | "led-blanco" | "BZX79-C5V1";
export const DIODE_TYPES: DiodeType[] = ["1N4007", "led-rojo", "led-verde", "led-azul", "led-blanco", "BZX79-C5V1"];

export interface ZenerData {
  vz: number;
  izt: number;
  rz: number;
  rsz: number;
  tcz: number;
  vzSigma: number;
}

export interface DiodeModel {
  name: string;
  led: boolean;
  vf: number;
  iref: number;
  /** Los LED de InGaN tienen un n efectivo alto. */
  n: number;
  rs: number;
  ifMax: number;
  rth: number;
  tau: number;
  tjMax: number;
  tBurn: number;
  tc: number;
  vfSigma: number;
  light?: string;
  tint?: string;
  nm?: number;
  clear?: boolean;
  zener?: ZenerData;
}

/**
 * 1N4007: el modelo SPICE clásico (Is ≈ 7 nA, n ≈ 1,81, Rs ≈ 34 mΩ). LED de 5 mm: la Vf sale del material
 * (AlGaInP rojo, GaP verde, InGaN azul y blanco) y Rth ≈ 350 °C/W es la del encapsulado de epoxi.
 */
export const DIODE_MODELS: Record<DiodeType, DiodeModel> = {
  "1N4007": { name: "1N4007", led: false, vf: 0.906, iref: 1, n: 1.808, rs: 0.034, ifMax: 1, rth: 50, tau: 10, tjMax: 175, tBurn: 250, tc: -2e-3, vfSigma: 0.008 },
  "led-rojo": { name: "LED rojo", led: true, vf: 1.82, iref: 0.02, n: 1.9, rs: 2.5, ifMax: 0.03, rth: 350, tau: 1.5, tjMax: 100, tBurn: 170, tc: -2e-3, vfSigma: 0.025, light: "#ff2414", tint: "#c81a12", nm: 625 },
  "led-verde": { name: "LED verde", led: true, vf: 2.1, iref: 0.02, n: 2.1, rs: 4, ifMax: 0.03, rth: 350, tau: 1.5, tjMax: 100, tBurn: 170, tc: -2e-3, vfSigma: 0.03, light: "#6cff2e", tint: "#2f9a26", nm: 570 },
  "led-azul": { name: "LED azul", led: true, vf: 3.05, iref: 0.02, n: 3.2, rs: 10, ifMax: 0.03, rth: 350, tau: 1.5, tjMax: 100, tBurn: 170, tc: -3e-3, vfSigma: 0.04, light: "#2b5cff", tint: "#2440c8", nm: 470 },
  "led-blanco": { name: "LED blanco", led: true, vf: 3.1, iref: 0.02, n: 3.2, rs: 10, ifMax: 0.03, rth: 350, tau: 1.5, tjMax: 100, tBurn: 170, tc: -3e-3, vfSigma: 0.04, light: "#f4f6ff", tint: "#eef2f6", clear: true },
  // Hoja de datos (DO-35, 500 mW): Vz de 4,8 a 5,4 V a 5 mA, rdif típ. ≈ 40 Ω (máx. 60), SZ típ. −0,8 mV/°C,
  // Vf máx. 0,9 V a 10 mA y Rth(j-a) = 380 °C/W.
  "BZX79-C5V1": {
    name: "Zener BZX79-C5V1",
    led: false,
    vf: 0.78,
    iref: 0.01,
    n: 1.8,
    rs: 1,
    ifMax: 0.2,
    rth: 380,
    tau: 3,
    tjMax: 200,
    tBurn: 300,
    tc: -2e-3,
    vfSigma: 0.01,
    zener: { vz: 5.1, izt: 5e-3, rz: 40, rsz: 10, tcz: -0.8e-3, vzSigma: 0.15 },
  },
};

export function diodeParams(m: DiodeModel, dvf = 0): DiodeParams {
  const nvt = m.n * VT_25;
  return { is: m.iref * Math.exp(-(m.vf + dvf - m.iref * m.rs) / nvt), n: m.n, rs: m.rs };
}

/**
 * Otra exponencial sobre la misma juntura, del cátodo al ánodo: el coeficiente de emisión sale de la
 * resistencia dinámica, rz = n·Vt/Izt + rsz.
 */
export function zenerParams(z: ZenerData, dvz = 0): DiodeParams {
  const vz = z.vz + dvz;
  const n = ((z.rz - z.rsz) * z.izt) / VT_25;
  return { is: z.izt * Math.exp(-(vz - z.izt * z.rsz) / (n * VT_25)), n, rs: z.rsz };
}

export function vfAt(p: DiodeParams, amps: number): number {
  const nvt = p.n * (p.vt ?? VT_25);
  return nvt * Math.log(1 + amps / p.is) + amps * p.rs;
}

export function ifAt(p: DiodeParams, volts: number): number {
  if (volts <= 0) return p.is * (Math.exp(volts / (p.n * (p.vt ?? VT_25))) - 1);
  let lo = 0;
  let hi = 100;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (vfAt(p, mid) > volts) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export type DiodeState = "ok" | "quemado";

/** Arriba de `tBurn` queda abierto: en los LED se corta el hilo de oro. */
export class DiodePart {
  type: DiodeType;
  reversed = false;
  tempC = AMBIENT_C;
  state: DiodeState = "ok";
  vfOffset = 0;
  vzOffset = 0;
  readonly bvId: string;
  /** `current` va de ánodo a cátodo; `brightness` vale 1 con 20 mA y la juntura a 25 °C. */
  current = 0;
  power = 0;
  brightness = 0;
  peak = 0;

  constructor(
    readonly id: string,
    type: DiodeType,
    private readonly rng: Rng,
  ) {
    this.bvId = `${id}:bv`;
    this.type = type;
    this.renew(type);
  }

  get model(): DiodeModel {
    return DIODE_MODELS[this.type];
  }

  renew(type: DiodeType = this.type): void {
    this.type = type;
    this.vfOffset = this.rng.gaussTrunc(this.model.vfSigma, 2);
    // Solo los zener sortean su Vz: un sorteo más en los otros diodos cambiaría los valores de los links.
    const z = this.model.zener;
    this.vzOffset = z ? this.rng.gaussTrunc(z.vzSigma, 2) : 0;
    this.tempC = AMBIENT_C;
    this.state = "ok";
    this.current = 0;
    this.power = 0;
    this.brightness = 0;
    this.peak = 0;
  }

  flip(): void {
    this.reversed = !this.reversed;
  }

  params(): DiodeParams {
    return diodeParams(this.model, this.vfOffset + this.model.tc * (this.tempC - AMBIENT_C));
  }

  breakdownParams(): DiodeParams | null {
    const z = this.model.zener;
    return z ? zenerParams(z, this.vzOffset + z.tcz * (this.tempC - AMBIENT_C)) : null;
  }

  step(amps: number, watts: number, dt: number): void {
    const m = this.model;
    if (this.state === "quemado") {
      this.current = 0;
      this.power = 0;
      this.brightness = 0;
      this.tempC += (AMBIENT_C - this.tempC) * (1 - Math.exp(-dt / m.tau));
      return;
    }
    this.current = amps;
    this.power = Math.max(0, watts);
    this.peak = Math.max(this.peak, Math.abs(amps)); // En un zener, la corriente de ruptura es inversa.
    const target = AMBIENT_C + this.power * m.rth;
    this.tempC = target + (this.tempC - target) * Math.exp(-dt / m.tau);
    // La eficiencia luminosa cae ≈ 0,5 %/°C con la temperatura de la juntura.
    const eff = Math.max(0.15, 1 - 0.005 * (this.tempC - AMBIENT_C));
    this.brightness = m.led ? (Math.max(0, amps) / 0.02) * eff : 0;
    if (this.tempC > m.tBurn) {
      this.state = "quemado";
      this.current = 0;
      this.brightness = 0;
    }
  }
}
