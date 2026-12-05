import type { Rng } from "./rng";

/**
 * Potenciómetro lineal: una pista resistiva entre las patas a y b, y el cursor (w) que la divide en dos
 * resistencias. El valor real de cada muestra está dentro del ±20 % típico de los potenciómetros de
 * carbón, y en los topes queda la resistencia residual de la hoja de datos (no un corto).
 */
export const POT_TOLERANCE = 0.2;
/** Valores de la serie de potenciómetros de 9 mm (Bourns PTV09, Alps RK09). */
export const POT_VALUES = [1e3, 2e3, 5e3, 10e3, 20e3, 50e3, 100e3, 250e3, 500e3, 1e6];
/** Resistencia residual en los topes: 0,5 % del valor, con un mínimo de 5 Ω. */
const residual = (r: number) => Math.max(5, 0.005 * r);

/** Resistencia entre la pata a y el cursor de una pista de `r` ohms con el cursor en `pos`. */
export function potAW(r: number, pos: number): number {
  return Math.min(r - residual(r), Math.max(residual(r), pos * r));
}

export class PotPart {
  /** Valor real de la pista (Ω) a 25 °C. */
  r25 = 0;
  /** Posición del cursor: 0 = junto a la pata a, 1 = junto a la pata b. */
  pos = 0.5;

  constructor(
    readonly id: string,
    public nominal: number,
    private readonly rng: Rng,
  ) {
    this.renew(nominal);
  }

  /** Coloca uno nuevo (otra muestra), opcionalmente de otro valor. Mantiene la posición del cursor. */
  renew(nominal: number = this.nominal): void {
    this.nominal = nominal;
    this.r25 = nominal * (1 + this.rng.gaussTrunc(POT_TOLERANCE / 2, 2));
  }

  /** Resistencia entre la pata a y el cursor, y entre el cursor y la pata b. */
  get rAW(): number {
    return potAW(this.r25, this.pos);
  }
  get rWB(): number {
    return this.r25 - this.rAW;
  }
}
