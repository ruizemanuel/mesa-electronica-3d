import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import type { BjtType } from "./bjt";
import { CIRCUITS, WIRE, legHoles, type BjtDef, type CapacitorDef, type PartDef, type ResistorDef, type ScopeDef } from "./circuits";
import {
  LIMITS,
  addJumper,
  addPart,
  defaultPart,
  emptyFree,
  checkPlacement,
  flipPart,
  footprint,
  freeFromGuided,
  jumperArc,
  removeItem,
  setGenClip,
  setMeta,
  validateFree,
  type FreeCircuit,
} from "./freebuild";
import { Rng } from "./rng";
import { ShareError, decodeCircuit, encodeCircuit, parseStartup } from "./share";
import { EMISOR_V1, EMISOR_V1_TASKS } from "./share.fixtures";

const AVISO = "El link del práctico está roto o es de una versión más nueva de la mesa.";

/** Copia libre de un circuito guía, como la que arma «Editar una copia». */
function copyOf(id: string, seed = 4242): FreeCircuit {
  const b = new Bench();
  b.loadCircuit(id);
  return freeFromGuided(b, seed);
}

/** Arma un link v1 a mano desde el JSON (sin pasar por `encodeCircuit`): base64url de deflate-raw. */
async function pack(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return "1." + btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
const MINIMO = { s: 1, n: 1, t: "x", c: [], h: 0, v: [5, 0.1], p: [], j: [], g: ["", "", "sine", 1000, 1, 0] };
const rawLink = (wire: unknown): Promise<string> => pack(JSON.stringify(wire));

/** Inversa de `pack`: el JSON que lleva un link v1. */
async function unpack(link: string): Promise<unknown> {
  const b64 = link.slice(2).replaceAll("-", "+").replaceAll("_", "/");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(stream).text());
}

/**
 * El JSON v1 de un circuito, armado a mano con las claves cortas y SIN validar. Sirve para probar lo que el decodificador
 * tiene que atajar (`encodeCircuit` no deja pasar un circuito inválido) y para fijar lo que escribe el codificador.
 */
function wireOf(fc: FreeCircuit): Record<string, unknown> {
  const d = fc.def;
  const g = d.gen!;
  const colores = [WIRE.red, WIRE.black, WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange, WIRE.white];
  const codigo = { resistor: "r", diode: "d", capacitor: "c", bjt: "q", pot: "p" } as const;
  const valor = (p: PartDef): unknown[] => {
    switch (p.kind) {
      case "resistor":
        return [p.spec.nominal, p.spec.tolerance, p.spec.power];
      case "diode":
      case "bjt":
        return [p.type];
      case "capacitor":
        return [p.nominal];
      case "pot":
        return [p.nominal, p.pos];
    }
  };
  const canal = (c: ScopeDef["ch"][number]) => [c.vdiv, c.pos, c.on ? 1 : 0, c.coupling];
  const sc = d.scope;
  return {
    s: d.seed,
    n: fc.nextSample,
    t: d.name,
    c: d.tasks,
    h: fc.hidden ? 1 : 0,
    v: [d.vset, d.iset],
    p: d.parts.map((p) => [codigo[p.kind], p.id, p.sample, legHoles(p), ...valor(p)]),
    j: d.jumpers.map((j) => [j.id, j.a, j.b, colores.indexOf(j.color), j.present === false ? 0 : 1]),
    g: [g.pos ?? "", g.neg ?? "", g.wave, g.freq, g.vpp, g.offset],
    ...(sc ? { o: [sc.ch1 ?? "", sc.ch2 ?? "", sc.gnd ?? "", sc.tdiv, sc.hpos, canal(sc.ch[0]), canal(sc.ch[1]), [sc.trig.src, sc.trig.level, sc.trig.slope]] } : {}),
  };
}

/** Protoboard con `n` puentes en agujeros distintos (ids J1…Jn): para probar el tope de ítems. */
function lleno(n: number): FreeCircuit {
  const fc = emptyFree(1);
  for (let i = 0; i < n; i++) {
    const col = (i % 30) + 1;
    const fila = Math.floor(i / 30);
    fc.def.jumpers.push({ id: `J${i + 1}`, a: `${col}${"abc"[fila]}`, b: `${col}${"fgh"[fila]}`, color: WIRE.red });
  }
  return fc;
}

/** El rechazo es un `ShareError` con el aviso de siempre; `razon` es un fragmento del motivo (para no rechazar por otra cosa). */
async function rechaza(link: string | Promise<string>, razon?: RegExp): Promise<void> {
  const err = await decodeCircuit(await link).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "tendría que haber rechazado el link").toBeInstanceOf(ShareError);
  expect((err as ShareError).message).toBe(AVISO);
  if (razon) expect((err as ShareError).reason).toMatch(razon);
}

describe("ShareError", () => {
  it("lleva siempre el aviso del práctico roto", () => {
    const e = new ShareError("lo que fuera");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ShareError");
    expect(e.message).toBe(AVISO);
    expect(e.reason).toBe("lo que fuera");
  });
});

