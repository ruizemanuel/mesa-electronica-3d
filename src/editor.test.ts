import { describe, expect, it, vi } from "vitest";
import { Editor, type EditorHost } from "./editor";
import type { Breadboard3D } from "./scene/breadboard3d";
import type { Tray3D } from "./scene/tray3d";
import { Bench } from "./sim/bench";
import type { PartDef } from "./sim/circuits";
import { addPart, emptyFree } from "./sim/freebuild";

/** Editor sobre un banco de verdad (la simulación es pura) con la escena y los avisos de mentira. */
function setup() {
  const bench = new Bench();
  const bb = { build: vi.fn(), showGhost: vi.fn(), showMarker: vi.fn() };
  const tray = { setVisible: vi.fn(), setHighlight: vi.fn() };
  const toast = vi.fn();
  const changed = vi.fn();
  const host: EditorHost = { bench, bb: bb as unknown as Breadboard3D, tray: tray as unknown as Tray3D, toast, changed, hidden: () => false };
  const ed = new Editor(host);
  ed.start(emptyFree(1234));
  return { ed, bench, bb, tray, toast, changed };
}
type Ed = ReturnType<typeof setup>["ed"];
const part = (ed: Ed, id: string): PartDef | undefined => ed.fc!.def.parts.find((p) => p.id === id);
/** Toma una pieza de la bandeja y la clava, un clic por agujero. */
function put(ed: Ed, bin: Parameters<Ed["pickBin"]>[0], ...holes: string[]): void {
  ed.pickBin(bin);
  for (const h of holes) ed.click(h);
}

describe("Editor: entrar y salir", () => {
  it("start arma el circuito en el banco, muestra la bandeja y avisa; stop la oculta y conserva el circuito", () => {
    const { ed, bench, tray, changed } = setup();
    expect(ed.active).toBe(true);
    expect(bench.circuit).toBe(ed.fc!.def);
    expect(tray.setVisible).toHaveBeenLastCalledWith(true);
    expect(changed).toHaveBeenLastCalledWith(ed.fc);
    put(ed, "resistor", "5a", "9a");
    ed.stop();
    expect(ed.active).toBe(false);
    expect(tray.setVisible).toHaveBeenLastCalledWith(false);
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
  });

  it("volver al mismo circuito conserva el deshacer; uno distinto lo empieza de cero", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.stop();
    ed.start(ed.fc!);
    expect(ed.undoDepth).toBe(1);
    ed.start(emptyFree(99));
    expect(ed.undoDepth).toBe(0);
  });
});

