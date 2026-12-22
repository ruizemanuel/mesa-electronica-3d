import type { Rng } from "./rng";

/** Típica de los potenciómetros de carbón. */
export const POT_TOLERANCE = 0.2;
/** Serie de 16 mm (WH148, Alpha RV16). */
export const POT_VALUES = [1e3, 2e3, 5e3, 10e3, 20e3, 50e3, 100e3, 250e3, 500e3, 1e6];
/** En los topes queda la resistencia residual de la hoja de datos, no un corto. */
const residual = (r: number) => Math.max(5, 0.005 * r);

export function potAW(r: number, pos: number): number {
  return Math.min(r - residual(r), Math.max(residual(r), pos * r));
}

export class PotPart {
  r25 = 0;
  /** 0 es junto a la pata a y 1 junto a la b. */
  pos = 0.5;

  constructor(
    readonly id: string,
    public nominal: number,
    private readonly rng: Rng,
  ) {
    this.renew(nominal);
  }

  renew(nominal: number = this.nominal): void {
    this.nominal = nominal;
    this.r25 = nominal * (1 + this.rng.gaussTrunc(POT_TOLERANCE / 2, 2));
  }

  get rAW(): number {
    return potAW(this.r25, this.pos);
  }
  get rWB(): number {
    return this.r25 - this.rAW;
  }
}
