import { describe, expect, it } from "vitest";
import { Bench } from "../sim/bench";
import { CIRCUITS, type BjtDef, type PartDef, type ResistorDef } from "../sim/circuits";
import { FREE_ID, SHARED_ID, addPart, emptyFree, freeFromGuided, removeItem, replacePart, setPartValue } from "../sim/freebuild";
import { binDefaultLabel, freeSectionHtml, jumpersHtml, removeButtonHtml, showsOutputCurves, type FreeInfo } from "./freepanel";

/** Lo contrario de `esc`: lo que el navegador lee de un atributo o de un textarea escapado. */
const unesc = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
/** El valor del atributo `value="…"` del campo de título, tal cual está escrito en el HTML. */
const titleAttr = (html: string): string => /<input id="freeTitle"[^>]*? value="([^"]*)"/.exec(html)![1];
/** El contenido del textarea de las consignas, hasta el primer cierre. */
const tasksBody = (html: string): string => /<textarea id="freeTasks"[^>]*>([\s\S]*?)<\/textarea>/.exec(html)![1];

const info = (title: string, tasks: string[]): FreeInfo => ({ title, tasks, hidden: false, shareUrl: "", editUrl: "" });

describe("freeSectionHtml: el texto del autor no rompe el HTML", () => {
  const HOSTILE_TITLE = `"><img src=x onerror="window.__pwn=1"> <script>alert(1)</script> & 'comillas' "dobles" 🔌 ñandú`;
  const HOSTILE_TASKS = [`</textarea><script>alert(2)</script><b>x</b>`, `<img src=x onerror=window.__pwn=2> & "uno" 'dos' 🔌`, `Medí la tensión sobre R1.`];
  const html = freeSectionHtml(info(HOSTILE_TITLE, HOSTILE_TASKS));

  it("el título queda dentro del atributo value: no lo cierra ni abre etiquetas", () => {
    // lo que el navegador lee del atributo es el título completo, igual que lo escribió el autor
    expect(unesc(titleAttr(html))).toBe(HOSTILE_TITLE);
    // y el atributo no tiene una comilla o un «<» sin escapar (así no hay forma de salir de él)
    expect(titleAttr(html)).not.toMatch(/["<>']/);
  });

  it("las consignas quedan dentro del textarea: un «</textarea>» del autor no lo cierra", () => {
    const body = tasksBody(html);
    expect(unesc(body)).toBe(HOSTILE_TASKS.join("\n"));
    expect(body).not.toMatch(/[<>]/);
    // el único cierre de textarea de toda la sección es el del propio campo
    expect(html.match(/<\/textarea>/g)).toHaveLength(1);
  });

  it("no aparece ninguna etiqueta del autor fuera de su campo", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<b>x<\/b>/);
    // las etiquetas que sí hay son las de la sección: los botones y el resto de la estructura siguen enteros
    for (const id of ["freeShare", "freeUndo", "freeClear", "freeHidden", "freeLinks", "freeShareUrl", "freeEditUrl"]) expect(html).toContain(`id="${id}"`);
    expect(html.match(/<textarea/g)).toHaveLength(1);
    expect(html.match(/<input id="freeTitle"/g)).toHaveLength(1);
  });

  it("un título o unas consignas inocentes pasan sin cambios, y un título vacío deja el campo vacío", () => {
    const plain = freeSectionHtml(info("Divisor con LED", ["Medí V.", "Calculá I."]));
    expect(titleAttr(plain)).toBe("Divisor con LED");
    expect(tasksBody(plain)).toBe("Medí V.\nCalculá I.");
    expect(titleAttr(freeSectionHtml(info("", [])))).toBe("");
    expect(tasksBody(freeSectionHtml(info("", [])))).toBe("");
  });
});

const bjt = (id: string, type: BjtDef["type"] = "BC547B"): BjtDef => ({ kind: "bjt", id, legs: { c: "14f", b: "15f", e: "16f" }, type, sample: 1 });
const diodo = (): PartDef => ({ kind: "diode", id: "D1", legs: { a: "20a", k: "22a" }, type: "1N4007", sample: 1 });
const resistor = (): ResistorDef => ({ kind: "resistor", id: "R1", legs: { a: "5a", b: "8a" }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample: 1 });