describe("encodeCircuit / decodeCircuit", () => {
  it("ida y vuelta exacta de la copia de cada circuito guía", async () => {
    for (const c of CIRCUITS) {
      const fc = copyOf(c.id);
      const link = await encodeCircuit(fc);
      expect(link, c.id).toMatch(/^1\.[A-Za-z0-9_-]+$/);
      expect(await decodeCircuit(link), c.id).toStrictEqual(fc);
    }
  });

  it("el codificador escribe el esquema v1: el JSON de cada copia guía es el armado a mano", async () => {
    for (const c of CIRCUITS) {
      const fc = copyOf(c.id);
      expect(await unpack(await encodeCircuit(fc)), c.id).toStrictEqual(JSON.parse(JSON.stringify(wireOf(fc))));
    }
  });

  it("encodeCircuit no arma el link de un circuito inválido: tira un Error común con el motivo", async () => {
    const casos: [string, (fc: FreeCircuit) => void, RegExp][] = [
      ["título de 81 caracteres", (fc) => (fc.def.name = "x".repeat(LIMITS.title + 1)), /título/],
      ["título con salto de línea", (fc) => (fc.def.name = "Práctico\n2"), /título/],
      ["agujero fuera del protoboard", (fc) => (fc.def.parts[0].legs = { a: "99z", b: "5d" } as never), /agujero/],
      ["tensión de 31 V", (fc) => (fc.def.vset = 31), /fuente|tensión/],
      ["valor fuera de la lista", (fc) => ((fc.def.parts[0] as ResistorDef).spec.nominal = 1234), /valor/],
      ["id con formato inválido", (fc) => (fc.def.parts[0].id = "<img"), /id/],
      ["sin semilla", (fc) => delete fc.def.seed, /semilla/],
      ["sin generador", (fc) => delete fc.def.gen, /generador/],
    ];
    for (const [nombre, cambiar, razon] of casos) {
      const fc = copyOf("emisor");
      cambiar(fc);
      const err = await encodeCircuit(fc).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, nombre).toBeInstanceOf(Error);
      expect(err, nombre).not.toBeInstanceOf(ShareError); // el que arma el link lee el motivo; el alumno ve el aviso del link roto
      expect((err as Error).message, nombre).toMatch(razon);
    }
    // lo válido sigue andando
    await expect(encodeCircuit(copyOf("emisor"))).resolves.toMatch(/^1\./);
  });

  it("ida y vuelta exacta de un circuito armado a mano con todo tipo de piezas y de estados", async () => {
    let fc = emptyFree(99);
    const put = (bin: Parameters<typeof defaultPart>[1], holes: string[]) => (fc = addPart(fc, defaultPart(fc, bin, holes)));
    put("resistor", ["5d", "9d"]);
    put("led", ["12d", "16d"]);
    put("diode", ["12g", "16g"]);
    put("capacitor", ["20d", "24d"]);
    put("bjt", ["5g", "6g", "7g"]);
    put("pot", ["24i", "26i", "28i"]);
    fc = addJumper(fc, "RT+:5", "5a");
    fc = addJumper(fc, "9a", "RB-:9");
    fc = addJumper(fc, "1b", "2b");
    fc = setGenClip(fc, "pos", "20e");
    fc = { ...fc, nextSample: 40, hidden: true, def: { ...fc.def, vset: 7.5, iset: 0.25, gen: { ...fc.def.gen!, wave: "triangle", freq: 123.4, vpp: 3.3, offset: -1.5 } } };
    fc.def.jumpers[2].present = false;
    fc.def.name = "Un título";
    fc.def.tasks = ["Primera.", "", "Tercera."];
    // sin osciloscopio: queda sin `scope`; la pinza negra del generador sin colocar
    expect(fc.def.scope).toBeUndefined();
    expect(await decodeCircuit(await encodeCircuit(fc))).toStrictEqual(fc);
    // con osciloscopio en cualquier estado
    fc.def.scope = {
      ch2: "12d",
      tdiv: 5e-4,
      hpos: -1e-3,
      ch: [
        { vdiv: 0.2, pos: 1.5, on: false, coupling: "AC" },
        { vdiv: 5, pos: -4, on: true, coupling: "GND" },
      ],
      trig: { src: 1, level: -0.25, slope: "fall" },
    };
    expect(await decodeCircuit(await encodeCircuit(fc))).toStrictEqual(fc);
  });

  it("el esquema v1 del link está fijo: un link armado a mano con las claves cortas", async () => {
    // Independiente de `encodeCircuit`: si el esquema cambia, este test (y los links ya compartidos) se rompen.
    expect(await decodeCircuit(await rawLink(MINIMO))).toStrictEqual({
      def: {
        id: "libre",
        name: "x",
        group: "Armado libre",
        description: "",
        vset: 5,
        iset: 0.1,
        parts: [],
        gen: { wave: "sine", freq: 1000, vpp: 1, offset: 0 },
        jumpers: [],
        tasks: [],
        seed: 1,
      },
      nextSample: 1,
      hidden: false,
    });

    const completo = {
      s: 77,
      n: 9,
      t: "Divisor",
      c: ["uno", "dos"],
      h: 1,
      v: [9, 0.5],
      p: [
        ["r", "R1", 1, ["5d", "9d"], 4700, 0.01, 0.5],
        ["d", "D1", 2, ["12d", "16d"], "led-verde"],
        ["c", "C1", 3, ["5g", "9g"], 4.7e-6],
        ["q", "Q1", 4, ["20d", "21d", "22d"], "2N2222A"],
        ["p", "P1", 5, ["24j", "26j", "28j"], 10000, 0.25],
      ],
      j: [
        ["JL", "1a", "2a", 0, 1],
        ["J2", "RT+:5", "3a", 1, 0],
        ["JB", "4a", "4f", 6, 1],
      ],
      g: ["28d", "", "square", 20000, 3, 1.5],
      o: ["5d", "", "RB-:3", 5e-4, 1e-3, [0.5, -1, 1, "AC"], [2, 0.5, 0, "GND"], [1, 0.25, "fall"]],
    };
    const fc = await decodeCircuit(await rawLink(completo));
    expect(fc).toStrictEqual({
      def: {
        id: "libre",
        name: "Divisor",
        group: "Armado libre",
        description: "",
        vset: 9,
        iset: 0.5,
        parts: [
          { kind: "resistor", id: "R1", legs: { a: "5d", b: "9d" }, spec: { nominal: 4700, tolerance: 0.01, power: 0.5 }, sample: 1 },
          { kind: "diode", id: "D1", legs: { a: "12d", k: "16d" }, type: "led-verde", sample: 2 },
          { kind: "capacitor", id: "C1", legs: { a: "5g", b: "9g" }, nominal: 4.7e-6, sample: 3 },
          { kind: "bjt", id: "Q1", legs: { c: "20d", b: "21d", e: "22d" }, type: "2N2222A", sample: 4 },
          { kind: "pot", id: "P1", legs: { a: "24j", w: "26j", b: "28j" }, nominal: 10000, pos: 0.25, sample: 5 },
        ],
        gen: { pos: "28d", wave: "square", freq: 20000, vpp: 3, offset: 1.5 },
        jumpers: [
          { id: "JL", a: "1a", b: "2a", color: WIRE.red, arc: jumperArc("1a", "2a") },
          { id: "J2", a: "RT+:5", b: "3a", color: WIRE.black, arc: jumperArc("RT+:5", "3a"), present: false },
          { id: "JB", a: "4a", b: "4f", color: WIRE.white, arc: jumperArc("4a", "4f") },
        ],
        tasks: ["uno", "dos"],
        seed: 77,
        scope: {
          ch1: "5d",
          gnd: "RB-:3",
          tdiv: 5e-4,
          hpos: 1e-3,
          ch: [
            { vdiv: 0.5, pos: -1, on: true, coupling: "AC" },
            { vdiv: 2, pos: 0.5, on: false, coupling: "GND" },
          ],
          trig: { src: 1, level: 0.25, slope: "fall" },
        },
      },
      nextSample: 9,
      hidden: true,
    });
    expect(validateFree(fc)).toBeNull();
    // los 7 colores, en el orden del esquema
    const colores = [WIRE.red, WIRE.black, WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange, WIRE.white];
    const j = colores.map((_, i) => [`J${i + 1}`, `${i + 1}a`, `${i + 1}f`, i, 1]);
    const v = await decodeCircuit(await rawLink({ ...MINIMO, j }));
    expect(v.def.jumpers.map((x) => x.color)).toEqual(colores);
  });

  it("los ids de los puentes viajan en el link: las consignas y el panel los nombran", async () => {
    // J1 y J3 (se borró J2): al decodificar no se renumeran, así «quitá J3» sigue siendo J3
    let fc = emptyFree(3);
    for (const [a, b] of [["1a", "2a"], ["3a", "4a"], ["5a", "6a"]]) fc = addJumper(fc, a, b);
    fc = removeItem(fc, "J2");
    fc.def.tasks = ["Quitá J3 y medí."];
    expect(fc.def.jumpers.map((j) => j.id)).toEqual(["J1", "J3"]);
    const volvio = await decodeCircuit(await encodeCircuit(fc));
    expect(volvio.def.jumpers.map((j) => j.id)).toEqual(["J1", "J3"]);
    expect(volvio).toStrictEqual(fc);
    // los de los guías con ids propios (JL, JC, JB) también
    for (const id of ["salida", "zener", "pote"]) {
      const copia = copyOf(id);
      expect((await decodeCircuit(await encodeCircuit(copia))).def.jumpers.map((j) => j.id), id).toEqual(CIRCUITS.find((c) => c.id === id)!.jumpers.map((j) => j.id));
    }
  });

  it("los links v1 guardados siguen decodificando igual", async () => {
    // EMISOR_V1 se armó una sola vez con la copia de «emisor» y la semilla 4242 (ver share.fixtures.ts) y no se regenera.
    const fc = await decodeCircuit(EMISOR_V1);
    expect(validateFree(fc)).toBeNull();
    expect(fc.def.seed).toBe(4242);
    expect(fc.hidden).toBe(false);
    expect(fc.nextSample).toBe(7);
    expect((fc.def.parts.find((p) => p.id === "Q1") as BjtDef).legs).toEqual({ c: "14h", b: "15h", e: "16h" });
    expect(fc.def.gen).toMatchObject({ wave: "sine", freq: 1000, vpp: 0.5, offset: 0 });
    expect(fc.def.tasks).toEqual(EMISOR_V1_TASKS);
    expect(fc.def.jumpers.map((j) => j.id)).toEqual(["J1", "J2", "J3"]);
    // y los valores reales de cada pieza siguen saliendo de (semilla, id, muestra): son los de la primera corrida
    const b = new Bench();
    b.loadCircuit(fc.def);
    const r25 = (id: string) => b.parts.get(id)!.r25;
    expect(r25("RC")).toBeCloseTo(4576.137740587507, 9);
    expect(r25("R1")).toBeCloseTo(45546.051589463095, 9);
    expect(r25("R2")).toBeCloseTo(9991.616100080453, 9);
    expect(r25("RE")).toBeCloseTo(969.1204807565217, 9);
    expect(b.caps.get("C1")!.farads).toBeCloseTo(5.030795683786783e-7, 15);
    expect(b.bjts.get("Q1")!.betaScale).toBeCloseTo(1.4187477780544189, 9);
  });

  it("un link con el pote viejo (columnas seguidas) se rechaza", async () => {
    const fc = addPart(emptyFree(1), { kind: "pot", id: "P1", legs: { a: "10h", w: "11h", b: "12h" }, nominal: 10e3, pos: 0.5 });
    await rechaza(rawLink(wireOf(fc)), /P1.*columnas salteadas/);
  });

  it("rechaza links rotos", async () => {
    const bueno = await encodeCircuit(copyOf("emisor"));
    await rechaza(bueno.slice(0, -12));
    await rechaza(bueno + ".", /formato/);
    await rechaza(bueno + ")", /formato/);
    await rechaza(bueno.slice(0, Math.floor(bueno.length / 2)));
    await rechaza("", /formato/);
    await rechaza("2.xxx", /formato/);
    await rechaza("1.", /formato/);
    await rechaza(`1.${"A".repeat(100_001)}`, /formato/);
    await rechaza(undefined as unknown as string, /formato/);

    /** El link de «emisor» con un cambio que el decodificador tiene que atajar (armado sin validar: el codificador no lo deja pasar). */
    const con = (cambiar: (fc: FreeCircuit) => void): Promise<string> => {
      const fc = copyOf("emisor");
      cambiar(fc);
      return rawLink(wireOf(fc));
    };
    const resistor = (fc: FreeCircuit, id: string) => fc.def.parts.find((p) => p.id === id) as ResistorDef;
    await rechaza(con((fc) => (resistor(fc, "RC").legs.a = "99z")), /agujero/i);
    await rechaza(con((fc) => (resistor(fc, "R2").legs.a = resistor(fc, "R1").legs.b)), /ocupado/i);
    await rechaza(con((fc) => (resistor(fc, "RC").id = "<img")), /id/i);
    await rechaza(con((fc) => (fc.def.name = "x".repeat(LIMITS.title + 1))), /título/i);
    await rechaza(con((fc) => (fc.def.name = "a\nb")), /título/i);
    await rechaza(con((fc) => (fc.def.name = "a\rb")), /título/i);
    await rechaza(con((fc) => (fc.def.tasks = ["x".repeat(LIMITS.tasks + 1)])), /consignas/i);
    await rechaza(con((fc) => ((fc.def.parts.find((p) => p.id === "Q1") as BjtDef).type = "BC548" as BjtType)), /tipo/i);
    await rechaza(rawLink(wireOf(lleno(LIMITS.items + 1))), /ítems|piezas/i);
    // la forma de las piezas: un resistor de 15 columnas y un TO-92 con las patas en 10f, 12f y 14f
    await rechaza(con((fc) => (resistor(fc, "RC").legs = { a: "14d", b: "29d" })), /lejos/i);
    await rechaza(con((fc) => ((fc.def.parts.find((p) => p.id === "Q1") as BjtDef).legs = { c: "10f", b: "12f", e: "14f" })), /columnas seguidas/i);
    await rechaza(con((fc) => (resistor(fc, "R1").spec.nominal = 1234)), /valor/i);
    await rechaza(con((fc) => (fc.def.vset = 31)), /fuente|tensión/i);
  });

  it("rechaza la entrada hostil armada a mano: tipos, largos, números y claves", async () => {
    // control: el link mínimo está bien
    await expect(decodeCircuit(await rawLink(MINIMO))).resolves.toBeDefined();

    const raices: unknown[] = [null, 5, "x", [], [MINIMO]];
    for (const r of raices) await rechaza(rawLink(r), /objeto/);
    await rechaza(pack("{no es json"));
    await rechaza(pack(""));
    await rechaza(rawLink({ ...MINIMO, extra: 1 }), /clave/);
    await rechaza(pack(JSON.stringify(MINIMO).replace("{", '{"__proto__":{"x":1},')), /clave/);
    // 1e999 es JSON válido pero se lee como infinito
    await rechaza(pack(JSON.stringify(MINIMO).replace("1000", "1e999")), /número/);
    for (const k of Object.keys(MINIMO)) {
      const sin: Record<string, unknown> = { ...MINIMO };
      delete sin[k];
      await rechaza(rawLink(sin), /falta/i);
    }

    const casos: [string, Record<string, unknown>, RegExp][] = [
      ["semilla de texto", { ...MINIMO, s: "1" }, /número/],
      ["semilla nula", { ...MINIMO, s: null }, /número/],
      ["título que no es texto", { ...MINIMO, t: 5 }, /texto/],
      ["consignas que no son una lista", { ...MINIMO, c: "hola" }, /lista/],
      ["una consigna que no es texto", { ...MINIMO, c: ["a", 5] }, /texto/],
      ["tapado con 2", { ...MINIMO, h: 2 }, /tapado/],
      ["tapado con true", { ...MINIMO, h: true }, /tapado/],
      ["fuente con un solo número", { ...MINIMO, v: [5] }, /fuente/],
      ["fuente con tres números", { ...MINIMO, v: [5, 0.1, 1] }, /fuente/],
      ["generador corto", { ...MINIMO, g: ["", "", "sine", 1000, 1] }, /generador/],
      ["pinza que no es texto", { ...MINIMO, g: [5, "", "sine", 1000, 1, 0] }, /texto/],
      ["onda que no es texto", { ...MINIMO, g: ["", "", 3, 1000, 1, 0] }, /texto/],
      ["onda desconocida", { ...MINIMO, g: ["", "", "diente", 1000, 1, 0] }, /onda/],
      ["osciloscopio corto", { ...MINIMO, o: ["", "", "", 1e-3, 0, [1, 0, 1, "DC"], [1, 0, 1, "DC"]] }, /osciloscopio/],
      ["acoplamiento desconocido", { ...MINIMO, o: ["", "", "", 1e-3, 0, [1, 0, 1, "XX"], [1, 0, 1, "DC"], [0, 0, "rise"]] }, /acoplamiento/],
      ["flanco desconocido", { ...MINIMO, o: ["", "", "", 1e-3, 0, [1, 0, 1, "DC"], [1, 0, 1, "DC"], [0, 0, "sube"]] }, /flanco/],
      ["disparo por un canal que no existe", { ...MINIMO, o: ["", "", "", 1e-3, 0, [1, 0, 1, "DC"], [1, 0, 1, "DC"], [2, 0, "rise"]] }, /canal/],
      ["canal encendido con 2", { ...MINIMO, o: ["", "", "", 1e-3, 0, [1, 0, 2, "DC"], [1, 0, 1, "DC"], [0, 0, "rise"]] }, /encendido/],
      ["base de tiempo fuera de la lista", { ...MINIMO, o: ["", "", "", 3e-3, 0, [1, 0, 1, "DC"], [1, 0, 1, "DC"], [0, 0, "rise"]] }, /base de tiempo/],
      ["pieza desconocida", { ...MINIMO, p: [["x", "R1", 1, ["5d", "9d"], 1000]] }, /tipo/],
      ["pieza que no es una lista", { ...MINIMO, p: ["r"] }, /lista/],
      ["clave heredada como tipo de pieza", { ...MINIMO, p: [["constructor", "R1", 1, ["5d", "9d"], 1000, 0.05, 0.25]] }, /tipo/],
      ["resistor con un valor de menos", { ...MINIMO, p: [["r", "R1", 1, ["5d", "9d"], 1000, 0.05]] }, /largo/],
      ["resistor con un valor de más", { ...MINIMO, p: [["r", "R1", 1, ["5d", "9d"], 1000, 0.05, 0.25, 1]] }, /largo/],
      ["TO-92 con dos agujeros", { ...MINIMO, p: [["q", "Q1", 1, ["5d", "6d"], "BC547B"]] }, /patas/],
      ["agujero que no es texto", { ...MINIMO, p: [["r", "R1", 1, ["5d", 9], 1000, 0.05, 0.25]] }, /texto/],
      ["valor de texto", { ...MINIMO, p: [["r", "R1", 1, ["5d", "9d"], "1000", 0.05, 0.25]] }, /número/],
      ["muestra fraccionaria", { ...MINIMO, p: [["r", "R1", 1.5, ["5d", "9d"], 1000, 0.05, 0.25]] }, /muestra/],
      ["muestra negativa", { ...MINIMO, p: [["r", "R1", -1, ["5d", "9d"], 1000, 0.05, 0.25]] }, /muestra/],
      ["muestra que pasa a la siguiente", { ...MINIMO, p: [["r", "R1", 1, ["5d", "9d"], 1000, 0.05, 0.25]] }, /muestra/],
      ["puente corto", { ...MINIMO, j: [["J1", "1a", "2a", 0]] }, /puente/],
      ["puente sin id (el formato de antes de publicar)", { ...MINIMO, j: [["1a", "2a", 0, 1]] }, /puente/],
      ["puente con un elemento de más", { ...MINIMO, j: [["J1", "1a", "2a", 0, 1, 1]] }, /puente/],
      ["id de puente que no es texto", { ...MINIMO, j: [[1, "1a", "2a", 0, 1]] }, /texto/],
      ["id de puente con formato inválido", { ...MINIMO, j: [["<b>", "1a", "2a", 0, 1]] }, /id/],
      ["id de puente vacío", { ...MINIMO, j: [["", "1a", "2a", 0, 1]] }, /id/],
      ["ids de puentes repetidos", { ...MINIMO, j: [["J1", "1a", "2a", 0, 1], ["J1", "3a", "4a", 0, 1]] }, /repetido/],
      ["id de puente igual al de una pieza", { ...MINIMO, n: 2, p: [["r", "J1", 1, ["5d", "9d"], 1000, 0.05, 0.25]], j: [["J1", "1a", "2a", 0, 1]] }, /repetido/],
      ["color de puente fuera de la lista", { ...MINIMO, j: [["J1", "1a", "2a", 7, 1]] }, /color/],
      ["color de puente negativo", { ...MINIMO, j: [["J1", "1a", "2a", -1, 1]] }, /color/],
      ["color de puente fraccionario", { ...MINIMO, j: [["J1", "1a", "2a", 0.5, 1]] }, /color/],
      ["color de puente en texto", { ...MINIMO, j: [["J1", "1a", "2a", "red", 1]] }, /color/],
      ["puente con present 2", { ...MINIMO, j: [["J1", "1a", "2a", 0, 2]] }, /puesto/],
      ["puente de un agujero a sí mismo", { ...MINIMO, j: [["J1", "1a", "1a", 0, 1]] }, /ocupado/],
    ];
    for (const [nombre, wire, razon] of casos) {
      await rechaza(rawLink(wire), razon).catch((e: unknown) => {
        throw new Error(`${nombre}: ${(e as Error).message}`, { cause: e });
      });
    }
  });

  it("corta la bomba de descompresión: más de 64 KB de JSON se rechazan sin inflarlos enteros", async () => {
    const chico = JSON.stringify(MINIMO) + " ".repeat(60_000);
    await expect(decodeCircuit(await pack(chico))).resolves.toBeDefined();
    const bomba = JSON.stringify(MINIMO) + " ".repeat(5_000_000);
    const link = await pack(bomba);
    expect(link.length).toBeLessThan(20_000); // 5 MB de espacios entran en un link corto: por eso se acota lo inflado
    await rechaza(link, /tamaño/);
  });

  it("ningún link alterado tira otra cosa que ShareError", async () => {
    const bueno = await encodeCircuit(copyOf("pasabajos"));
    const rng = new Rng(2026);
    const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let rechazados = 0;
    for (let i = 0; i < 300; i++) {
      // un carácter cambiado, uno de menos o basura en el medio
      const k = 2 + Math.floor(rng.next() * (bueno.length - 2));
      const c = alfabeto[Math.floor(rng.next() * alfabeto.length)];
      const texto = i % 3 === 0 ? bueno.slice(0, k) + c + bueno.slice(k + 1) : i % 3 === 1 ? bueno.slice(0, k) + bueno.slice(k + 1) : bueno.slice(0, k) + c + c + bueno.slice(k);
      try {
        const fc = await decodeCircuit(texto);
        expect(validateFree(fc), "lo que se acepta tiene que ser un circuito válido").toBeNull();
      } catch (e) {
        expect(e, texto).toBeInstanceOf(ShareError);
        rechazados++;
      }
    }
    expect(rechazados).toBeGreaterThan(100);
    // basura pura con el formato del link
    for (let i = 0; i < 200; i++) {
      let basura = "1.";
      for (let n = 1 + Math.floor(rng.next() * 200); n > 0; n--) basura += alfabeto[Math.floor(rng.next() * alfabeto.length)];
      await rechaza(basura);
    }
  });

  it("ida y vuelta de texto con Unicode y caracteres peligrosos", async () => {
    const titulo = "Medí Vₒ < 5 V & ¿qué? 😀";
    const consignas = ["<script>alert(1)</script>", "línea 2 «con comillas»"];
    const fc = setMeta(emptyFree(5), { title: titulo, tasks: consignas });
    const volvio = await decodeCircuit(await encodeCircuit(fc));
    expect(volvio.def.name).toBe(titulo);
    expect(volvio.def.tasks).toEqual(consignas);
    expect(volvio).toStrictEqual(fc);
  });

  it("la copia de «pasabajos» (las consignas más largas) entra en menos de 3000 caracteres", async () => {
    const fc = copyOf("pasabajos");
    expect(fc.def.tasks.join("\n").length).toBeGreaterThan(1000); // son las más largas de los guías
    const link = await encodeCircuit(fc);
    expect(link.length).toBeLessThan(3000);
  });
});

