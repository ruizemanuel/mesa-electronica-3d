import { describe, expect, it } from "vitest";
import { DIODE_TYPES } from "../sim/diode";
import { diodeLabel, diodeOptionLabel } from "./ivcurve";

describe("Nombres de los diodos en el panel", () => {
  it("en modo ejercicio el zener no muestra su tensión ni su código (BZX79-C5V1 dice 5,1 V)", () => {
    expect(diodeLabel("BZX79-C5V1", true)).not.toMatch(/5[,.]1|5V1|BZX/);
    expect(diodeLabel("BZX79-C5V1", true)).toMatch(/Zener/);
    expect(diodeLabel("BZX79-C5V1", false)).toBe("Zener 5,1 V");
    expect(diodeLabel("led-rojo", true)).toBe("LED rojo");
  });

  it("el selector de tipo nombra el encapsulado de cada uno: LED de 5 mm, zener de vidrio", () => {
    expect(diodeOptionLabel("led-verde")).toBe("LED verde 5 mm");
    expect(diodeOptionLabel("1N4007")).toBe("1N4007 (rectificador)");
    expect(diodeOptionLabel("BZX79-C5V1")).not.toMatch(/5 mm/);
    for (const t of DIODE_TYPES) expect(diodeOptionLabel(t).length).toBeGreaterThan(0);
  });
});
