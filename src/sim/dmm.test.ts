import { describe, expect, it } from "vitest";
import { Multimeter, RANGES, accuracyOf, autoRanges, type Dial } from "./dmm";
import { Rng } from "./rng";

/** Lectura del multímetro para un valor verdadero `x` (como si integrara una ventana de 1 s). */
function read(d: Multimeter, x: number): number | null {
  d.updateFrom(1, { duration: 1, vMean: x, vAcRms: x, iMa: x, iA: x }, true);
  return d.display.value;
}

describe("Multímetro: especificación", () => {
  it("el autorango elige el rango más chico en el que entra (y el siguiente cerca del fondo)", () => {
    expect(autoRanges("VDC", 4.703).map((r) => r.fs)).toEqual([6]);
    expect(autoRanges("VDC", 5.7).map((r) => r.fs)).toEqual([6, 60]);
    expect(autoRanges("VDC", 12.3).map((r) => r.fs)).toEqual([60]);
    expect(autoRanges("mA", 0.0089).map((r) => r.fs)).toEqual([0.06]);
    expect(autoRanges("OHM", 2200).map((r) => r.fs)).toEqual([6e3]);
    // ±(0,5 % + 2 díg.) en el rango de 6 V: 0,5 % de 4,703 V + 2 mV
    expect(accuracyOf(RANGES.VDC[0], 4.703)).toBeCloseTo(0.025515, 9);
    // ±(0,8 % + 3 díg.) en 60 mA: 0,8 % de 8,9 mA + 3 × 10 µA
    expect(accuracyOf(RANGES.mA[0], 0.0089)).toBeCloseTo(0.0001012, 9);
  });

  it("toda lectura queda dentro de ±(% + dígitos) del rango, con cualquier calibración y ruido", () => {
    const rng = new Rng(99);
    const dials: Exclude<Dial, "OFF">[] = ["VDC", "VAC", "mA", "OHM"];
    let worst = 0;
    for (let cal = 1; cal <= 400; cal++) {
      for (const dial of dials) {
        const d = new Multimeter(new Rng(cal * 7 + 1), cal);
        RANGES[dial].forEach((r, i) => {
          for (let k = 0; k < 40; k++) {
            // sobre todo lecturas chicas (40 a 700 cuentas), donde pesan los dígitos
            const counts = k < 36 ? rng.uniform(40, 700) : rng.uniform(700, 0.98 * r.maxCounts);
            const x = counts * r.res;
            if (i > 0 && x <= RANGES[dial][i - 1].maxCounts * RANGES[dial][i - 1].res) continue; // lo mostraría el rango anterior
            d.setDial("OFF");
            d.setDial(dial); // la llave recién girada arranca desde el rango más chico
            const v = read(d, x);
            if (v === null) continue;
            const tol = accuracyOf(d.display.range!, x);
            worst = Math.max(worst, Math.abs(v - x) / tol);
            expect(Math.abs(v - x)).toBeLessThanOrEqual(tol * (1 + 1e-9));
          }
        });
      }
    }
    // el error usa buena parte del margen: no es un instrumento ideal (con la calibración anterior llegaba a 1,11)
    expect(worst).toBeGreaterThan(0.6);
  });
});
