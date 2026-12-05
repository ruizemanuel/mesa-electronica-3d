import { describe, expect, it } from "vitest";
import { bodeChartSvg, freqTicks } from "./bode";

describe("Gráfico de Bode", () => {
  it("marcas del eje de frecuencia: décadas con nombre y 2 y 5 de cada década sin nombre", () => {
    const t = freqTicks(100, 20000);
    expect(t.filter((x) => x.label).map((x) => [x.f, x.label])).toEqual([
      [100, "100"],
      [1000, "1 k"],
      [10000, "10 k"],
    ]);
    expect(t.filter((x) => !x.label).map((x) => x.f)).toEqual([200, 500, 2000, 5000, 20000]);
  });

  it("dibuja un marcador por punto en cada panel y la curva teórica solo si se la pasa", () => {
    const pts = [
      { f: 500, db: -1, deg: -18 },
      { f: 3000, db: -7, deg: -63 },
      { f: 20000, db: -22, deg: null },
    ];
    const svg = bodeChartSvg(pts, null);
    expect(svg).toContain('role="img"');
    // tres en dB y dos en fase (el último no tiene fase)
    expect(svg.match(/class="bd-pt"/g)).toHaveLength(5);
    expect(svg).not.toContain("bd-theory");
    const withTheory = bodeChartSvg(pts, [
      { f: 100, db: 0, deg: -3 },
      { f: 20000, db: -22, deg: -85 },
    ]);
    expect(withTheory.match(/class="bd-theory"/g)).toHaveLength(2);
    expect(bodeChartSvg([], null)).toContain("Todavía no hay puntos");
  });
});