describe("Editor: colocar", () => {
  it("diodo y LED: el primer clic es el ánodo y el cartel lo dice", () => {
    const { ed, bench } = setup();
    ed.pickBin("led");
    expect(ed.label("10e")).toContain("Clic: ánodo de LED1");
    ed.click("10e");
    expect(ed.label("13e")).toContain("Clic: cátodo de LED1");
    ed.click("13e");
    expect(part(ed, "LED1")).toMatchObject({ kind: "diode", type: "led-rojo", legs: { a: "10e", k: "13e" } });
    expect(bench.diodes.has("LED1")).toBe(true);
    expect(ed.hold).toBeNull();
    put(ed, "diode", "20d", "16d");
    expect(part(ed, "D1")).toMatchObject({ kind: "diode", type: "1N4007", legs: { a: "20d", k: "16d" } });
  });

  it("el TO-92 va en tres columnas seguidas y el pote en salteadas, con un solo clic", () => {
    const { ed, bench } = setup();
    put(ed, "bjt", "10f");
    expect(part(ed, "Q1")).toMatchObject({ kind: "bjt", type: "BC547B", legs: { c: "10f", b: "11f", e: "12f" } });
    put(ed, "pot", "20j");
    expect(part(ed, "P1")).toMatchObject({ kind: "pot", legs: { a: "20j", w: "22j", b: "24j" } });
    expect(bench.bjts.has("Q1") && bench.pots.has("P1")).toBe(true);
  });

  it("mover un pote conserva su orientación", () => {
    const { ed } = setup();
    put(ed, "pot", "20j");
    ed.pickPlaced("P1");
    ed.click("5f");
    expect(part(ed, "P1")?.legs).toEqual({ a: "5f", w: "7f", b: "9f" });
    // uno girado (la pata a en la columna mayor), como el que puede traer un link: sigue girado
    ed.start(addPart(emptyFree(1234), { kind: "pot", id: "P1", legs: { a: "24j", w: "22j", b: "20j" }, nominal: 10e3, pos: 0.5 }));
    ed.pickPlaced("P1");
    ed.click("5f");
    expect(part(ed, "P1")?.legs).toEqual({ a: "9f", w: "7f", b: "5f" });
  });

  it("con un pote en la mano, desde la columna 27 la pata b queda fuera del protoboard", () => {
    const { ed, toast } = setup();
    ed.pickBin("pot");
    expect(ed.label("27j")).toContain("Fuera del protoboard");
    ed.click("27j");
    expect(ed.fc!.def.parts).toHaveLength(0);
    expect(toast).toHaveBeenLastCalledWith("Fuera del protoboard.", "bad");
    expect(ed.label("26j")).toContain("Clic: P1 con los extremos en 26j y 30j y el cursor en 28j");
  });

  it("el fantasma de un TO-92 lleva siempre sus tres agujeros", () => {
    const { ed, bb } = setup();
    ed.pickBin("bjt");
    ed.hover("5f");
    expect(bb.showGhost).toHaveBeenLastCalledWith({ bin: "bjt", holes: ["5f", "6f", "7f"], ok: true });
  });

  it("un puente llega a 15 agujeros; un resistor a la misma distancia se rechaza", () => {
    const { ed, toast } = setup();
    put(ed, "jumper", "1a", "16a");
    expect(ed.fc!.def.jumpers).toEqual([expect.objectContaining({ id: "J1", a: "1a", b: "16a" })]);
    put(ed, "resistor", "1c", "16c");
    expect(toast).toHaveBeenLastCalledWith("Demasiado largo: las patas no llegan (máx. 10 agujeros).", "bad");
    expect(part(ed, "R1")).toBeUndefined();
    expect(ed.hold).toEqual({ kind: "bin", bin: "resistor", first: "1c" });
  });

  it("una colocación rechazada avisa con el mensaje de la validación y la pieza sigue en la mano", () => {
    const { ed, toast } = setup();
    put(ed, "resistor", "5a", "9a");
    put(ed, "resistor", "9a");
    expect(toast).toHaveBeenLastCalledWith("El agujero 9a ya está ocupado por R1.", "bad");
    expect(ed.hold).toEqual({ kind: "bin", bin: "resistor", first: null });
    // la carcasa del pote tapa los agujeros de la fila j entre sus patas: con las patas en 14j, 16j y 18j, la 15j
    put(ed, "resistor", "15j", "20j");
    put(ed, "pot", "14j");
    expect(toast).toHaveBeenLastCalledWith("El agujero 15j ya está ocupado por R2.", "bad");
    expect(ed.hold).toEqual({ kind: "bin", bin: "pot", first: null });
    ed.cancel();
    put(ed, "bjt", "29f");
    expect(toast).toHaveBeenLastCalledWith("Fuera del protoboard.", "bad");
    expect(ed.fc!.def.parts.map((p) => p.id)).toEqual(["R1", "R2"]);
  });

  it("el cartel de un agujero ocupado da el motivo en vez de la acción", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickBin("led");
    const html = ed.label("5a");
    expect(html).toContain("El agujero 5a ya está ocupado por R1.");
    expect(html).not.toContain("Clic: ánodo");
  });

  it("hover no recalcula ni rearma el fantasma mientras el agujero no cambie", () => {
    const { ed, bb } = setup();
    ed.pickBin("resistor");
    bb.showGhost.mockClear();
    ed.hover("5a");
    ed.hover("5a");
    ed.label("5a");
    expect(bb.showGhost).toHaveBeenCalledTimes(1);
    ed.hover("6a");
    expect(bb.showGhost).toHaveBeenCalledTimes(2);
  });
});