describe("Arranque por URL", () => {
  it("parseStartup: precedencia y teléfono", () => {
    expect(parseStartup("?practico=1.a&ejercicio=serie-1", false)).toEqual({ kind: "practico", payload: "1.a" });
    expect(parseStartup("?armado=1.a&ejercicio=serie-1", false)).toEqual({ kind: "armado", payload: "1.a" });
    expect(parseStartup("?practico=1.a&armado=1.b", false)).toEqual({ kind: "practico", payload: "1.a" });
    // en el teléfono el armado abre como práctico compartido
    expect(parseStartup("?armado=1.a", true)).toEqual({ kind: "practico", payload: "1.a" });
    expect(parseStartup("?armado=1.a", false)).toEqual({ kind: "armado", payload: "1.a" });
    expect(parseStartup("?practico=1.a", true)).toEqual({ kind: "practico", payload: "1.a" });
    expect(parseStartup("?ejercicio=serie-4821", false)).toEqual({ kind: "ejercicio", key: "serie-4821" });
    expect(parseStartup("?ejercicio=serie-4821", true)).toEqual({ kind: "ejercicio", key: "serie-4821" });
    expect(parseStartup("", false)).toBeNull();
    expect(parseStartup("", true)).toBeNull();
  });

  it("parseStartup: otros parámetros, sin el signo de pregunta y valores vacíos", () => {
    expect(parseStartup("?capture", false)).toBeNull();
    expect(parseStartup("?capture&armado=1.a", false)).toEqual({ kind: "armado", payload: "1.a" });
    expect(parseStartup("armado=1.a", false)).toEqual({ kind: "armado", payload: "1.a" });
    // un link de práctico sin datos es un link roto (el aviso lo da el decodificador); un ejercicio sin clave no existe
    expect(parseStartup("?practico=", false)).toEqual({ kind: "practico", payload: "" });
    expect(parseStartup("?ejercicio=", false)).toBeNull();
    expect(parseStartup("?ejercicio=&armado=1.a", false)).toEqual({ kind: "armado", payload: "1.a" });
  });
});

