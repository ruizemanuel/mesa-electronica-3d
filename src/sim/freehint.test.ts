import { describe, expect, it } from "vitest";
import { CIRCUITS, type PartDef, type ResistorDef } from "./circuits";
import { addJumper, addPart, emptyFree, setGenClip, type FreeCircuit } from "./freebuild";
import { freeHint } from "./freehint";

const resistor = (id: string, a: string, b: string): ResistorDef => ({
  kind: "resistor",
  id,
  legs: { a, b },
  spec: { nominal: 1000, tolerance: 0.05, power: 0.25 },
  sample: 1,
});
const con = (...parts: PartDef[]): FreeCircuit => parts.reduce((fc, p) => addPart(fc, p), emptyFree(1));

describe("freeHint: riel suelto", () => {
  it("RT− con una pata y sin puente a la fuente: el texto del spec", () => {
    const fc = con(resistor("R1", "RT-:5", "5a"));
    expect(freeHint(fc.def)).toBe("RT− no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente.");
  });

  it("RB+ suelto: el mismo texto con el nombre de ese riel", () => {
    const fc = setGenClip(emptyFree(1), "neg", "RB+:5");
    expect(freeHint(fc.def)).toBe("RB+ no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente.");
  });

  it("con el puente que lo une a la fuente, la pista se va; un puente quitado no cuenta", () => {
    const fc = con(resistor("R1", "RT-:5", "5a"));
    const unido = addJumper(fc, "RT-:10", "RB-:10");
    expect(freeHint(unido.def)).toBeNull();
    const quitado = { ...unido.def, jumpers: unido.def.jumpers.map((j) => ({ ...j, present: false })) };
    expect(freeHint(quitado)).toMatch(/^RT− no está unido a nada/);
  });

  it("si los dos rieles están sueltos nombra el primero (RT−)", () => {
    const fc = addJumper(emptyFree(1), "RT-:3", "RB+:3");
    expect(freeHint(fc.def)).toMatch(/^RT− no está unido a nada/);
  });
});

describe("freeHint: pieza en corto", () => {
  it("una pieza de dos patas en la misma tira: el texto del spec con el nombre de la tira", () => {
    const fc = con(resistor("R1", "14a", "14c"));
    expect(freeHint(fc.def)).toBe("Las dos patas de R1 están en la tira 14a–e: las une el protoboard y R1 queda en corto.");
    expect(freeHint(con(resistor("R2", "20f", "20j")).def)).toBe("Las dos patas de R2 están en la tira 20f–j: las une el protoboard y R2 queda en corto.");
  });

  it("dos patas en el mismo riel: dice «el riel», no «la tira»", () => {
    const fc = con(resistor("R1", "RT+:3", "RT+:4"));
    expect(freeHint(fc.def)).toBe("Las dos patas de R1 están en el riel + superior: las une el protoboard y R1 queda en corto.");
  });

  it("TO-92 y pote: el texto aparte, que admite que a veces se busca", () => {
    const q = con({ kind: "bjt", id: "Q1", legs: { c: "14f", b: "14g", e: "16f" }, type: "BC547B", sample: 1 });
    expect(freeHint(q.def)).toBe("Dos patas de Q1 están en la tira 14f–j: el protoboard las une y quedan en corto. Si no lo buscabas, mové una.");
    const p = con({ kind: "pot", id: "P1", legs: { a: "20a", w: "20b", b: "22a" }, nominal: 10000, sample: 1 });
    expect(freeHint(p.def)).toBe("Dos patas de P1 están en la tira 20a–e: el protoboard las une y quedan en corto. Si no lo buscabas, mové una.");
  });

  it("con varias en corto nombra la primera", () => {
    const fc = con(resistor("R1", "14a", "14c"), resistor("R2", "20a", "20c"));
    expect(freeHint(fc.def)).toMatch(/^Las dos patas de R1 /);
  });

  it("el riel suelto va antes que la pieza en corto", () => {
    const fc = con(resistor("R1", "14a", "14c"), resistor("R2", "RT-:5", "5a"));
    expect(freeHint(fc.def)).toMatch(/^RT− no está unido a nada/);
  });
});

describe("freeHint: sin pistas", () => {
  it("un protoboard vacío, un circuito bien armado y los circuitos guía no tienen", () => {
    expect(freeHint(emptyFree(1).def)).toBeNull();
    const bien = addJumper(addJumper(con(resistor("R1", "5a", "9a")), "RT+:5", "5b"), "9b", "RB-:9");
    expect(freeHint(bien.def)).toBeNull();
    for (const c of CIRCUITS) expect(freeHint(c), c.id).toBeNull();
  });

  it("el texto sale sin HTML: lleva solo ids y nombres de tira", () => {
    const fc = con(resistor("R1", "14a", "14c"));
    expect(freeHint(fc.def)).not.toMatch(/[<>&"']/);
  });
});
