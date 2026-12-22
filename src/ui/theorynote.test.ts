import { describe, expect, it } from "vitest";
import type { Bench } from "../sim/bench";
import { BodeCard } from "./bodecard";
import { theoryNote } from "./theorynote";

describe("theoryNote: la nota de la línea teórica", () => {
  it("nombra el control «Ver valores teóricos» solo cuando está en la página", () => {
    expect(theoryNote(false, "el modelo nominal del componente")).toBe("La línea punteada (con «Ver valores teóricos») es el modelo nominal del componente.");
    expect(theoryNote(true, "el modelo nominal del componente")).toBe("");
  });

  it("la tarjeta de Bode tampoco lo nombra con los valores tapados", () => {
    expect(new BodeCard({} as Bench).html(true)).not.toContain("Ver valores teóricos");
    expect(new BodeCard({} as Bench).html(false)).toContain("La línea punteada (con «Ver valores teóricos») es la del filtro con los valores nominales.");
  });
});