describe("Editor: mover, descartar y deshacer", () => {
  it("mover y soltar apila una sola entrada y la pieza es la misma (mismos valores reales)", () => {
    const { ed, bench } = setup();
    put(ed, "resistor", "5a", "9a");
    const r1 = bench.parts.get("R1");
    expect(ed.undoDepth).toBe(1);
    ed.pickPlaced("R1");
    expect(part(ed, "R1")).toBeUndefined();
    expect(bench.parts.has("R1")).toBe(false);
    expect(ed.undoDepth).toBe(1);
    ed.click("5c");
    ed.click("9c");
    expect(part(ed, "R1")?.legs).toEqual({ a: "5c", b: "9c" });
    expect(bench.parts.get("R1")).toBe(r1);
    expect(ed.undoDepth).toBe(2);
    ed.undo();
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    ed.undo();
    expect(ed.fc!.def.parts).toEqual([]);
  });

  it("mover y cancelar no apila nada y la deja donde estaba", () => {
    const { ed, bench } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickPlaced("R1");
    ed.click("5c");
    ed.cancel();
    expect(ed.hold).toBeNull();
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    expect(bench.parts.has("R1")).toBe(true);
    expect(ed.undoDepth).toBe(1);
  });

  it("descartar mientras se mueve y deshacer la trae de vuelta", () => {
    const { ed, bench } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickPlaced("R1");
    ed.discard();
    expect(part(ed, "R1")).toBeUndefined();
    expect(bench.parts.has("R1")).toBe(false);
    ed.undo();
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    expect(bench.parts.has("R1")).toBe(true);
  });

  it("Ctrl+Z con una pieza tomada de la mesa solo la devuelve a su lugar", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.setValue("R1", { nominal: 2200 });
    ed.pickPlaced("R1");
    ed.undo();
    expect(ed.hold).toBeNull();
    expect(part(ed, "R1")).toMatchObject({ legs: { a: "5a", b: "9a" }, spec: { nominal: 2200 } });
    expect(ed.undoDepth).toBe(2);
  });

  it("con una pieza de la bandeja a medio clavar, deshacer que ocupa su primera pata la deja sin clavar (no queda trabada)", () => {
    const { ed, toast } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.remove("R1"); // 5a queda libre
    ed.pickBin("resistor");
    ed.click("5a"); // primera pata en 5a
    expect(ed.hold).toMatchObject({ kind: "bin", first: "5a" });
    ed.undo(); // vuelve R1, con una pata en 5a
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    expect(ed.hold).toMatchObject({ kind: "bin", bin: "resistor", first: null });
    // los clics siguientes clavan la pieza nueva desde cero, sin el aviso de 5a ocupado
    toast.mockClear();
    ed.click("12a");
    ed.click("15a");
    expect(toast).not.toHaveBeenCalled();
    expect(part(ed, "R2")?.legs).toEqual({ a: "12a", b: "15a" });
  });

  it("una edición que deja libre la primera pata clavada la conserva", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickBin("led");
    ed.click("20c");
    ed.setValue("R1", { nominal: 2200 }); // edición desde el panel con la pata en la mano
    expect(ed.hold).toMatchObject({ kind: "bin", bin: "led", first: "20c" });
    ed.click("23c");
    expect(part(ed, "LED1")?.legs).toEqual({ a: "20c", k: "23c" });
  });

  it("tomar otra cosa con algo en la mano primero devuelve lo que se tenía", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    put(ed, "resistor", "5c", "9c");
    ed.pickPlaced("R1");
    ed.pickPlaced("R2");
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    expect(part(ed, "R2")).toBeUndefined();
    expect(ed.hold).toMatchObject({ kind: "move", id: "R2" });
    ed.pickBin("led");
    expect(part(ed, "R2")?.legs).toEqual({ a: "5c", b: "9c" });
    expect(ed.undoDepth).toBe(2);
  });

  it("un TO-92 dado vuelta conserva su orientación al moverlo", () => {
    const { ed } = setup();
    put(ed, "bjt", "10f");
    ed.flip("Q1");
    expect(part(ed, "Q1")?.legs).toEqual({ c: "12f", b: "11f", e: "10f" });
    ed.pickPlaced("Q1");
    ed.click("20c");
    expect(part(ed, "Q1")?.legs).toEqual({ c: "22c", b: "21c", e: "20c" });
  });

  it("un puente movido conserva su id y su lugar en la lista", () => {
    const { ed } = setup();
    put(ed, "jumper", "1a", "4a");
    put(ed, "jumper", "1j", "4j");
    ed.pickPlaced("J1");
    ed.click("10a");
    ed.click("RT+:10");
    expect(ed.fc!.def.jumpers.map((j) => [j.id, j.a, j.b])).toEqual([
      ["J1", "10a", "RT+:10"],
      ["J2", "1j", "4j"],
    ]);
  });

  it("un puente quitado (desde el panel) vuelve quitado si se lo toma y se cancela", () => {
    const { ed, bench } = setup();
    put(ed, "jumper", "1a", "4a");
    bench.jumperPresent.set("J1", false);
    ed.pickPlaced("J1");
    ed.cancel();
    expect(bench.jumperPresent.get("J1")).toBe(false);
  });

  it("deshacer recuerda las últimas 50 ediciones", () => {
    const { ed } = setup();
    const holes: string[] = [];
    for (const row of "abcd") for (let col = 1; col <= 30; col++) holes.push(`${col}${row}`);
    for (let k = 0; k < 55; k++) put(ed, "jumper", holes[2 * k], holes[2 * k + 1]);
    expect(ed.fc!.def.jumpers).toHaveLength(55);
    expect(ed.undoDepth).toBe(50);
    for (let k = 0; k < 60; k++) ed.undo();
    expect(ed.fc!.def.jumpers).toHaveLength(5);
  });

  it("un setValue que no cambia nada no apila ni reconstruye", () => {
    const { ed, bb } = setup();
    put(ed, "resistor", "5a", "9a");
    const fc = ed.fc;
    const builds = bb.build.mock.calls.length;
    ed.setValue("R1", { nominal: 1000 });
    expect(ed.fc).toBe(fc);
    expect(ed.undoDepth).toBe(1);
    expect(bb.build).toHaveBeenCalledTimes(builds);
    ed.setValue("R1", { nominal: 2200 });
    expect(part(ed, "R1")).toMatchObject({ spec: { nominal: 2200 } });
    expect(ed.undoDepth).toBe(2);
  });

  it("dar vuelta, reemplazar y quitar son ediciones que se deshacen", () => {
    const { ed } = setup();
    put(ed, "led", "10e", "13e");
    const sample = part(ed, "LED1")!.sample;
    ed.flip("LED1");
    expect(part(ed, "LED1")?.legs).toEqual({ a: "13e", k: "10e" });
    ed.replace("LED1");
    expect(part(ed, "LED1")!.sample).not.toBe(sample);
    ed.remove("LED1");
    expect(part(ed, "LED1")).toBeUndefined();
    expect(ed.undoDepth).toBe(4);
    ed.undo();
    ed.undo();
    expect(part(ed, "LED1")).toMatchObject({ legs: { a: "13e", k: "10e" }, sample });
  });
});

