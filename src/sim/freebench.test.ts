import { describe, expect, it } from "vitest";
import { Bench, partKey } from "./bench";
import type { BjtDef, CapacitorDef, CircuitDef, DiodeDef, PartDef, PotDef, ResistorDef } from "./circuits";
import { addJumper, addPart, defaultPart, emptyFree, removeItem, setGenClip, setPartValue, type FreeCircuit } from "./freebuild";

const SEED = 20261209;

function put(fc: FreeCircuit, bin: Parameters<typeof defaultPart>[1], holes: string[]): FreeCircuit {
  return addPart(fc, defaultPart(fc, bin, holes));
}
const part = (def: CircuitDef, id: string): PartDef => {
  const p = def.parts.find((x) => x.id === id);
  if (!p) throw new Error(`No hay ${id}`);
  return p;
};
function reals(b: Bench): string {
  const num = (x: number) => x.toPrecision(17);
  return [
    ...[...b.parts.values()].map((p) => `${p.id}:${num(p.r25)}:${num(p.tcr)}`),
    ...[...b.diodes.values()].map((d) => `${d.id}:${num(d.vfOffset)}:${num(d.vzOffset)}`),
    ...[...b.caps.values()].map((c) => `${c.id}:${num(c.farads)}`),
    ...[...b.bjts.values()].map((q) => `${q.id}:${num(q.betaScale)}:${num(q.vbeOffset)}`),
    ...[...b.pots.values()].map((p) => `${p.id}:${num(p.r25)}`),
  ]
    .sort()
    .join(" ");
}
function lot(sample: number): CircuitDef {
  const base = emptyFree(SEED).def;
  const parts: PartDef[] = [
    { kind: "resistor", id: "R1", legs: { a: "5d", b: "9d" }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample },
    { kind: "diode", id: "D1", legs: { a: "12d", k: "16d" }, type: "1N4007", sample },
    { kind: "capacitor", id: "C1", legs: { a: "5g", b: "9g" }, nominal: 100e-9, sample },
    { kind: "bjt", id: "Q1", legs: { c: "20d", b: "21d", e: "22d" }, type: "BC547B", sample },
    { kind: "pot", id: "P1", legs: { a: "5j", w: "6j", b: "7j" }, nominal: 10e3, pos: 0.5, sample },
  ];
  return { ...base, parts };
}

