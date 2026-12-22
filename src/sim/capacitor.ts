import type { DiodeParams } from "./mna";
import { AMBIENT_C } from "./resistor";
import type { Rng } from "./rng";

export type CapKind = "ceramico" | "electrolitico";

export const CAP_VALUES = [
  1e-9, 2.2e-9, 4.7e-9, 10e-9, 22e-9, 47e-9, 100e-9, 220e-9, 470e-9, 1e-6, 2.2e-6, 4.7e-6, 10e-6, 22e-6, 47e-6, 100e-6, 220e-6,
  470e-6, 1000e-6,
];

export const kindOf = (farads: number): CapKind => (farads >= 0.999e-6 ? "electrolitico" : "ceramico");

export interface CapModel {
  kind: CapKind;
  /** X7R ±10 % (K) y electrolítico ±20 % (M). */
  tolerance: number;
  vMax: number;
  esr: number;
  dia: number;
  len: number;
  pitch: number;
  marking: string;
  rth: number;
}

/** Va en pF: 100 nF = 10·10⁴ pF → "104". */
export function ceramicCode(farads: number): string {
  const pf = Math.round(farads * 1e12);
  const exp = Math.max(0, Math.floor(Math.log10(pf)) - 1);
  const mant = Math.round(pf / 10 ** exp);
  return `${mant}${exp}`;
}

/** Como se nombran en la práctica: los electrolíticos van en µF, también el de 1000. */
export function formatCap(f: number): string {
  const [v, u] = f >= 0.999e-6 ? [f * 1e6, "µF"] : f >= 0.999e-9 ? [f * 1e9, "nF"] : [f * 1e12, "pF"];
  return `${Number(v.toPrecision(3)).toString().replace(".", ",")} ${u}`;
}

/** ESR = tan δ / (ωC) a 1 kHz, con tan δ ≈ 0,14. La lata es la típica de 25 V (de 16 V la de 1000 µF). */
export function capModel(farads: number): CapModel {
  if (kindOf(farads) === "ceramico") {
    return { kind: "ceramico", tolerance: 0.1, vMax: 50, esr: 0, dia: farads > 150e-9 ? 6.5 : 5, len: 2.6, pitch: 5.08, marking: ceramicCode(farads), rth: 400 };
  }
  const uf = farads * 1e6;
  const [dia, len] = uf <= 22 ? [5, 11] : uf <= 100 ? [6.3, 11] : uf <= 220 ? [8, 11.5] : uf <= 470 ? [10, 12.5] : [10, 16];
  const vMax = uf >= 1000 ? 16 : 25;
  const esr = Math.min(3, Math.max(0.03, 0.14 / (2 * Math.PI * 1000 * farads)));
  const pitch = dia <= 5 ? 2.0 : dia <= 6.3 ? 2.5 : dia <= 8 ? 3.5 : 5.0;
  // Convección natural: h ≈ 12 W/m²·K sobre el costado y las tapas.
  const area = (Math.PI * dia * len + (Math.PI * dia * dia) / 2) * 1e-6;
  return { kind: "electrolitico", tolerance: 0.2, vMax, esr, dia, len, pitch, marking: `${Number(uf.toPrecision(3))}µF ${vMax}V`, rth: 1 / (12 * area) };
}

/**
 * Polarizado al revés, el óxido del ánodo conduce como un diodo con el ánodo en la pata −: ≈ 3 µA de fuga al
 * derecho (su corriente de saturación) y ≈ 1 mA con 1,5 V al revés, que crece rápido de ahí en adelante.
 */
export const REVERSE_LEAK: DiodeParams = { is: 3e-6, n: 10, rs: 2 };

export type CapCondition = "ok" | "inflado";

/**
 * Arriba de 125 °C se infla, abre la válvula del techo y queda abierto. Hace falta una fuente que entregue
 * corriente: con los 50 Ω del generador solo se entibia.
 */
export class CapacitorPart {
  nominal = 0;
  farads = 0;
  model!: CapModel;
  reversed = false;
  tempC = AMBIENT_C;
  state: CapCondition = "ok";
  /** De la pata + a la −, según cómo quedó puesto. */
  volts = 0;
  readonly tau = 10;

  constructor(
    readonly id: string,
    nominal: number,
    private readonly rng: Rng,
  ) {
    this.renew(nominal);
  }

  get kind(): CapKind {
    return this.model.kind;
  }
  get polarized(): boolean {
    return this.model.kind === "electrolitico";
  }

  renew(nominal: number = this.nominal): void {
    this.nominal = nominal;
    this.model = capModel(nominal);
    this.farads = nominal * (1 + this.rng.gaussTrunc(this.model.tolerance / 2.2, 2));
    this.tempC = AMBIENT_C;
    this.state = "ok";
    this.volts = 0;
    if (!this.polarized) this.reversed = false;
  }

  flip(): void {
    if (this.polarized) this.reversed = !this.reversed;
  }

  step(watts: number, dt: number): boolean {
    if (this.state === "inflado") {
      this.tempC += (AMBIENT_C - this.tempC) * (1 - Math.exp(-dt / this.tau));
      return false;
    }
    const target = AMBIENT_C + Math.max(0, watts) * this.model.rth;
    this.tempC = target + (this.tempC - target) * Math.exp(-dt / this.tau);
    if (this.tempC > 125) {
      this.state = "inflado";
      return true;
    }
    return false;
  }
}