describe("Editor: pinzas del generador", () => {
  it("en un agujero ocupado avisa y la pinza sigue en la mano; en uno libre se clava", () => {
    const { ed, toast } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickGen("pos");
    ed.click("5a");
    expect(toast).toHaveBeenLastCalledWith("El agujero 5a ya está ocupado por R1.", "bad");
    expect(ed.hold).toMatchObject({ kind: "gen", which: "pos" });
    expect(ed.fc!.def.gen?.pos).toBeUndefined();
    ed.click("5b");
    expect(ed.fc!.def.gen?.pos).toBe("5b");
    expect(ed.hold).toBeNull();
    expect(ed.undoDepth).toBe(2);
  });

  it("una pinza clavada se toma («gen-») y Esc la devuelve a su agujero", () => {
    const { ed, bench } = setup();
    ed.pickGen("neg");
    ed.click("RB-:5");
    ed.pickPlaced("gen-");
    expect(ed.fc!.def.gen?.neg).toBeUndefined();
    expect(bench.circuit.gen?.neg).toBeUndefined();
    ed.cancel();
    expect(ed.fc!.def.gen?.neg).toBe("RB-:5");
    expect(ed.undoDepth).toBe(1);
  });
});

describe("Editor: el cursor de los potes", () => {
  /** Un pote en 20j–22j con el cursor llevado al 30 % desde la mesa (como la rueda o el panel: no pasa por el editor). */
  function withPot() {
    const s = setup();
    put(s.ed, "pot", "20j");
    s.bench.setPot("P1", 0.3);
    return s;
  }

  it("cambiar el valor de un pote no le mueve el cursor", () => {
    const { ed, bench } = withPot();
    ed.setValue("P1", { nominal: 100e3 });
    expect(bench.pots.get("P1")!.nominal).toBe(100e3);
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.3);
    expect(part(ed, "P1")).toMatchObject({ nominal: 100e3, pos: 0.3 });
  });

  it("reemplazarlo por otra muestra tampoco", () => {
    const { ed, bench } = withPot();
    const before = bench.pots.get("P1");
    ed.replace("P1");
    expect(bench.pots.get("P1")).not.toBe(before);
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.3);
  });

  it("un setValue sin cambios sigue sin apilar aunque el cursor se haya movido", () => {
    const { ed, bb } = withPot();
    const fc = ed.fc;
    const builds = bb.build.mock.calls.length;
    ed.setValue("P1", { nominal: 10e3 });
    expect(ed.fc).toBe(fc);
    expect(ed.undoDepth).toBe(1);
    expect(bb.build).toHaveBeenCalledTimes(builds);
  });

  it("deshacer un cambio de valor deja el cursor donde está ahora", () => {
    const { ed, bench } = withPot();
    ed.setValue("P1", { nominal: 100e3 });
    bench.setPot("P1", 0.8);
    ed.undo();
    expect(bench.pots.get("P1")!.nominal).toBe(10e3);
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.8);
  });

  it("moverlo, soltarlo, cancelarlo o deshacer su borrado no le mueve el cursor", () => {
    const { ed, bench } = withPot();
    ed.pickPlaced("P1");
    ed.cancel();
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.3);
    ed.pickPlaced("P1");
    ed.click("20c");
    expect(part(ed, "P1")?.legs).toEqual({ a: "20c", w: "22c", b: "24c" });
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.3);
    ed.remove("P1");
    ed.undo();
    expect(bench.pots.get("P1")!.pos).toBeCloseTo(0.3);
  });

  it("lo que se apila para deshacer lleva el cursor como estaba en la mesa", () => {
    const { ed } = withPot();
    // otra pieza nueva, una pieza movida y una pinza del generador: cada paso de deshacer guarda el cursor
    put(ed, "resistor", "5a", "9a");
    ed.pickPlaced("R1");
    ed.click("5b");
    ed.click("9b");
    ed.pickGen("pos");
    ed.click("12a");
    for (let k = 0; k < 3; k++) {
      ed.undo();
      expect(part(ed, "P1")).toMatchObject({ pos: 0.3 });
    }
  });
});