describe("Sorteo por pieza", () => {
  it("valores fijos de la v1 del sorteo por pieza (no cambiar nunca)", () => {
    // Cambiarlos rompe los links compartidos (`?practico=` y `?armado=`): cada pieza se reproduce desde (semilla, id,
    // muestra). Si cambia a propósito la física de un modelo (tolerancias, dispersión de β, Vf), se actualizan acá y se
    // avisa en las notas de la versión.
    const golden: Record<number, { r1: number; d1: number; c1: number; q1: number; p1: number }> = {
      1: { r1: 1004.8042889444546, d1: -0.004827626054709204, c1: 9.326237974423092e-8, q1: 1.3281562214622147, p1: 11232.186412933732 },
      2: { r1: 1010.3721329288248, d1: -0.003977979249768198, c1: 9.986590966706191e-8, q1: 0.9721520320431914, p1: 11471.646666578026 },
      3: { r1: 1019.4555680659258, d1: -0.013189810179723744, c1: 1.0214255119498945e-7, q1: 1.274435364470973, p1: 8875.452742625783 },
      4: { r1: 1014.990722058704, d1: -0.009845242609469215, c1: 9.740689083546923e-8, q1: 0.9772835943244007, p1: 9157.448081644614 },
      5: { r1: 995.0634449017679, d1: -0.002142429322908078, c1: 9.945623135070326e-8, q1: 1.0077321417751075, p1: 11281.411846803376 },
    };
    for (let sample = 1; sample <= 5; sample++) {
      const b = new Bench();
      b.loadCircuit(lot(sample));
      const g = golden[sample];
      expect(b.parts.get("R1")!.r25, `R1 muestra ${sample}`).toBeCloseTo(g.r1, 12);
      expect(b.diodes.get("D1")!.vfOffset, `D1 muestra ${sample}`).toBeCloseTo(g.d1, 12);
      expect(b.caps.get("C1")!.farads, `C1 muestra ${sample}`).toBeCloseTo(g.c1, 12);
      expect(b.bjts.get("Q1")!.betaScale, `Q1 muestra ${sample}`).toBeCloseTo(g.q1, 12);
      expect(b.pots.get("P1")!.r25, `P1 muestra ${sample}`).toBeCloseTo(g.p1, 12);
    }
  });

  it("agregar o quitar otras piezas no cambia los valores reales de R1, y otro Bench con el mismo def da lo mismo", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]); // R1, muestra 1.
    const solo = new Bench();
    solo.loadCircuit(fc.def);
    const r1 = solo.parts.get("R1")!;

    // Van antes que R1, y entre ellas hay otro resistor: con un sorteo secuencial (en el orden de la lista, o por clase
    // como en los circuitos guía), R2 se llevaría los números que le tocan a R1.
    let more = emptyFree(SEED);
    more = put(more, "resistor", ["20d", "24d"]); // Acá es R1.
    more = put(more, "diode", ["8a", "12a"]);
    more = put(more, "capacitor", ["8g", "12g"]);
    more = put(more, "bjt", ["15g", "16g", "17g"]);
    more = put(more, "pot", ["22j", "23j", "24j"]);
    more = put(more, "resistor", ["2a", "6a"]); // R2.
    const parts = [...more.def.parts].reverse(); // R2 primero y R1 al final.
    expect(parts.filter((p) => p.kind === "resistor").map((p) => p.id)).toEqual(["R2", "R1"]);
    // R1 conserva el id y la muestra: cambia todo lo demás.
    const moved: CircuitDef = { ...more.def, parts: parts.map((p) => (p.id === "R1" ? { ...p, legs: { a: "8d", b: "14d" } } : p)) as PartDef[] };
    const withMore = new Bench();
    withMore.loadCircuit(moved);
    expect(withMore.parts.get("R1")!.r25).toBe(r1.r25);
    expect(withMore.parts.get("R1")!.tcr).toBe(r1.tcr);

    const sinPote = removeItem(more, "P1");
    const b2 = new Bench();
    b2.loadCircuit(sinPote.def);
    expect(b2.parts.get("R1")!.r25).toBe(r1.r25);

    const x = new Bench(111);
    const y = new Bench(222); // La semilla del banco no importa: manda la del circuito.
    x.loadCircuit(moved);
    y.loadCircuit(moved);
    expect(reals(x)).toBe(reals(y));
    expect(reals(x)).toBe(reals(withMore));
    const otra: CircuitDef = { ...fc.def, parts: fc.def.parts.map((p) => ({ ...p, sample: 2 })) as PartDef[] };
    const z = new Bench();
    z.loadCircuit(otra);
    expect(z.parts.get("R1")!.r25).not.toBe(r1.r25);
  });

  it("partKey: clase, id, muestra y valor (la tolerancia y la potencia cuentan en el resistor)", () => {
    const r: ResistorDef = { kind: "resistor", id: "R1", legs: { a: "1a", b: "2a" }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample: 4 };
    expect(partKey(r)).toBe(partKey({ ...r, legs: { a: "9d", b: "12d" } })); // Dónde está no cuenta.
    expect(partKey(r)).not.toBe(partKey({ ...r, spec: { nominal: 2200, tolerance: 0.05, power: 0.25 } }));
    expect(partKey(r)).not.toBe(partKey({ ...r, spec: { nominal: 1000, tolerance: 0.01, power: 0.25 } }));
    expect(partKey(r)).not.toBe(partKey({ ...r, spec: { nominal: 1000, tolerance: 0.05, power: 0.5 } }));
    expect(partKey(r)).not.toBe(partKey({ ...r, sample: 5 }));
    expect(partKey(r)).not.toBe(partKey({ ...r, id: "R2" }));
    expect(partKey({ ...r, sample: undefined })).toBe(partKey({ ...r, sample: 0 }));
    const d: DiodeDef = { kind: "diode", id: "D1", legs: { a: "1a", k: "2a" }, type: "1N4007", sample: 1 };
    expect(partKey(d)).not.toBe(partKey({ ...d, type: "led-verde" }));
    const q: BjtDef = { kind: "bjt", id: "Q1", legs: { c: "1a", b: "2a", e: "3a" }, type: "BC547B", sample: 1 };
    expect(partKey(q)).not.toBe(partKey({ ...q, type: "2N2222A" }));
    const c: CapacitorDef = { kind: "capacitor", id: "C1", legs: { a: "1a", b: "2a" }, nominal: 100e-9, sample: 1 };
    expect(partKey(c)).not.toBe(partKey({ ...c, nominal: 220e-9 }));
    const p: PotDef = { kind: "pot", id: "P1", legs: { a: "1a", w: "2a", b: "3a" }, nominal: 10e3, pos: 0.5, sample: 1 };
    expect(partKey(p)).not.toBe(partKey({ ...p, nominal: 50e3 }));
    expect(partKey(p)).toBe(partKey({ ...p, pos: 0.9 })); // El cursor no cambia la pieza.
    // Las cinco clases con el mismo id y la misma muestra no chocan.
    expect(new Set([r, d, q, c, p].map((x) => partKey({ ...x, id: "X1", sample: 1 } as PartDef))).size).toBe(5);
  });
});