describe("showsOutputCurves: la tarjeta «Curvas de salida» del cuaderno", () => {
  it("en el armado libre aparece cuando hay al menos un transistor, y solo entonces", () => {
    const vacio = emptyFree(1);
    expect(showsOutputCurves(vacio.def)).toBe(false);
    expect(showsOutputCurves(addPart(vacio, resistor()).def)).toBe(false);
    expect(showsOutputCurves(addPart(vacio, diodo()).def)).toBe(false);
    expect(showsOutputCurves(addPart(vacio, bjt("Q1")).def)).toBe(true);
  });

  it("agregar, quitar y reemplazar el transistor la prende, la apaga y la deja prendida", () => {
    let fc = addPart(emptyFree(1), resistor());
    expect(showsOutputCurves(fc.def)).toBe(false);
    fc = addPart(fc, bjt("Q1"));
    expect(showsOutputCurves(fc.def)).toBe(true);
    // otra muestra del lote, y otro tipo en los mismos agujeros: sigue habiendo un transistor
    fc = replacePart(fc, "Q1");
    expect(showsOutputCurves(fc.def)).toBe(true);
    fc = setPartValue(fc, "Q1", { type: "2N2222A" });
    expect(showsOutputCurves(fc.def)).toBe(true);
    // con dos, quitar uno la deja; quitar el último la apaga
    fc = addPart(fc, { ...bjt("Q2"), legs: { c: "24f", b: "25f", e: "26f" } });
    fc = removeItem(fc, "Q1");
    expect(showsOutputCurves(fc.def)).toBe(true);
    fc = removeItem(fc, "Q2");
    expect(showsOutputCurves(fc.def)).toBe(false);
  });

  it("el práctico compartido, que es un circuito libre abierto desde un link, la lleva igual", () => {
    const fc = addPart(emptyFree(1), bjt("Q1"));
    expect(showsOutputCurves({ ...fc.def, id: SHARED_ID })).toBe(true);
    expect(showsOutputCurves({ ...emptyFree(1).def, id: SHARED_ID })).toBe(false);
    expect(fc.def.id).toBe(FREE_ID);
  });

  it("en los circuitos guiados sigue mandando el análisis: solo el de las curvas, tenga o no transistor", () => {
    for (const c of CIRCUITS) expect(showsOutputCurves(c), c.id).toBe(c.analysis === "curves");
    // el guiado de las curvas tiene transistor; que lo tenga otro guiado sin ese análisis no la prende
    expect(CIRCUITS.some((c) => c.analysis === "curves")).toBe(true);
    expect(CIRCUITS.some((c) => c.analysis !== "curves" && c.parts.some((p) => p.kind === "bjt"))).toBe(true);
  });
});

describe("binDefaultLabel: el cartel de cada compartimento sale de la pieza que da", () => {
  it("dice los valores con que sale la pieza (los de defaultPart)", () => {
    expect(binDefaultLabel("resistor")).toBe("1 kΩ ±5 % · ¼ W");
    expect(binDefaultLabel("led")).toBe("LED rojo de 5 mm");
    expect(binDefaultLabel("diode")).toBe("1N4007 (después puede pasar a zener)");
    expect(binDefaultLabel("capacitor")).toBe("100 nF cerámico");
    expect(binDefaultLabel("bjt")).toBe("BC547B · NPN TO-92");
    expect(binDefaultLabel("pot")).toBe("10 kΩ lineal");
    expect(binDefaultLabel("jumper")).toBe("cable puente");
  });
});

describe("jumpersHtml: los puentes en la sección «Componentes»", () => {
  const bench = new Bench();
  bench.loadCircuit("pote");
  const jumpers = freeFromGuided(bench, 1).def.jumpers;

  it("el botón «Quitar» es el mismo de las piezas", () => {
    expect(removeButtonHtml("J1")).toBe(` <button class="ghost small" data-remove aria-label="Quitar J1 del protoboard" title="Sacar J1 del protoboard (Ctrl+Z la trae)">Quitar</button>`);
  });

  it("en el armado libre cada puente se quita o se pone, y además se saca del protoboard", () => {
    const html = jumpersHtml(jumpers, true);
    expect(jumpers.length).toBeGreaterThan(0);
    for (const { id } of jumpers) {
      expect(html).toContain(`data-jumper="${id}"`);
      expect(html).toContain(`data-jrow="${id}"`);
      expect(html).toContain(`aria-label="Quitar ${id} del protoboard"`);
    }
  });

  it("fuera del armado libre no se sacan", () => {
    const html = jumpersHtml(jumpers, false);
    for (const { id } of jumpers) expect(html).toContain(`data-jumper="${id}"`);
    expect(html).not.toContain("data-remove");
  });
});
