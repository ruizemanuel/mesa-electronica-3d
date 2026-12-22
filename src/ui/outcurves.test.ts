import { describe, expect, it } from "vitest";
import { OC_MAX_SERIES, ocChartSvg, ocJoins, ocSeries, type OcPoint } from "./outcurves";

const pt = (id: number, ib: number, vce: number, ic: number): OcPoint => ({ id, ib, vce, ic, from: `#${id}` });

describe("Curvas de salida en el cuaderno", () => {
  it("junta en una serie los puntos con la misma Ib (±10 %) y las ordena por Vce", () => {
    const pts = [pt(1, 20e-6, 5, 5e-3), pt(2, 10.2e-6, 3, 2.6e-3), pt(3, 21e-6, 1, 4.7e-3), pt(4, 30e-6, 6, 8e-3), pt(5, 9.8e-6, 7, 2.7e-3)];
    const s = ocSeries(pts);
    expect(s.map((x) => x.points.map((p) => p.id))).toEqual([[3, 1], [2, 5], [4]]);
    expect(s.map((x) => x.slot)).toEqual([0, 1, 2]);
    // La Ib de la serie es el promedio de sus puntos.
    expect(s[0].ib).toBeCloseTo(20.5e-6, 12);
    expect(s[1].ib).toBeCloseTo(10e-6, 12);
  });

  it("dice si un punto nuevo entra en una serie existente (para no pasar de tres curvas)", () => {
    const pts = [pt(1, 20e-6, 5, 5e-3), pt(2, 10e-6, 3, 2.6e-3), pt(3, 30e-6, 1, 4.7e-3)];
    expect(OC_MAX_SERIES).toBe(3);
    expect(ocJoins(pts, 21.5e-6)).toBe(true);
    expect(ocJoins(pts, 40e-6)).toBe(false);
    expect(ocJoins([], 40e-6)).toBe(false);
  });

  it("el gráfico rotula cada serie con su Ib y dibuja la curva del modelo solo si se pide", () => {
    const pts = [pt(1, 20e-6, 5, 5e-3), pt(2, 20e-6, 2, 4.8e-3)];
    const theory = (ib: number, vces: readonly number[]) => vces.map((v) => Math.min(1, v / 0.2) * 250 * ib);
    const svg = ocChartSvg(pts, null);
    expect(svg).toContain("Ib ≈ 20 µA");
    expect(svg).toContain("Vce (V)");
    expect(svg).not.toContain("stroke-dasharray");
    expect(ocChartSvg(pts, theory)).toContain("stroke-dasharray");
    expect(ocChartSvg([], null)).toContain("Todavía no hay puntos");
  });
});