describe("editCircuit", () => {
  it("editCircuit no toca la fuente, las puntas ni las piezas sin cambios", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    const b = new Bench();
    b.loadCircuit(fc.def);
    b.psu.output = true;
    b.psu.vset = 7;
    b.probes.red = { kind: "hole", hole: "14d" };
    b.gen.setOutput(true);
    b.gen.setFreq(2500);
    b.scope.setTdiv(1e-3);
    b.scope.ch[1].vdiv = 2;
    const r1 = b.parts.get("R1")!;
    r1.tempC = 60;

    b.editCircuit(put(fc, "resistor", ["16d", "22d"]).def);

    expect(b.parts.get("R1")).toBe(r1);
    expect(r1.tempC).toBe(60);
    expect(b.parts.has("R2")).toBe(true);
    expect(b.psu.output).toBe(true);
    expect(b.psu.vset).toBe(7);
    expect(b.probes.red).toEqual({ kind: "hole", hole: "14d" });
    expect(b.gen.output).toBe(true);
    expect(b.gen.freq).toBe(2500);
    expect(b.scope.tdiv).toBe(1e-3);
    expect(b.scope.ch[1].vdiv).toBe(2);
    expect(b.circuit.parts.map((p) => p.id)).toEqual(["R1", "R2"]);
  });

  it("mover una pieza conserva su objeto aunque salga un momento del circuito", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    const original = part(fc.def, "R1");
    const b = new Bench();
    b.loadCircuit(fc.def);
    const r1 = b.parts.get("R1")!;
    r1.tempC = 80;

    const sin = removeItem(fc, "R1");
    b.editCircuit(sin.def);
    expect(b.parts.has("R1")).toBe(false);

    const moved = addPart(sin, { ...original, legs: { a: "9d", b: "15d" } } as PartDef);
    b.editCircuit(moved.def);
    expect(b.parts.get("R1")).toBe(r1);
    expect(r1.tempC).toBe(80);
  });

  it("deshacer un cambio de valor devuelve la pieza anterior, con su estado", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    const b = new Bench();
    b.loadCircuit(fc.def);
    const r1 = b.parts.get("R1")!;
    r1.tempC = 70;
    b.editCircuit(setPartValue(fc, "R1", { nominal: 2200 }).def);
    expect(b.parts.get("R1")).not.toBe(r1);
    expect(b.parts.get("R1")!.tempC).toBe(25);
    b.editCircuit(fc.def); // Deshacer.
    expect(b.parts.get("R1")).toBe(r1);
    expect(r1.tempC).toBe(70);
  });

  it("loadCircuit vacía el caché de piezas retiradas: lo que salió antes no vuelve", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    const b = new Bench();
    b.loadCircuit(fc.def);
    b.parts.get("R1")!.tempC = 90;
    b.editCircuit(removeItem(fc, "R1").def); // R1 queda en el caché.
    b.loadCircuit(emptyFree(SEED).def); // Otra carga completa.
    b.editCircuit(fc.def); // R1 vuelve a entrar, pero como pieza nueva.
    expect(b.parts.get("R1")!.tempC).toBe(25);
  });

  it("el caché de piezas retiradas tiene tope: las muy viejas se olvidan, las recientes vuelven", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    const b = new Bench();
    b.loadCircuit(fc.def);
    const primera = b.parts.get("R1")!;
    primera.tempC = 70;
    let ultima = primera;
    let prev = fc;
    for (let n = 1; n <= 150; n++) {
      ultima = b.parts.get("R1")!;
      ultima.tempC = 70;
      prev = setPartValue(prev, "R1", { nominal: 1000 + n });
      b.editCircuit(prev.def);
    }
    // Vuelve el último valor, recién retirado, y no el primero, de hace 150 ediciones.
    b.editCircuit(setPartValue(prev, "R1", { nominal: 1000 + 149 }).def);
    expect(b.parts.get("R1")).toBe(ultima);
    expect(ultima.tempC).toBe(70);
    b.editCircuit(fc.def);
    expect(b.parts.get("R1")).not.toBe(primera);
    expect(b.parts.get("R1")!.tempC).toBe(25);
  });

  it("cambiar el valor conserva el sample y da lo mismo que un Bench nuevo con ese def", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    fc = put(fc, "capacitor", ["20d", "24d"]);
    fc = put(fc, "diode", ["8g", "12g"]);
    fc = put(fc, "bjt", ["15g", "16g", "17g"]);
    fc = put(fc, "pot", ["22j", "23j", "24j"]);
    const b = new Bench();
    b.loadCircuit(fc.def);
    const r1 = b.parts.get("R1")!;
    const rel = r1.r25 / 1000;

    let edit = setPartValue(fc, "R1", { nominal: 2200 });
    edit = setPartValue(edit, "C1", { nominal: 220e-9 });
    edit = setPartValue(edit, "D1", { type: "led-verde" });
    edit = setPartValue(edit, "Q1", { type: "2N2222A" });
    edit = setPartValue(edit, "P1", { nominal: 50e3 });
    for (const p of edit.def.parts) expect(p.sample).toBe(part(fc.def, p.id).sample);
    b.editCircuit(edit.def);

    const fresh = new Bench();
    fresh.loadCircuit(edit.def);
    expect(reals(b)).toBe(reals(fresh));
    expect(b.parts.get("R1")).not.toBe(r1);
    // El sorteo da el desvío relativo: es el mismo con otro valor nominal.
    expect(b.parts.get("R1")!.r25 / 2200).toBeCloseTo(rel, 12);
    expect(b.diodes.get("D1")!.type).toBe("led-verde");
    expect(b.bjts.get("Q1")!.type).toBe("2N2222A");
    expect(b.pots.get("P1")!.nominal).toBe(50e3);
  });

  it("los puentes: los que ya estaban mantienen si están puestos, los nuevos toman present ?? true", () => {
    let fc = emptyFree(SEED);
    fc = addJumper(fc, "8a", "14a"); // J1.
    const b = new Bench();
    b.loadCircuit(fc.def);
    expect(b.jumperPresent.get("J1")).toBe(true);
    b.jumperPresent.set("J1", false); // El alumno lo sacó.
    fc = addJumper(fc, "9a", "15a"); // J2.
    fc = addJumper(fc, "10a", "16a"); // J3.
    fc.def.jumpers[2].present = false;
    b.editCircuit(fc.def);
    expect(b.jumperPresent.get("J1")).toBe(false);
    expect(b.jumperPresent.get("J2")).toBe(true);
    expect(b.jumperPresent.get("J3")).toBe(false);
    // Un puente que sale de la lista sale también del mapa: si vuelve con el mismo id, arranca de cero.
    b.editCircuit(removeItem(fc, "J1").def);
    expect(b.jumperPresent.has("J1")).toBe(false);
    b.editCircuit(fc.def);
    expect(b.jumperPresent.get("J1")).toBe(true);
  });

  it("una pieza nueva borra el estado que haya quedado con su id: capacitor cargado y supuestos de Newton", () => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    fc = put(fc, "capacitor", ["14e", "14f"]);
    fc = addJumper(fc, "14j", "RB-:14");
    fc = setGenClip(fc, "pos", "8b");
    fc = setGenClip(fc, "neg", "RB-:28");
    const b = new Bench();
    b.loadCircuit(fc.def);
    b.scope.running = false;
    b.gen.setOutput(true);
    for (let i = 0; i < 5; i++) b.step(0.02);
    const capState = (b as unknown as { capState: Map<string, { v: number }> }).capState;
    expect(Math.abs(capState.get("C1")!.v)).toBeGreaterThan(0.01);
    // Con otro valor es otra pieza: descargada.
    b.editCircuit(setPartValue(fc, "C1", { nominal: 220e-9 }).def);
    expect(capState.has("C1")).toBe(false);

    // Lo mismo con la juntura de un diodo.
    let dc = emptyFree(SEED);
    dc = addJumper(dc, "RT+:5", "8a");
    dc = put(dc, "resistor", ["8d", "12d"]);
    dc = put(dc, "diode", ["12c", "16c"]);
    dc = addJumper(dc, "16a", "RB-:16");
    const d = new Bench();
    d.loadCircuit(dc.def);
    d.scope.running = false;
    d.psu.output = true;
    d.step(0.02);
    const guess = (d as unknown as { guess: Map<string, number> }).guess;
    expect(guess.get("D1")).toBeGreaterThan(0.3);
    const dio = d.diodes.get("D1")!;
    d.editCircuit(dc.def); // Sin cambios: sigue el mismo diodo, con su `guess`.
    expect(d.diodes.get("D1")).toBe(dio);
    expect(guess.has("D1")).toBe(true);
    d.editCircuit(setPartValue(dc, "D1", { type: "led-verde" }).def);
    expect(d.diodes.get("D1")).not.toBe(dio);
    expect(guess.has("D1")).toBe(false);
  });

  it("editar con la fuente y el generador andando no da NaN", () => {
    // R1 en 8d–14d, C1 en 14e–14f, puente 14j–RB−:14 y pinzas en 8b y RB−:28.
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    fc = put(fc, "capacitor", ["14e", "14f"]);
    fc = addJumper(fc, "14j", "RB-:14");
    fc = setGenClip(fc, "pos", "8b");
    fc = setGenClip(fc, "neg", "RB-:28");
    const b = new Bench();
    b.loadCircuit(fc.def);
    b.psu.output = true;
    b.gen.setOutput(true);
    b.dmm.setDial("VDC");
    b.probes.red = { kind: "hole", hole: "14c" };
    b.probes.black = { kind: "hole", hole: "RB-:20" };
    b.probes.ch1 = { kind: "hole", hole: "8c" };
    b.probes.ch2 = { kind: "hole", hole: "14b" };
    b.probes.sgnd = { kind: "hole", hole: "RB-:30" };
    let samples = 0;
    let bad = 0;
    let peak1 = 0;
    b.sampler = (_t, v1, v2) => {
      samples++;
      if (!Number.isFinite(v1) || !Number.isFinite(v2)) bad++;
      peak1 = Math.max(peak1, Math.abs(v1));
    };
    for (let i = 0; i < 10; i++) b.step(0.02);
    expect(samples).toBeGreaterThan(0);
    const antes = samples;
    expect(bad).toBe(0);
    expect(peak1).toBeGreaterThan(0.2); // El generador llega a la entrada del RC (CH1 en 8c).
    const r1 = b.parts.get("R1")!;
    peak1 = 0;

    // R2 queda en paralelo con el capacitor, que pasa a otras filas de la misma columna.
    const original = part(fc.def, "C1");
    let edit = removeItem(fc, "C1");
    edit = put(edit, "resistor", ["14a", "14i"]); // R2.
    edit = addPart(edit, { ...original, legs: { a: "14c", b: "14h" } } as PartDef);
    b.editCircuit(edit.def);
    b.refreshDmm();
    for (let i = 0; i < 10; i++) b.step(0.02);

    expect(samples).toBeGreaterThan(antes);
    expect(bad).toBe(0);
    const t = b.truth();
    const finite = [t.itotal, t.vout, ...t.parts.flatMap((r) => [r.v, r.i, r.p])];
    expect(t.parts.map((r) => r.id)).toEqual(["R1", "R2"]);
    for (const x of finite) expect(Number.isFinite(x), String(x)).toBe(true);
    // Con un `?? 0`, una lectura null pasaría por buena.
    const reading = b.dmm.display.value;
    expect(reading).not.toBeNull();
    expect(Number.isFinite(reading), String(reading)).toBe(true);
    expect(b.dmm.display.text).not.toMatch(/nan/i);
    expect(b.parts.get("R1")).toBe(r1);
    expect(peak1).toBeGreaterThan(0.2);
    expect(b.gen.output).toBe(true);
    expect(b.psu.output).toBe(true);
    expect(b.time).toBeGreaterThan(0.39);
  });
});