describe("validateFree", () => {
  const bueno = (): FreeCircuit => copyOf("emisor");
  const ok = (fc: FreeCircuit): void => expect(validateFree(fc)).toBeNull();
  const falla = (fc: FreeCircuit, razon: RegExp): void => expect(validateFree(fc)).toMatch(razon);
  const cambia = (editar: (fc: FreeCircuit) => void, razon: RegExp): void => {
    const fc = bueno();
    editar(fc);
    falla(fc, razon);
  };
  const resistor = (fc: FreeCircuit, id = "R1") => fc.def.parts.find((p) => p.id === id) as ResistorDef;
  const capacitor = (fc: FreeCircuit) => fc.def.parts.find((p) => p.id === "C1") as CapacitorDef;

  it("acepta las copias de todos los circuitos guía y el protoboard vacío", () => {
    for (const c of CIRCUITS) expect(validateFree(copyOf(c.id)), c.id).toBeNull();
    ok(emptyFree(1));
  });

  it("topes de largo: título, consignas y ítems, justo en el límite y uno más", () => {
    const fc = bueno();
    fc.def.name = "x".repeat(LIMITS.title);
    ok(fc);
    fc.def.name += "x";
    falla(fc, /título/i);

    const t = bueno();
    t.def.tasks = ["x".repeat(LIMITS.tasks)];
    ok(t);
    // el tope cuenta el texto como lo escribe el autor (una consigna por línea): 1997 + 2 + el salto de línea = 2000
    t.def.tasks = ["x".repeat(LIMITS.tasks - 3), "yy"];
    ok(t);
    t.def.tasks = ["x".repeat(LIMITS.tasks - 2), "yy"];
    falla(t, /consignas/i);

    ok(lleno(LIMITS.items));
    falla(lleno(LIMITS.items + 1), /ítems|piezas/i);
  });

  it("agujeros: fuera del protoboard, mal escritos y con ceros de más", () => {
    for (const mal of ["99z", "0a", "31a", "5k", "a5", "", "RT+:1", "RT+:7", "RT*:5", "5d ", "01a", "RT+:05"]) {
      cambia((fc) => (resistor(fc, "RC").legs.a = mal), /agujero/i);
    }
    cambia((fc) => (fc.def.jumpers[0].a = "99z"), /agujero/i);
    cambia((fc) => (fc.def.gen!.pos = "99z"), /agujero/i);
    cambia((fc) => (fc.def.gen!.neg = "RB-:1"), /agujero/i);
    cambia((fc) => (fc.def.scope!.ch1 = "99z"), /agujero/i);
    cambia((fc) => (fc.def.scope!.ch2 = "5k"), /agujero/i);
    cambia((fc) => (fc.def.scope!.gnd = "0a"), /agujero/i);
    // un agujero de riel bien escrito está bien
    const fc = bueno();
    resistor(fc, "RE").legs.b = "RB-:17";
    ok(fc);
  });

  it("superposiciones: patas, puentes, pinzas del generador y el cuerpo del potenciómetro", () => {
    // dos patas en el mismo agujero
    cambia((fc) => (resistor(fc, "R2").legs.a = resistor(fc, "R1").legs.b), /ocupado/i);
    // las dos patas de una pieza en el mismo agujero
    cambia((fc) => (resistor(fc, "R2").legs.a = resistor(fc, "R2").legs.b), /ocupado/i);
    // un puente sobre una pata
    cambia((fc) => (fc.def.jumpers[0].b = resistor(fc, "R1").legs.a), /ocupado/i);
    // una pinza del generador sobre una pata o sobre la otra pinza
    cambia((fc) => (fc.def.gen!.pos = resistor(fc, "R1").legs.a), /ocupado/i);
    cambia((fc) => (fc.def.gen!.neg = fc.def.gen!.pos), /ocupado/i);
    // las puntas del osciloscopio sí pueden ir sobre una pata
    const fc = bueno();
    fc.def.scope!.ch1 = resistor(fc, "R1").legs.a;
    ok(fc);

    // el cuerpo del pote: un resistor con una pata debajo del pote
    const base = emptyFree(1);
    const conPote = addPart(base, { kind: "pot", id: "P1", legs: { a: "10h", w: "12h", b: "14h" }, nominal: 10e3, pos: 0.5 });
    const cuerpo = footprint(conPote.def.parts[0]).filter((h) => !legHoles(conPote.def.parts[0]).includes(h));
    expect(cuerpo.length).toBeGreaterThan(3); // el pote tapa agujeros además de sus patas
    for (const h of cuerpo) {
      const roto = structuredClone(conPote);
      roto.def.parts.push({ kind: "resistor", id: "R1", legs: { a: h, b: "15j" }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample: 1 });
      roto.nextSample = 2;
      falla(roto, /ocupado/i);
    }
    // una pinza del generador sobre el cuerpo del pote
    const pinza = structuredClone(conPote);
    pinza.def.gen!.pos = cuerpo[0];
    falla(pinza, /ocupado/i);
    // un puente que pasa por encima también cuenta
    const puente = structuredClone(conPote);
    puente.def.jumpers.push({ id: "J1", a: cuerpo[0], b: "1a", color: WIRE.red });
    falla(puente, /ocupado/i);
  });

  it("forma de las piezas: largo máximo de las de dos patas, tres columnas seguidas para el TO-92 y salteadas para el pote", () => {
    const con2 = (kind: "resistor" | "diode" | "capacitor", a: string, b: string): FreeCircuit => {
      const base = emptyFree(1);
      const legs = kind === "diode" ? { a, k: b } : { a, b };
      const p = kind === "resistor" ? { kind, id: "R1", legs, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample: 1 } : kind === "diode" ? { kind, id: "D1", legs, type: "1N4007", sample: 1 } : { kind, id: "C1", legs, nominal: 100e-9, sample: 1 };
      return { ...base, def: { ...base.def, parts: [p as PartDef] }, nextSample: 2 };
    };
    for (const kind of ["resistor", "diode", "capacitor"] as const) {
      ok(con2(kind, "5d", "15d")); // 10 agujeros: justo lo que llega
      ok(con2(kind, "5a", "11d")); // en diagonal: hipotenusa de 6 y 3 pasos
      falla(con2(kind, "5d", "16d"), /lejos/); // 11
      falla(con2(kind, "5d", "20d"), /lejos/); // 15 columnas
      falla(con2(kind, "1a", "30j"), /lejos/);
      falla(con2(kind, "5a", "5j"), /lejos/); // 11 pasos de alto
      ok(con2(kind, "5e", "5f")); // pegadas, de un lado al otro del canal
    }
    // el mismo criterio que `checkPlacement` (que usa la bandeja): lo que no deja armar a mano tampoco se acepta
    for (const [a, b] of [["5d", "15d"], ["5d", "16d"], ["5a", "11d"], ["5a", "5j"], ["1a", "30j"]]) {
      expect(validateFree(con2("resistor", a, b)) === null, `${a}-${b}`).toBe(checkPlacement(emptyFree(1).def, [a, b]) === null);
    }

    const con3 = (kind: "bjt" | "pot", holes: [string, string, string]): FreeCircuit => {
      const base = emptyFree(1);
      const p =
        kind === "bjt"
          ? { kind, id: "Q1", legs: { c: holes[0], b: holes[1], e: holes[2] }, type: "BC547B", sample: 1 }
          : { kind, id: "P1", legs: { a: holes[0], w: holes[1], b: holes[2] }, nominal: 10e3, pos: 0.5, sample: 1 };
      return { ...base, def: { ...base.def, parts: [p as PartDef] }, nextSample: 2 };
    };
    // el TO-92: tres columnas seguidas
    ok(con3("bjt", ["10f", "11f", "12f"])); // de menor a mayor
    ok(con3("bjt", ["12f", "11f", "10f"])); // al revés (dado vuelta)
    ok(con3("bjt", ["28a", "29a", "30a"]));
    ok(con3("bjt", ["3j", "2j", "1j"]));
    falla(con3("bjt", ["10f", "12f", "14f"]), /columnas seguidas/); // separadas (como el pote)
    falla(con3("bjt", ["10f", "11f", "13f"]), /columnas seguidas/);
    falla(con3("bjt", ["10f", "11g", "12f"]), /columnas seguidas/); // otra fila
    falla(con3("bjt", ["10f", "11f", "12g"]), /columnas seguidas/);
    falla(con3("bjt", ["10f", "10g", "10h"]), /columnas seguidas/); // la misma columna
    falla(con3("bjt", ["10f", "10f", "11f"]), /columnas seguidas/);
    falla(con3("bjt", ["11f", "10f", "12f"]), /columnas seguidas/); // el del medio no va en el medio
    falla(con3("bjt", ["10f", "12f", "11f"]), /columnas seguidas/);
    falla(con3("bjt", ["10f", "11f", "10f"]), /columnas seguidas/);
    falla(con3("bjt", ["RT+:2", "RT+:3", "RT+:4"]), /columnas seguidas/); // los rieles no tienen fila a–j
    // el pote de 16 mm: columnas n, n+2 y n+4
    ok(con3("pot", ["10f", "12f", "14f"])); // de menor a mayor
    ok(con3("pot", ["14f", "12f", "10f"])); // al revés (girado 180°)
    ok(con3("pot", ["26a", "28a", "30a"]));
    // girado en el borde de abajo, la carcasa va hacia las filas de arriba; derecho, taparía el pin de la fuente
    ok(con3("pot", ["5j", "3j", "1j"]));
    falla(con3("pot", ["1j", "3j", "5j"]), /RB-:2 está ocupado/);
    falla(con3("pot", ["10f", "11f", "12f"]), /columnas salteadas/); // seguidas (como el TO-92)
    falla(con3("pot", ["10f", "12f", "15f"]), /columnas salteadas/);
    falla(con3("pot", ["10f", "12g", "14f"]), /columnas salteadas/); // otra fila
    falla(con3("pot", ["10f", "12f", "14g"]), /columnas salteadas/);
    falla(con3("pot", ["10f", "10g", "10h"]), /columnas salteadas/); // la misma columna
    falla(con3("pot", ["10f", "10f", "12f"]), /columnas salteadas/);
    falla(con3("pot", ["12f", "10f", "14f"]), /columnas salteadas/); // el del medio no va en el medio
    falla(con3("pot", ["10f", "14f", "12f"]), /columnas salteadas/);
    falla(con3("pot", ["10f", "12f", "10f"]), /columnas salteadas/);
    falla(con3("pot", ["RT+:2", "RT+:4", "RT+:6"]), /columnas salteadas/); // los rieles no tienen fila a–j
    // las piezas dadas vuelta que arma el modelo de edición siguen siendo válidas
    let fc = addPart(emptyFree(1), defaultPart(emptyFree(1), "bjt", ["10f", "11f", "12f"]));
    fc = flipPart(fc, "Q1");
    ok(fc);
    // las copias de los guías (incluidos los TO-92 y los potes) pasan: lo cubre «acepta las copias de todos los circuitos guía»
  });

  it("el potenciómetro entra en cualquier fila, de la a a la j", () => {
    for (const fila of "abcdefghij") {
      const fc = addPart(emptyFree(1), { kind: "pot", id: "P1", legs: { a: `10${fila}`, w: `12${fila}`, b: `14${fila}` }, nominal: 10e3, pos: 0.5 });
      ok(fc);
    }
  });

  it("ids: formato y unicidad entre piezas y puentes", () => {
    for (const id of ["<img", "", "1R", "R_1", "R1234567", "R 1", "Ñ1", "R1\n"]) cambia((fc) => (resistor(fc, "RC").id = id), /id/i);
    cambia((fc) => (resistor(fc, "R2").id = "R1"), /repetido/i);
    cambia((fc) => (fc.def.jumpers[0].id = "R1"), /repetido/i);
    cambia((fc) => (fc.def.jumpers[0].id = "<b>"), /id/i);
    const fc = bueno();
    resistor(fc, "RC").id = "X";
    resistor(fc, "R1").id = "Abc123";
    ok(fc);
  });

  it("valores de las listas del panel: resistores", () => {
    for (const v of [1234, 0, -1000, 9, 1.2e7, 1e8, 4700.5, NaN, Infinity]) cambia((fc) => (resistor(fc, "R1").spec.nominal = v), /valor/i);
    for (const v of [10, 12, 100, 4700, 8.2e6, 1e7, 8200, 330]) {
      const fc = bueno();
      resistor(fc, "R1").spec.nominal = v;
      ok(fc);
    }
    for (const t of [0.1, 0, 0.02, NaN]) cambia((fc) => (resistor(fc, "R1").spec.tolerance = t as 0.05), /tolerancia/i);
    for (const p of [0, 0.125, 3, 5, NaN]) cambia((fc) => (resistor(fc, "R1").spec.power = p as 1), /potencia/i);
    for (const t of [0.05, 0.01] as const) {
      for (const p of [0.25, 0.5, 1, 2] as const) {
        const fc = bueno();
        resistor(fc, "R1").spec.tolerance = t;
        resistor(fc, "R1").spec.power = p;
        ok(fc);
      }
    }
  });

  it("valores de las listas del panel: capacitores, potenciómetros, diodos y transistores", () => {
    for (const v of [123e-9, 0, 3e-9, 2e-3, -1e-6, NaN]) cambia((fc) => (capacitor(fc).nominal = v), /valor/i);
    for (const v of [1e-9, 100e-9, 470e-9, 1e-6, 1000e-6]) {
      const fc = bueno();
      capacitor(fc).nominal = v;
      ok(fc);
    }
    const pote = (nominal: number, pos?: number) =>
      addPart(emptyFree(1), { kind: "pot", id: "P1", legs: { a: "10d", w: "12d", b: "14d" }, nominal, ...(pos === undefined ? {} : { pos }), sample: 1 });
    ok(pote(10e3, 0));
    ok(pote(1e6, 1));
    ok(pote(2e3));
    for (const v of [12345, 0, 3e3]) falla(pote(v, 0.5), /valor/i);
    for (const pos of [-0.01, 1.01, NaN, Infinity]) falla(pote(10e3, pos), /posición/i);

    const diodo = (type: string) => addPart(emptyFree(1), { kind: "diode", id: "D1", legs: { a: "10d", k: "14d" }, type: type as "1N4007", sample: 1 });
    for (const t of ["1N4007", "led-rojo", "led-verde", "led-azul", "led-blanco", "BZX79-C5V1"]) ok(diodo(t));
    for (const t of ["1N4148", "", "LED-ROJO", "constructor", "__proto__", "toString"]) falla(diodo(t), /tipo/i);
    const bjt = (type: string) => addPart(emptyFree(1), { kind: "bjt", id: "Q1", legs: { c: "10d", b: "11d", e: "12d" }, type: type as BjtType, sample: 1 });
    ok(bjt("BC547B"));
    ok(bjt("2N2222A"));
    for (const t of ["BC548", "", "bc547b", "constructor"]) falla(bjt(t), /tipo/i);
  });

  it("fuente, generador y osciloscopio: rangos y listas", () => {
    for (const v of [0, 5, 30]) {
      const fc = bueno();
      fc.def.vset = v;
      ok(fc);
    }
    for (const v of [-0.1, 30.1, 31, NaN, Infinity]) cambia((fc) => (fc.def.vset = v), /fuente|tensión/i);
    for (const v of [0, 0.1, 3]) {
      const fc = bueno();
      fc.def.iset = v;
      ok(fc);
    }
    for (const v of [-0.1, 3.1, NaN, Infinity]) cambia((fc) => (fc.def.iset = v), /fuente|corriente/i);

    for (const w of ["sine", "square", "triangle"]) {
      const fc = bueno();
      fc.def.gen!.wave = w as "sine";
      ok(fc);
    }
    for (const w of ["saw", "", "constructor"]) cambia((fc) => (fc.def.gen!.wave = w as "sine"), /onda/i);
    for (const f of [0.1, 1000, 20000]) {
      const fc = bueno();
      fc.def.gen!.freq = f;
      ok(fc);
    }
    for (const f of [0, 0.05, 20001, 1e9, -5, NaN, Infinity]) cambia((fc) => (fc.def.gen!.freq = f), /frecuencia/i);
    for (const v of [-1, 20.5, NaN, Infinity]) cambia((fc) => (fc.def.gen!.vpp = v), /amplitud/i);
    for (const v of [-10.5, 10.5, NaN, Infinity]) cambia((fc) => (fc.def.gen!.offset = v), /offset/i);
    cambia((fc) => delete fc.def.gen, /generador/i);

    for (const t of [3e-3, 0, 2, NaN, 1e-7]) cambia((fc) => (fc.def.scope!.tdiv = t), /base de tiempo/i);
    for (const v of [3, 0, 20, NaN, 0.001]) cambia((fc) => (fc.def.scope!.ch[0].vdiv = v), /V\/div/i);
    for (const p of [-4.5, 4.5, NaN, Infinity]) cambia((fc) => (fc.def.scope!.ch[1].pos = p), /posición/i);
    for (const h of [1, -1, NaN, Infinity]) cambia((fc) => (fc.def.scope!.hpos = h), /posición/i);
    for (const l of [NaN, Infinity, -Infinity]) cambia((fc) => (fc.def.scope!.trig.level = l), /disparo/i);
    for (const c of ["XX", "", "dc", "constructor"]) cambia((fc) => (fc.def.scope!.ch[0].coupling = c as "DC"), /acoplamiento/i);
    for (const s of [2, -1, 0.5]) cambia((fc) => (fc.def.scope!.trig.src = s as 0), /canal/i);
    cambia((fc) => (fc.def.scope!.trig.slope = "x" as "rise"), /flanco/i);
    for (const c of ["DC", "AC", "GND"] as const) {
      const fc = bueno();
      fc.def.scope!.ch[0].coupling = c;
      ok(fc);
    }
  });

  it("colores de puentes, semilla y muestras", () => {
    cambia((fc) => (fc.def.jumpers[0].color = "#ff00ff"), /color/i);
    cambia((fc) => (fc.def.jumpers[0].color = "red"), /color/i);
    for (const s of [undefined, -1, 1.5, NaN, Infinity, 2 ** 53]) cambia((fc) => (fc.def.seed = s as number), /semilla/i);
    for (const s of [0, 1, 4242, 2 ** 32, 2 ** 40]) {
      const fc = bueno();
      fc.def.seed = s;
      ok(fc);
    }
    cambia((fc) => (fc.nextSample = 0), /muestra/i);
    cambia((fc) => (fc.nextSample = 1.5), /muestra/i);
    cambia((fc) => (fc.nextSample = NaN), /muestra/i);
    cambia((fc) => (resistor(fc, "R1").sample = -1), /muestra/i);
    cambia((fc) => (resistor(fc, "R1").sample = 0.5), /muestra/i);
    cambia((fc) => (resistor(fc, "R1").sample = fc.nextSample), /muestra/i);
    const sin = bueno();
    delete resistor(sin, "R1").sample; // sin muestra vale como 0: es la misma pieza para el sorteo
    ok(sin);
  });
});