describe("Editor: título, consignas y tapado", () => {
  it("setMeta los cambia en el circuito sin apilar deshacer ni reconstruir la mesa", () => {
    const { ed, bb, changed } = setup();
    const fc = ed.fc!;
    const builds = bb.build.mock.calls.length;
    const avisos = changed.mock.calls.length;
    ed.setMeta({ title: "Divisor", tasks: ["Medí R1.", "Medí R2."], hidden: true });
    expect(ed.fc).toBe(fc);
    expect(fc.def.name).toBe("Divisor");
    expect(fc.def.tasks).toEqual(["Medí R1.", "Medí R2."]);
    expect(fc.hidden).toBe(true);
    expect(ed.undoDepth).toBe(0);
    expect(bb.build.mock.calls.length).toBe(builds);
    expect(changed.mock.calls.length).toBe(avisos);
    // lo que no se pasa queda como estaba
    ed.setMeta({ title: "Otro" });
    expect(fc.def.tasks).toEqual(["Medí R1.", "Medí R2."]);
    expect(fc.hidden).toBe(true);
  });

  it("deshacer no devuelve el título, las consignas ni el tapado de antes", () => {
    const { ed, bench } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.setMeta({ title: "Divisor", tasks: ["Medí R1."], hidden: true });
    put(ed, "resistor", "12a", "16a");
    ed.undo();
    ed.undo();
    expect(part(ed, "R1")).toBeUndefined();
    expect(ed.fc!.def.name).toBe("Divisor");
    expect(ed.fc!.def.tasks).toEqual(["Medí R1."]);
    expect(ed.fc!.hidden).toBe(true);
    // el banco ve el mismo título (es el mismo objeto)
    expect(bench.circuit.name).toBe("Divisor");
  });

  it("tampoco lo devuelve cancelar lo que se tenía tomado de la mesa", () => {
    const { ed } = setup();
    put(ed, "resistor", "5a", "9a");
    ed.pickPlaced("R1");
    ed.setMeta({ title: "Mientras muevo", tasks: ["Una."] });
    ed.cancel();
    expect(part(ed, "R1")).toBeDefined();
    expect(ed.fc!.def.name).toBe("Mientras muevo");
    expect(ed.fc!.def.tasks).toEqual(["Una."]);
    // soltarla en otro lugar tampoco
    ed.pickPlaced("R1");
    ed.setMeta({ title: "Otra vez" });
    ed.click("6a");
    ed.click("10a");
    expect(part(ed, "R1")?.legs).toEqual({ a: "6a", b: "10a" });
    expect(ed.fc!.def.name).toBe("Otra vez");
    ed.undo();
    expect(part(ed, "R1")?.legs).toEqual({ a: "5a", b: "9a" });
    expect(ed.fc!.def.name).toBe("Otra vez");
  });

  it("con una pinza en la mano, cambiar el título no hace que descartarla apile un paso falso", () => {
    const { ed } = setup();
    ed.pickGen("pos");
    ed.setMeta({ title: "Con pinza" });
    ed.discard();
    expect(ed.undoDepth).toBe(0);
    expect(ed.fc!.def.name).toBe("Con pinza");
  });

  it("sin editar no hace nada (fuera del armado libre no hay circuito)", () => {
    const { ed } = setup();
    ed.stop();
    expect(() => ed.setMeta({ title: "x" })).not.toThrow();
  });
});

describe("Editor: canUndo", () => {
  it("hay algo para deshacer con pasos apilados o con una pieza tomada de la mesa", () => {
    const { ed } = setup();
    expect(ed.canUndo).toBe(false);
    put(ed, "resistor", "5a", "9a");
    expect(ed.canUndo).toBe(true);
    ed.undo();
    expect(ed.canUndo).toBe(false);
    // un circuito con piezas pero sin pasos: tomar una pieza de la mesa se puede deshacer (Ctrl+Z la devuelve)
    put(ed, "resistor", "5a", "9a");
    ed.stop();
    ed.start(structuredClone(ed.fc!));
    expect(ed.undoDepth).toBe(0);
    expect(ed.canUndo).toBe(false);
    ed.pickPlaced("R1");
    expect(ed.canUndo).toBe(true);
    ed.cancel();
    expect(ed.canUndo).toBe(false);
    // una pieza de la bandeja no cuenta
    ed.pickBin("led");
    expect(ed.canUndo).toBe(false);
  });
});