describe("Una sola pinza del generador", () => {
  const rc = (clip: "pos" | "neg") => {
    let fc = emptyFree(SEED);
    fc = put(fc, "resistor", ["8d", "14d"]);
    fc = put(fc, "capacitor", ["14e", "14f"]);
    fc = addJumper(fc, "14j", "RB-:14");
    fc = setGenClip(fc, clip, clip === "pos" ? "8b" : "RB-:28");
    const b = new Bench();
    b.loadCircuit(fc.def);
    b.scope.running = false;
    b.gen.setOutput(true);
    return b;
  };
  const ids = (b: Bench) => b.build(-1, "OFF").elements.map((e) => e.id);

  it("con una sola pinza del generador la simulación anda y groundLoop da false sin pinza negra", () => {
    for (const clip of ["pos", "neg"] as const) {
      const b = rc(clip);
      b.probes.sgnd = { kind: "hole", hole: "14c" };
      b.probes.ch1 = { kind: "hole", hole: "8c" };
      const lead = ids(b).filter((id) => id.startsWith("lead:gen"));
      expect(lead, clip).toEqual([clip === "pos" ? "lead:gen+" : "lead:gen-"]);
      let bad = 0;
      b.sampler = (_t, v1, v2) => {
        if (!Number.isFinite(v1) || !Number.isFinite(v2)) bad++;
      };
      for (let i = 0; i < 10; i++) b.step(0.02);
      expect(bad, clip).toBe(0);
      const t = b.truth();
      for (const r of t.parts) expect(Number.isFinite(r.v) && Number.isFinite(r.i), clip).toBe(true);
      // Sin pinza negra no hay con qué comparar la masa del osciloscopio: nunca hay lazo.
      expect(b.groundLoop(), clip).toBe(clip === "neg");
    }
    const none = rc("pos");
    none.editCircuit(setGenClip({ def: none.circuit, nextSample: 2, hidden: false }, "pos", null).def);
    expect(ids(none).some((id) => id.startsWith("lead:gen"))).toBe(false);
    none.probes.sgnd = { kind: "hole", hole: "14c" };
    expect(none.groundLoop()).toBe(false);
    for (let i = 0; i < 5; i++) none.step(0.02);
    expect(Number.isFinite(none.truth().itotal)).toBe(true);
  });
});

describe("Teoría en el armado libre", () => {
  const theory = (fc: FreeCircuit) => {
    const b = new Bench();
    b.loadCircuit(fc.def);
    return b.theory();
  };
  const divider = () => {
    let fc = put(put(emptyFree(SEED), "resistor", ["5d", "9d"]), "resistor", ["9c", "13c"]);
    fc = addJumper(fc, "RT+:5", "5a");
    return addJumper(fc, "13a", "RB-:14");
  };

  it("un puente suelto no cambia nada, ni en el protoboard vacío ni al lado de un circuito", () => {
    expect(theory(addJumper(emptyFree(SEED), "10a", "14a")).itotal).toBeCloseTo(0, 9);
    const base = theory(divider());
    const t = theory(addJumper(divider(), "20a", "24a"));
    expect(base.itotal).toBeCloseTo(5 / 2000, 9);
    expect(t.itotal).toBeCloseTo(5 / 2000, 9);
    for (const p of t.parts) expect(p.v).toBeCloseTo(2.5, 6);
  });

  it("con las pinzas del generador al aire o en un circuito sin masa", () => {
    for (const which of ["pos", "neg"] as const) {
      const b = new Bench();
      b.loadCircuit(setGenClip(divider(), which, "28a").def);
      b.gen.setOutput(true);
      expect(b.theory().itotal, which).toBeCloseTo(5 / 2000, 9);
    }
  });

  it("con un puente que pone en corto la fuente, la corriente es enorme pero finita", () => {
    const t = theory(addJumper(divider(), "RT+:10", "RB-:10"));
    expect(Number.isFinite(t.itotal)).toBe(true);
    expect(t.itotal).toBeGreaterThan(1e3);
  });
});
