import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import { CIRCUITS, WIRE, isValidHole, partsOf, type BjtDef, type CapacitorDef, type CircuitDef, type DiodeDef, type PartDef, type PotDef, type ResistorDef } from "./circuits";
import {
  FREE_ID,
  ID_RE,
  LIMITS,
  POT_BODY,
  PSU_PIN,
  SHARED_ID,
  addJumper,
  addPart,
  checkPlacement,
  clearBoard,
  copyOfShared,
  defaultPart,
  emptyFree,
  flipPart,
  floatingRails,
  footprint,
  freeFromGuided,
  holePitch,
  jumperArc,
  jumperColor,
  nextId,
  occupancy,
  overlaps,
  removeItem,
  replacePart,
  setGenClip,
  setMeta,
  setPartValue,
  shortedParts,
  shortedStrips,
  snapshot,
  potLegHoles,
  stripName,
  threeLegHoles,
  validateFree,
  type FreeCircuit,
} from "./freebuild";

/** Copia libre de un circuito guía, como la que arma «Editar una copia». */
function copyOf(id: string, seed = 123): FreeCircuit {
  const b = new Bench();
  b.loadCircuit(id);
  return freeFromGuided(b, seed);
}
const part = <T extends PartDef>(fc: FreeCircuit, id: string): T => {
  const p = fc.def.parts.find((x) => x.id === id);
  if (!p) throw new Error(`No hay ${id}`);
  return p as T;
};
const resistor = (id: string, a: string, b: string): ResistorDef => ({
  kind: "resistor",
  id,
  legs: { a, b },
  spec: { nominal: 1000, tolerance: 0.05, power: 0.25 },
  sample: 1,
});
const pot = (id: string, a: string, w: string, b: string): PotDef => ({ kind: "pot", id, legs: { a, w, b }, nominal: 10000, sample: 1 });
/** Circuito libre con el tope de 60 puentes. */
function full(): FreeCircuit {
  let fc = emptyFree(1);
  for (let c = 1; c <= 30; c++) {
    fc = addJumper(fc, `${c}a`, `${c}b`);
    fc = addJumper(fc, `${c}c`, `${c}d`);
  }
  return fc;
}
const COLS = (cols: number[], rows: string[]) => cols.flatMap((c) => rows.map((r) => `${c}${r}`)).sort();

describe("Geometría del protoboard", () => {
  it("holePitch: columna en x; fila en y, con el hueco central y los rieles", () => {
    expect(holePitch("14a")).toEqual({ x: 14, y: 0 });
    expect(holePitch("3e")).toEqual({ x: 3, y: 4 });
    expect(holePitch("9f")).toEqual({ x: 9, y: 7 });
    expect(holePitch("30j")).toEqual({ x: 30, y: 11 });
    expect(holePitch("RT-:5")).toEqual({ x: 5, y: -3.5 });
    expect(holePitch("RT+:5")).toEqual({ x: 5, y: -2.5 });
    expect(holePitch("RB-:8")).toEqual({ x: 8, y: 13.5 });
    expect(holePitch("RB+:8")).toEqual({ x: 8, y: 14.5 });
    expect(() => holePitch("zz")).toThrow();
  });

  it("ningún circuito guía usa un agujero dos veces, contando la huella del pote", () => {
    for (const c of CIRCUITS) expect(overlaps(c), c.id).toEqual([]);
  });

  it("en los circuitos guía, ni los puentes ni las piezas de dos patas pasan por encima de la carcasa de un pote", () => {
    // en pasos y en el marco de cada pote (u a lo ancho, v hacia el eje), con la caja de POT_BODY agrandada 0,2 pasos
    const m = 0.2;
    const half = POT_BODY.w / 2 / 2.54 + m;
    const front = POT_BODY.front / 2.54 + m;
    const back = -POT_BODY.back / 2.54 - m;
    for (const c of CIRCUITS) {
      const segs: [string, string, string][] = [
        ...c.jumpers.map((j): [string, string, string] => [j.id, j.a, j.b]),
        ...c.parts.flatMap((p): [string, string, string][] => {
          const h = Object.values(p.legs) as string[];
          return h.length === 2 ? [[p.id, h[0], h[1]]] : [];
        }),
      ];
      for (const p of c.parts) {
        if (p.kind !== "pot") continue;
        const a = holePitch(p.legs.a);
        const b = holePitch(p.legs.b);
        const w = holePitch(p.legs.w);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const [rx, ry] = [(b.x - a.x) / len, (b.y - a.y) / len];
        const local = (h: string) => {
          const q = holePitch(h);
          return { u: (q.x - w.x) * rx + (q.y - w.y) * ry, v: (q.x - w.x) * -ry + (q.y - w.y) * rx };
        };
        for (const [id, h1, h2] of segs) {
          const s1 = local(h1);
          const s2 = local(h2);
          // el segmento entra en la caja si alguno de sus 200 puntos cae adentro
          const dentro = Array.from({ length: 201 }, (_, i) => i / 200).some((t) => {
            const u = s1.u + (s2.u - s1.u) * t;
            const v = s1.v + (s2.v - s1.v) * t;
            return Math.abs(u) < half && v > back && v < front;
          });
          expect(dentro, `${c.id}: ${id} sobre ${p.id}`).toBe(false);
        }
      }
    }
  });

  it("potLegHoles: las patas del pote van en las columnas n, n+2 y n+4 de una fila", () => {
    expect(potLegHoles("14j")).toEqual(["14j", "16j", "18j"]);
    expect(potLegHoles("26j")).toEqual(["26j", "28j", "30j"]);
    expect(potLegHoles("1a")).toEqual(["1a", "3a", "5a"]);
    expect(potLegHoles("27j")).toBeNull();
    expect(potLegHoles("RB-:5")).toBeNull();
    expect(potLegHoles("zz")).toBeNull();
  });

  it("la huella del pote es la carcasa de buildPot en cada fila, con las patas en 14, 16 y 18", () => {
    // a mano, con los y de las filas (a 0 … e 4, f 7 … j 11, RT+ −2,5, RB− 13,5, RB+ 14,5) y la carcasa (17 mm de
    // ancho, de 2,2 mm detrás a 8,8 mm delante de las patas): de y − 0,866 a y + 3,465 pasos y de la columna 12,65 a
    // la 19,35. En la fila de las patas tapa las columnas 13 a 19; en los rieles no hay agujeros en la 13 ni en la 19.
    const tapa: Record<string, string[]> = {
      a: ["b", "c", "d"],
      b: ["c", "d", "e"],
      c: ["d", "e"],
      d: ["e"],
      e: ["f"], // d (y = 3) queda 0,13 pasos afuera
      f: ["g", "h", "i"],
      g: ["h", "i", "j"],
      h: ["i", "j"],
      i: ["j"], // RB− (y = 13,5) queda 0,035 pasos afuera
      j: ["RB-"],
    };
    const todas = [13, 14, 15, 16, 17, 18, 19];
    for (const [row, cubre] of Object.entries(tapa)) {
      const esperado = [...todas.map((c) => `${c}${row}`), ...cubre.flatMap((r) => (r === "RB-" ? [14, 15, 16, 17, 18].map((c) => `RB-:${c}`) : todas.map((c) => `${c}${r}`)))];
      const fp = footprint(pot("P1", `14${row}`, `16${row}`, `18${row}`));
      expect([...fp].sort(), `patas en ${row}`).toEqual(esperado.sort());
      expect(fp.every(isValidHole), `patas en ${row}`).toBe(true);
      expect(new Set(fp).size, `patas en ${row}`).toBe(fp.length);
    }
    // con las patas en j: 12 agujeros, y quedan libres la fila i y el riel + de abajo
    const j = footprint(pot("P1", "14j", "16j", "18j"));
    expect(j).toHaveLength(12);
    expect(j).not.toContain("16i");
    expect(j).not.toContain("RB+:16");
  });

  it("la huella sigue a la carcasa si el pote está girado, y solo cuenta los agujeros que existen", () => {
    // con a en la columna mayor el pote está girado 180°: la carcasa va hacia el riel + de arriba (RT− queda afuera)
    const arriba = footprint(pot("P1", "18a", "16a", "14a"));
    expect(arriba).toHaveLength(12);
    expect([...arriba].sort()).toEqual([...[13, 14, 15, 16, 17, 18, 19].map((c) => `${c}a`), ...[14, 15, 16, 17, 18].map((c) => `RT+:${c}`)].sort());
    expect([...footprint(pot("P1", "18j", "16j", "14j"))].sort()).toEqual(COLS([13, 14, 15, 16, 17, 18, 19], ["g", "h", "i", "j"]));
    // en el borde: lo que cae fuera del protoboard no cuenta, y la carcasa tapa RB-:2, el pin de la fuente
    const borde = footprint(pot("P1", "1j", "3j", "5j"));
    expect(borde.every(isValidHole)).toBe(true);
    expect([...borde].sort()).toEqual([...COLS([1, 2, 3, 4, 5, 6], ["j"]), ...[2, 3, 4, 5, 6].map((c) => `RB-:${c}`)].sort());
    expect(checkPlacement(emptyFree(1).def, borde)).toBe("El agujero RB-:2 ya está ocupado por la fuente.");
  });

  it("pote con patas en la fila a: se acepta y su carcasa ocupa b, c y d", () => {
    const fc = emptyFree(1);
    const p = defaultPart(fc, "pot", ["14a", "16a", "18a"]);
    expect(checkPlacement(fc.def, footprint(p))).toBeNull();
    const con = addPart(fc, p);
    expect(con.def.parts).toHaveLength(1);
    expect(checkPlacement(con.def, ["15c", "20a"])).toBe("El agujero 15c ya está ocupado por P1.");
    expect(checkPlacement(con.def, ["RT+:15", "20a"])).toBeNull();
  });

  it("validateFree: el pote va en columnas salteadas y el TO-92 en seguidas", () => {
    const con = (p: PartDef): FreeCircuit => {
      const fc = emptyFree(1);
      fc.def.parts.push(p);
      fc.nextSample = 2;
      return fc;
    };
    const salteadas = "La pieza P1 tiene que ir en una misma fila, con las patas en columnas salteadas (n, n+2 y n+4).";
    expect(validateFree(con(pot("P1", "10h", "11h", "12h")))).toBe(salteadas);
    expect(validateFree(con(pot("P1", "10h", "12h", "14g")))).toBe(salteadas);
    expect(validateFree(con(pot("P1", "10h", "12h", "15h")))).toBe(salteadas);
    expect(validateFree(con(pot("P1", "10h", "12h", "14h")))).toBeNull();
    expect(validateFree(con(pot("P1", "14h", "12h", "10h")))).toBeNull();
    const q: BjtDef = { kind: "bjt", id: "Q1", legs: { c: "10f", b: "12f", e: "14f" }, type: "BC547B", sample: 1 };
    expect(validateFree(con(q))).toBe("La pieza Q1 tiene que ir en tres columnas seguidas de la misma fila.");
  });

  it("footprint de las demás piezas son sus patas", () => {
    expect(footprint(resistor("R1", "14d", "14g"))).toEqual(["14d", "14g"]);
    const q: BjtDef = { kind: "bjt", id: "Q1", legs: { c: "13f", b: "14f", e: "15f" }, type: "BC547B" };
    expect([...footprint(q)].sort()).toEqual(["13f", "14f", "15f"]);
  });

  it("threeLegHoles", () => {
    expect(threeLegHoles("14f")).toEqual(["14f", "15f", "16f"]);
    expect(threeLegHoles("28j")).toEqual(["28j", "29j", "30j"]);
    expect(threeLegHoles("29c")).toBeNull();
    expect(threeLegHoles("RT+:5")).toBeNull();
    expect(threeLegHoles("RB-:7")).toBeNull();
  });

  it("occupancy dice quién usa cada agujero (patas, huella del pote, puentes y pinzas del generador)", () => {
    const o = occupancy(CIRCUITS.find((c) => c.id === "rectificador")!);
    expect(o.get("12d")).toBe("D1");
    expect(o.get("13j")).toBe("J1");
    expect(o.get("12a")).toBe("gen+");
    expect(o.get("RB-:28")).toBe("gen-");
    expect(o.get("20a")).toBeUndefined();
    const p = occupancy(CIRCUITS.find((c) => c.id === "pote")!);
    expect(p.get("25j")).toBe("P1");
    expect(p.get("RB-:26")).toBe("P1");
    expect(p.has("25i")).toBe(false);
  });

  it("overlaps marca los agujeros usados dos veces", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "resistor", ["14d", "14g"]));
    const dup: CircuitDef = { ...fc.def, jumpers: [{ id: "J1", a: "14d", b: "20a", color: WIRE.red }] };
    expect(overlaps(dup)).toEqual(["14d"]);
    // un pote encima de la pata de otra pieza: la huella también cuenta
    const sobre: CircuitDef = { ...fc.def, parts: [resistor("R1", "15j", "20j"), pot("P1", "14j", "16j", "18j")] };
    expect(overlaps(sobre)).toEqual(["15j"]);
  });
});

describe("checkPlacement", () => {
  const ohm = () => copyOf("ohm").def; // R1 14d–14g, J1 RT+:14–14a, J2 14j–RB-:14

  it("da el mensaje exacto", () => {
    const def = ohm();
    expect(checkPlacement(def, ["20a", "22a"])).toBeNull();
    expect(checkPlacement(def, ["31a", "22a"])).toBe("Fuera del protoboard.");
    expect(checkPlacement(def, ["RT+:7"])).toBe("Fuera del protoboard."); // sin agujero de riel en la columna 7
    expect(checkPlacement(def, ["14d", "20a"])).toBe("El agujero 14d ya está ocupado por R1.");
    expect(checkPlacement(def, ["20a", "RT+:14"])).toBe("El agujero RT+:14 ya está ocupado por J1.");
    expect(checkPlacement(def, ["20a", "20a"])).toBe("Las dos patas no pueden ir en el mismo agujero.");
    expect(checkPlacement(def, ["1a", "12a"])).toBe("Demasiado largo: las patas no llegan (máx. 10 agujeros).");
    expect(checkPlacement(def, ["1a", "11a"])).toBeNull(); // justo 10 pasos
    const lleno = full();
    expect(lleno.def.jumpers).toHaveLength(LIMITS.items);
    expect(checkPlacement(lleno.def, ["1e", "1f"])).toBe("Llegaste al máximo de 60 piezas y puentes.");
  });

  it("los agujeros de los pines de la fuente (RT+:2 y RB−:2) están ocupados por la fuente", () => {
    // los cables de la fuente terminan en un pin clavado ahí (PSU_PIN): ni una pata ni un puente entran
    expect(PSU_PIN).toEqual({ "psu+": "RT+:2", "psu-": "RB-:2" });
    for (const h of Object.values(PSU_PIN)) expect(checkPlacement(emptyFree(1).def, [h])).toMatch(/la fuente/);
    const fc = emptyFree(1);
    expect(checkPlacement(fc.def, ["RT+:2", "5a"], undefined, { jumper: true })).toBe("El agujero RT+:2 ya está ocupado por la fuente.");
    expect(checkPlacement(fc.def, ["5j", "RB-:2"])).toBe("El agujero RB-:2 ya está ocupado por la fuente.");
    expect(checkPlacement(fc.def, ["RB-:2"], "gen-")).toBe("El agujero RB-:2 ya está ocupado por la fuente.");
    expect(occupancy(fc.def).get("RT+:2")).toBe("la fuente");
    expect(occupancy(fc.def).get("RB-:2")).toBe("la fuente");
    expect(() => addJumper(fc, "RT+:2", "2a")).toThrow("El agujero RT+:2 ya está ocupado por la fuente.");
    expect(() => setGenClip(fc, "neg", "RB-:2")).toThrow("ocupado por la fuente");
    // los otros agujeros de esos rieles siguen libres, y un link con una pata en el pin no valida
    expect(checkPlacement(fc.def, ["RT+:3", "3a"], undefined, { jumper: true })).toBeNull();
    const linked: FreeCircuit = { ...fc, def: { ...fc.def, jumpers: [{ id: "J1", a: "RT+:2", b: "2a", color: WIRE.red }] } };
    expect(validateFree(linked)).toBe("El agujero RT+:2 está ocupado por más de una pieza.");
    // ningún circuito guía usa esos agujeros: sus copias siguen validando (los links ?ejercicio= no pasan por acá)
    for (const c of CIRCUITS) expect(overlaps(c), c.id).toEqual([]);
  });

  it("la pinza del generador y la huella del pote también ocupan", () => {
    const rect = CIRCUITS.find((c) => c.id === "rectificador")!;
    expect(checkPlacement(rect, ["12a"])).toBe("El agujero 12a ya está ocupado por gen+.");
    const pote = CIRCUITS.find((c) => c.id === "pote")!;
    expect(checkPlacement(pote, ["RB-:26"])).toBe("El agujero RB-:26 ya está ocupado por P1.");
  });

  it("con ignore, el ítem que se mueve no se ocupa a sí mismo ni cuenta para el tope", () => {
    const def = ohm();
    expect(checkPlacement(def, ["14d", "14g"])).toBe("El agujero 14d ya está ocupado por R1.");
    expect(checkPlacement(def, ["14d", "14g"], "R1")).toBeNull();
    expect(checkPlacement(def, ["14d", "14g"], "J1")).toBe("El agujero 14d ya está ocupado por R1.");
    expect(checkPlacement(def, ["14a"], "gen+")).toBe("El agujero 14a ya está ocupado por J1.");
    const lleno = full();
    expect(checkPlacement(lleno.def, ["1e", "1f"], "J1")).toBeNull(); // mover uno no suma ítems
    expect(checkPlacement(lleno.def, ["1e"], "gen+")).toBeNull(); // las pinzas no son ítems
  });

  it("los puentes no tienen tope de largo", () => {
    const def = ohm();
    expect(checkPlacement(def, ["1a", "30a"])).toBe("Demasiado largo: las patas no llegan (máx. 10 agujeros).");
    expect(checkPlacement(def, ["1a", "30a"], undefined, { jumper: true })).toBeNull();
    expect(checkPlacement(def, ["20a", "20a"], undefined, { jumper: true })).toBe("Las dos patas no pueden ir en el mismo agujero.");
  });
});

describe("Ids, valores por defecto y alta de piezas", () => {
  it("ids automáticos: saltean los de una copia de «llave» (RC, RB, LED1, J1–J4)", () => {
    const fc = copyOf("llave");
    expect(defaultPart(fc, "resistor", ["1a", "1b"]).id).toBe("R1");
    expect(defaultPart(fc, "led", ["1a", "1b"]).id).toBe("LED2");
    expect(nextId(fc.def, "J")).toBe("J5");
    expect(defaultPart(fc, "bjt", ["1a", "2a", "3a"]).id).toBe("Q2");
    expect(defaultPart(fc, "diode", ["1a", "1b"]).id).toBe("D1");
    expect(defaultPart(fc, "capacitor", ["1a", "1b"]).id).toBe("C1");
    expect(defaultPart(fc, "pot", ["1a", "2a", "3a"]).id).toBe("P1");
  });

  it("nextId rellena el primer hueco y cuenta los puentes", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "resistor", ["2a", "2d"]));
    fc = addPart(fc, defaultPart(fc, "resistor", ["4a", "4d"]));
    expect(fc.def.parts.map((p) => p.id)).toEqual(["R1", "R2"]);
    fc = removeItem(fc, "R1");
    expect(nextId(fc.def, "R")).toBe("R1");
    fc = addJumper(fc, "6a", "6b");
    expect(fc.def.jumpers[0].id).toBe("J1");
    expect(nextId(fc.def, "J")).toBe("J2");
    // todos cumplen el formato del link
    for (const id of ["R1", "LED12", "Q60", "J59"]) expect(ID_RE.test(id)).toBe(true);
  });

  it("los valores por defecto son los de la tabla del spec", () => {
    let fc = emptyFree(1);
    fc = { ...fc, nextSample: 7 };
    const r = defaultPart(fc, "resistor", ["1a", "1d"]) as ResistorDef;
    expect(r).toEqual({ kind: "resistor", id: "R1", legs: { a: "1a", b: "1d" }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample: 7 });
    expect(defaultPart(fc, "led", ["2a", "2b"])).toEqual({ kind: "diode", id: "LED1", legs: { a: "2a", k: "2b" }, type: "led-rojo", sample: 7 });
    expect(defaultPart(fc, "diode", ["3a", "3b"])).toEqual({ kind: "diode", id: "D1", legs: { a: "3a", k: "3b" }, type: "1N4007", sample: 7 });
    expect(defaultPart(fc, "capacitor", ["4a", "4b"])).toEqual({ kind: "capacitor", id: "C1", legs: { a: "4a", b: "4b" }, nominal: 100e-9, sample: 7 });
    // BC547B: C-B-E de izquierda a derecha, con la primera pata en la columna más chica
    expect(defaultPart(fc, "bjt", ["5f", "6f", "7f"])).toEqual({ kind: "bjt", id: "Q1", legs: { c: "5f", b: "6f", e: "7f" }, type: "BC547B", sample: 7 });
    expect(defaultPart(fc, "pot", ["8f", "10f", "12f"])).toEqual({ kind: "pot", id: "P1", legs: { a: "8f", w: "10f", b: "12f" }, nominal: 10000, pos: 0.5, sample: 7 });
  });

  it("emptyFree: protoboard vacío con la fuente en 5 V / 0,1 A y el generador sin pinzas", () => {
    const fc = emptyFree(42);
    expect(fc).toEqual({
      def: {
        id: FREE_ID,
        name: "Mi circuito",
        group: "Armado libre",
        description: "",
        vset: 5,
        iset: 0.1,
        parts: [],
        gen: { wave: "sine", freq: 1000, vpp: 1, offset: 0 },
        jumpers: [],
        tasks: [],
        seed: 42,
      },
      nextSample: 1,
      hidden: false,
    });
    expect(FREE_ID).toBe("libre");
    expect(SHARED_ID).toBe("practico");
  });

  it("addPart suma la pieza sin tocar el original, y el contador de muestras solo crece", () => {
    const fc = emptyFree(1);
    const p = defaultPart(fc, "resistor", ["14d", "14g"]);
    expect(p.sample).toBe(1);
    const fc2 = addPart(fc, p);
    expect(fc.def.parts).toHaveLength(0);
    expect(fc.nextSample).toBe(1);
    expect(fc2.def.parts).toHaveLength(1);
    expect(fc2.nextSample).toBe(2);
    // el siguiente ya sale con otra muestra
    const p2 = defaultPart(fc2, "resistor", ["16d", "16g"]);
    expect(p2.sample).toBe(2);
    // al volver a clavar una pieza movida con su muestra vieja, el contador no baja
    const fc3 = addPart(addPart(fc2, p2), { ...resistor("R3", "20d", "20g"), sample: 1 });
    expect(fc3.nextSample).toBe(3);
    // mutar la pieza que se pasó no cambia el circuito
    (p as ResistorDef).legs.a = "1a";
    expect(part<ResistorDef>(fc2, "R1").legs.a).toBe("14d");
  });

  it("addPart y addJumper tiran el mensaje de checkPlacement", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "resistor", ["14d", "14g"]));
    expect(() => addPart(fc, resistor("R9", "14d", "20a"))).toThrow("El agujero 14d ya está ocupado por R1.");
    expect(() => addPart(fc, resistor("R9", "1a", "40a"))).toThrow("Fuera del protoboard.");
    expect(() => addPart(fc, resistor("R9", "1a", "13a"))).toThrow("Demasiado largo: las patas no llegan (máx. 10 agujeros).");
    expect(() => addJumper(fc, "14g", "20a")).toThrow("El agujero 14g ya está ocupado por R1.");
    expect(() => addJumper(fc, "3a", "3a")).toThrow("Las dos patas no pueden ir en el mismo agujero.");
    // un puente puede ser largo
    expect(addJumper(fc, "1a", "30a").def.jumpers).toHaveLength(1);
    // una pieza que no cabe en el protoboard no deja rastro
    expect(fc.def.parts).toHaveLength(1);
  });
});

describe("Puentes", () => {
  it("color de los puentes", () => {
    let fc = emptyFree(1);
    fc = addJumper(fc, "RT+:5", "5a");
    expect(fc.def.jumpers[0].color).toBe(WIRE.red);
    fc = addJumper(fc, "8a", "RB-:8");
    expect(fc.def.jumpers[1].color).toBe(WIRE.black);
    // los dos sin riel: amarillo, verde, azul, naranja y de nuevo amarillo
    const colores: string[] = [];
    for (let c = 10; c <= 18; c += 2) {
      fc = addJumper(fc, `${c}a`, `${c}b`);
      colores.push(fc.def.jumpers[fc.def.jumpers.length - 1].color);
    }
    expect(colores).toEqual([WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange, WIRE.yellow]);
    // si un extremo va a un riel +, rojo aunque el otro vaya a un riel −
    expect(jumperColor(fc.def, "RT+:20", "RB-:20")).toBe(WIRE.red);
    expect(jumperColor(fc.def, "RB+:20", "20a")).toBe(WIRE.red);
    expect(jumperColor(fc.def, "RT-:20", "20a")).toBe(WIRE.black);
  });

  it("el arco es determinístico, simétrico y crece con el largo", () => {
    expect(jumperArc("5a", "9a")).toBe(jumperArc("5a", "9a"));
    expect(jumperArc("9a", "5a")).toBe(jumperArc("5a", "9a"));
    const largos = ["6a", "8a", "12a", "20a", "30a"].map((h) => jumperArc("5a", h));
    for (let i = 1; i < largos.length; i++) expect(largos[i]).toBeGreaterThan(largos[i - 1]);
    expect(largos[0]).toBeGreaterThan(0);
    expect(largos[largos.length - 1]).toBeLessThan(30); // mm: un cable razonable
    // un puente de arriba abajo en la misma columna es más largo que uno al lado
    expect(jumperArc("5a", "5j")).toBeGreaterThan(jumperArc("5a", "6a"));
  });

  it("addJumper guarda el arco calculado y no marca el puente como quitado", () => {
    const fc = addJumper(emptyFree(1), "5a", "20a");
    const j = fc.def.jumpers[0];
    expect(j).toMatchObject({ id: "J1", a: "5a", b: "20a", arc: jumperArc("5a", "20a") });
    expect(j.present ?? true).toBe(true);
  });
});

describe("Editar piezas", () => {
  it("flipPart intercambia a/k, a/b solo en el electrolítico y c/e", () => {
    const rect = copyOf("rectificador"); // D1 12d→12g, C1 electrolítico 12i/13i
    const d = part<DiodeDef>(flipPart(rect, "D1"), "D1");
    expect(d.legs).toEqual({ a: "12g", k: "12d" });
    expect(part<CapacitorDef>(flipPart(rect, "C1"), "C1").legs).toEqual({ a: "13i", b: "12i" });
    // y no cambia el original
    expect(part<DiodeDef>(rect, "D1").legs).toEqual({ a: "12d", k: "12g" });
    // dos veces vuelve a donde estaba
    expect(part<DiodeDef>(flipPart(flipPart(rect, "D1"), "D1"), "D1").legs).toEqual({ a: "12d", k: "12g" });

    // el cerámico no tiene polaridad
    const rc = copyOf("rc");
    expect(part<CapacitorDef>(flipPart(rc, "C1"), "C1").legs).toEqual({ a: "14e", b: "14f" });
    // un resistor tampoco
    expect(part<ResistorDef>(flipPart(rc, "R1"), "R1").legs).toEqual({ a: "8d", b: "14d" });

    const llave = copyOf("llave");
    expect(part<BjtDef>(flipPart(llave, "Q1"), "Q1").legs).toEqual({ c: "15f", b: "14f", e: "13f" });
    // el LED de la llave (a: 12i, k: 13i)
    expect(part<DiodeDef>(flipPart(llave, "LED1"), "LED1").legs).toEqual({ a: "13i", k: "12i" });
  });

  it("setPartValue de BC547B a 2N2222A intercambia C y E en las patas; replacePart da sample nuevo; setPartValue lo conserva", () => {
    const llave = copyOf("llave"); // Q1: C 13f, B 14f, E 15f; nextSample = 5
    const q0 = part<BjtDef>(llave, "Q1");
    expect(q0.legs).toEqual({ c: "13f", b: "14f", e: "15f" });
    const a = setPartValue(llave, "Q1", { type: "2N2222A" });
    const qa = part<BjtDef>(a, "Q1");
    expect(qa.type).toBe("2N2222A");
    expect(qa.legs).toEqual({ c: "15f", b: "14f", e: "13f" });
    expect(qa.sample).toBe(q0.sample);
    expect(a.nextSample).toBe(llave.nextSample);
    // pasar al mismo tipo no toca las patas, y volver al BC547B las restituye
    expect(part<BjtDef>(setPartValue(a, "Q1", { type: "2N2222A" }), "Q1").legs).toEqual(qa.legs);
    expect(part<BjtDef>(setPartValue(a, "Q1", { type: "BC547B" }), "Q1").legs).toEqual(q0.legs);
    // el original queda como estaba
    expect(q0.type).toBe("BC547B");

    const r = replacePart(llave, "Q1");
    expect(part<BjtDef>(r, "Q1").sample).toBe(llave.nextSample);
    expect(r.nextSample).toBe(llave.nextSample + 1);
    // las otras no cambian de muestra
    for (const id of ["RC", "RB", "LED1"]) expect(part(r, id).sample).toBe(part(llave, id).sample);
    expect(part<BjtDef>(r, "Q1").legs).toEqual(q0.legs);
    // cambiar el valor después de reemplazar conserva la muestra nueva
    expect(part<BjtDef>(setPartValue(r, "Q1", { type: "2N2222A" }), "Q1").sample).toBe(llave.nextSample);
  });

  it("setPartValue cambia el valor de cada tipo de pieza y conserva la muestra", () => {
    const fc = copyOf("salida"); // RC 100 Ω ±1 %, RB, Q1, P2, P1
    const rc0 = part<ResistorDef>(fc, "RC");
    const a = part<ResistorDef>(setPartValue(fc, "RC", { nominal: 2200 }), "RC");
    expect(a.spec).toEqual({ nominal: 2200, tolerance: 0.01, power: 0.25 });
    expect(a.sample).toBe(rc0.sample);
    const b = part<ResistorDef>(setPartValue(fc, "RC", { tolerance: 0.05, power: 1 }), "RC");
    expect(b.spec).toEqual({ nominal: 100, tolerance: 0.05, power: 1 });
    const p = part<PotDef>(setPartValue(fc, "P1", { nominal: 50e3, pos: 0.9 }), "P1");
    expect(p.nominal).toBe(50e3);
    expect(p.pos).toBe(0.9);
    expect(p.legs).toEqual({ a: "24j", w: "26j", b: "28j" });
    expect(part<PotDef>(setPartValue(fc, "P1", { pos: 7 }), "P1").pos).toBe(1);
    expect(part<PotDef>(setPartValue(fc, "P1", { pos: -1 }), "P1").pos).toBe(0);
    const zener = copyOf("zener");
    expect(part<DiodeDef>(setPartValue(zener, "DZ1", { type: "1N4007" }), "DZ1").type).toBe("1N4007");
    expect(part<CapacitorDef>(setPartValue(copyOf("rc"), "C1", { nominal: 47e-6 }), "C1").nominal).toBe(47e-6);
    // un tipo que no es de la pieza se ignora
    expect(part<DiodeDef>(setPartValue(zener, "DZ1", { type: "BC547B" }), "DZ1").type).toBe("BZX79-C5V1");
    // un id que no existe no cambia nada
    expect(setPartValue(fc, "X9", { nominal: 1 })).toBe(fc);
  });

  it("removeItem libera los agujeros", () => {
    const fc = copyOf("ohm");
    expect(checkPlacement(fc.def, ["14d", "14g"])).not.toBeNull();
    const sin = removeItem(fc, "R1");
    expect(sin.def.parts).toHaveLength(0);
    expect(occupancy(sin.def).has("14d")).toBe(false);
    expect(checkPlacement(sin.def, ["14d", "14g"])).toBeNull();
    // los puentes también
    const sinJ = removeItem(fc, "J1");
    expect(sinJ.def.jumpers.map((j) => j.id)).toEqual(["J2"]);
    expect(checkPlacement(sinJ.def, ["RT+:14"])).toBeNull();
    // el original no se toca; un id desconocido no cambia nada
    expect(fc.def.parts).toHaveLength(1);
    expect(fc.def.jumpers).toHaveLength(2);
    expect(removeItem(fc, "X9")).toBe(fc);
  });
});

describe("Pinzas del generador y datos del circuito", () => {
  it("setGenClip pone y saca las pinzas, y respeta la ocupación", () => {
    let fc = emptyFree(1);
    fc = setGenClip(fc, "pos", "12a");
    fc = setGenClip(fc, "neg", "RB-:28");
    expect(fc.def.gen).toEqual({ pos: "12a", neg: "RB-:28", wave: "sine", freq: 1000, vpp: 1, offset: 0 });
    expect(occupancy(fc.def).get("12a")).toBe("gen+");
    expect(() => addJumper(fc, "12a", "13a")).toThrow("El agujero 12a ya está ocupado por gen+.");
    // mover la pinza a otro agujero libera el anterior
    const mov = setGenClip(fc, "pos", "20a");
    expect(mov.def.gen!.pos).toBe("20a");
    expect(occupancy(mov.def).has("12a")).toBe(false);
    // dejarla en el mismo lugar no es un choque consigo misma
    expect(setGenClip(fc, "pos", "12a").def.gen!.pos).toBe("12a");
    // no entra en un agujero ocupado por otra cosa (ni por la otra pinza)
    expect(() => setGenClip(fc, "pos", "RB-:28")).toThrow("El agujero RB-:28 ya está ocupado por gen-.");
    // soltarla deja el generador con la otra pinza y sin la clave
    const suelta = setGenClip(fc, "pos", null);
    expect(suelta.def.gen).toEqual({ neg: "RB-:28", wave: "sine", freq: 1000, vpp: 1, offset: 0 });
    expect("pos" in suelta.def.gen!).toBe(false);
    expect(fc.def.gen!.pos).toBe("12a");
  });

  it("setMeta cambia título, consignas y tapado sin tocar el original", () => {
    const fc = emptyFree(1);
    const tareas = ["Medí R1.", "Medí R2."];
    const a = setMeta(fc, { title: "Divisor", tasks: tareas, hidden: true });
    expect(a.def.name).toBe("Divisor");
    expect(a.def.tasks).toEqual(["Medí R1.", "Medí R2."]);
    expect(a.hidden).toBe(true);
    tareas.push("otra");
    expect(a.def.tasks).toHaveLength(2);
    expect(fc.def.name).toBe("Mi circuito");
    expect(fc.def.tasks).toEqual([]);
    expect(fc.hidden).toBe(false);
    // lo que no se pasa queda como estaba
    const b = setMeta(a, { title: "Otro" });
    expect(b.def.tasks).toEqual(["Medí R1.", "Medí R2."]);
    expect(b.hidden).toBe(true);
  });
});

describe("Pistas", () => {
  it("floatingRails: una pata en RT− sin puente a RB− lo marca; con el puente RT−→RB−, no", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "resistor", ["RT-:5", "5a"]));
    expect(floatingRails(fc.def)).toEqual(["RT-"]);
    const con = addJumper(fc, "RT-:10", "RB-:10");
    expect(floatingRails(con.def)).toEqual([]);
    // a través de otra tira: RT− → 20a, 20b (misma tira) → RB−
    let via = addJumper(fc, "RT-:10", "20a");
    expect(floatingRails(via.def)).toEqual(["RT-"]);
    via = addJumper(via, "20b", "RB-:20");
    expect(floatingRails(via.def)).toEqual([]);
    // un puente quitado no conecta
    const quitado: CircuitDef = { ...con.def, jumpers: con.def.jumpers.map((j) => ({ ...j, present: false })) };
    expect(floatingRails(quitado)).toEqual(["RT-"]);
  });

  it("floatingRails: un circuito que no toca RB+ no lo marca, y una pinza o un puente cuentan como tocar", () => {
    expect(floatingRails(emptyFree(1).def)).toEqual([]);
    const solo = addPart(emptyFree(1), defaultPart(emptyFree(1), "resistor", ["RT-:5", "5a"]));
    expect(floatingRails(solo.def)).not.toContain("RB+");
    // una pinza del generador en RB+
    const pinza = setGenClip(emptyFree(1), "neg", "RB+:5");
    expect(floatingRails(pinza.def)).toEqual(["RB+"]);
    // un puente que lleva el riel a RT+ lo conecta con la fuente
    expect(floatingRails(addJumper(pinza, "RB+:9", "RT+:9").def)).toEqual([]);
    // un puente entre RT− y RB+ tampoco los une a la fuente
    expect(floatingRails(addJumper(emptyFree(1), "RT-:3", "RB+:3").def)).toEqual(["RT-", "RB+"]);
    // RT+ y RB− son los de la fuente: nunca están sueltos
    expect(floatingRails(addJumper(emptyFree(1), "RT+:3", "RB-:3").def)).toEqual([]);
    // ningún circuito guía tiene un riel suelto
    for (const c of CIRCUITS) expect(floatingRails(c), c.id).toEqual([]);
  });

  it("shortedParts: R1 en 14a–14c está en corto; en 14d–14g, no", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, resistor("R1", "14a", "14c"));
    expect(shortedParts(fc.def)).toEqual(["R1"]);
    fc = removeItem(fc, "R1");
    fc = addPart(fc, resistor("R1", "14d", "14g"));
    expect(shortedParts(fc.def)).toEqual([]);
  });

  it("shortedParts: vale para dos patas cualesquiera de un TO-92 o un pote, y para un riel", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, { kind: "bjt", id: "Q1", legs: { c: "14f", b: "14g", e: "16f" }, type: "BC547B", sample: 1 });
    fc = addPart(fc, pot("P1", "20f", "22f", "24f"));
    fc = addPart(fc, resistor("R1", "RT+:3", "RT+:4"));
    fc = addPart(fc, resistor("R2", "RB-:3", "3j"));
    expect(shortedParts(fc.def)).toEqual(["Q1", "R1"]);
    // ningún circuito guía tiene una pieza en corto
    for (const c of CIRCUITS) expect(shortedParts(c), c.id).toEqual([]);
  });
});

describe("Nombre de la tira y piezas en corto", () => {
  it("stripName: las filas a–e y f–j de una columna son tiras distintas, y los rieles se nombran por polo y lado", () => {
    expect(stripName("14a")).toBe("14a–e");
    expect(stripName("14e")).toBe("14a–e");
    expect(stripName("14f")).toBe("14f–j");
    expect(stripName("14j")).toBe("14f–j");
    expect(stripName("3c")).toBe("3a–e");
    expect(stripName("30h")).toBe("30f–j");
    expect(stripName("RT+:5")).toBe("riel + superior");
    expect(stripName("RT-:5")).toBe("riel − superior");
    expect(stripName("RB+:9")).toBe("riel + inferior");
    expect(stripName("RB-:9")).toBe("riel − inferior");
    expect(() => stripName("zz")).toThrow("Agujero inválido: zz");
  });

  it("shortedStrips: da el id, la tira y si la pieza tiene tres patas", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, resistor("R1", "14a", "14c"));
    fc = addPart(fc, resistor("R2", "20f", "20h"));
    fc = addPart(fc, resistor("R3", "RT+:3", "RT+:4"));
    fc = addPart(fc, resistor("R4", "25a", "26a")); // columnas distintas: no está en corto
    expect(shortedStrips(fc.def)).toEqual([
      { id: "R1", strip: "14a–e", threeLeg: false },
      { id: "R2", strip: "20f–j", threeLeg: false },
      { id: "R3", strip: "riel + superior", threeLeg: false },
    ]);
  });

  it("shortedStrips: en un TO-92 o un pote nombra la tira que repiten dos patas", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, { kind: "bjt", id: "Q1", legs: { c: "14f", b: "14g", e: "16f" }, type: "BC547B", sample: 1 });
    fc = addPart(fc, pot("P1", "20a", "20b", "22a"));
    fc = addPart(fc, { kind: "bjt", id: "Q2", legs: { c: "5f", b: "6f", e: "7f" }, type: "BC547B", sample: 2 });
    expect(shortedStrips(fc.def)).toEqual([
      { id: "Q1", strip: "14f–j", threeLeg: true },
      { id: "P1", strip: "20a–e", threeLeg: true },
    ]);
    // la que se nombra es la primera tira repetida, siguiendo el orden de las patas
    const raro = addPart(emptyFree(1), { kind: "bjt", id: "Q1", legs: { c: "9a", b: "10a", e: "9b" }, type: "BC547B", sample: 1 });
    expect(shortedStrips(raro.def)).toEqual([{ id: "Q1", strip: "9a–e", threeLeg: true }]);
  });

  it("shortedParts da los mismos ids que shortedStrips, en el mismo orden", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, resistor("R1", "14a", "14c"));
    fc = addPart(fc, pot("P1", "20a", "20b", "22a"));
    expect(shortedParts(fc.def)).toEqual(shortedStrips(fc.def).map((s) => s.id));
    for (const c of CIRCUITS) expect(shortedStrips(c), c.id).toEqual([]);
  });
});

describe("Vaciar el protoboard", () => {
  it("clearBoard saca piezas, puentes y pinzas del generador, y conserva todo lo demás", () => {
    let fc = copyOf("llave", 55);
    fc = setMeta(fc, { title: "Mi llave", tasks: ["Medí Vce."], hidden: true });
    fc = setGenClip(fc, "pos", "26a");
    fc = setGenClip(fc, "neg", "RB-:27");
    const antes = structuredClone(fc);
    const v = clearBoard(fc);
    expect(v.def.parts).toEqual([]);
    expect(v.def.jumpers).toEqual([]);
    // el generador queda como estaba, sin las pinzas
    const { pos, neg, ...resto } = fc.def.gen!;
    expect([pos, neg]).toEqual(["26a", "RB-:27"]);
    expect(v.def.gen).toEqual(resto);
    // el título, las consignas, lo tapado, la semilla, la fuente y la cuenta de muestras siguen
    expect(v.def.name).toBe("Mi llave");
    expect(v.def.tasks).toEqual(["Medí Vce."]);
    expect(v.hidden).toBe(true);
    expect(v.def.seed).toBe(55);
    expect(v.def.vset).toBe(fc.def.vset);
    expect(v.def.scope).toEqual(fc.def.scope);
    expect(v.nextSample).toBe(fc.nextSample);
    expect(v.def.id).toBe(FREE_ID);
    expect(overlaps(v.def)).toEqual([]);
    // no toca el original
    expect(fc).toEqual(antes);
  });

  it("un protoboard que ya está vacío devuelve el mismo objeto (no hay nada que deshacer)", () => {
    const fc = emptyFree(1);
    expect(clearBoard(fc)).toBe(fc);
    // con una sola pinza puesta ya no está vacío
    const pinza = setGenClip(fc, "neg", "RB-:3");
    const v = clearBoard(pinza);
    expect(v).not.toBe(pinza);
    expect(v.def.gen && "neg" in v.def.gen).toBe(false);
    expect(clearBoard(v)).toBe(v);
  });
});

describe("Copias", () => {
  it("copia de «llave» con Q1 dado vuelta y LED1 verde", () => {
    const b = new Bench();
    b.loadCircuit("llave");
    b.flipBjt("Q1");
    b.setDiode("LED1", "led-verde");
    const fc = freeFromGuided(b, 777);
    expect(part<BjtDef>(fc, "Q1").legs).toEqual({ c: "15f", b: "14f", e: "13f" });
    expect(part<BjtDef>(fc, "Q1").type).toBe("BC547B");
    expect(part<DiodeDef>(fc, "LED1").type).toBe("led-verde");
    expect(part<DiodeDef>(fc, "LED1").legs).toEqual({ a: "12i", k: "13i" });
    expect(fc.def.parts.map((p) => p.sample)).toEqual([1, 2, 3, 4]);
    expect(fc.nextSample).toBe(5);
    expect(fc.def.name).toBe("Copia de «Transistor como llave de un LED»");
    expect(overlaps(fc.def)).toEqual([]);
    expect(fc).toMatchObject({ hidden: false, def: { id: FREE_ID, group: "Armado libre", seed: 777, description: "" } });
    expect(fc.def.tasks).toEqual(CIRCUITS.find((c) => c.id === "llave")!.tasks);
    expect(fc.def.jumpers.map((j) => j.id)).toEqual(["J1", "J2", "J3", "J4"]);
  });

  it("la copia lleva los valores y la orientación actuales, y no comparte nada con el guía", () => {
    const b = new Bench();
    b.loadCircuit("rectificador");
    b.flipDiode("D1");
    b.flipCapacitor("C1");
    b.setResistor("R1", { nominal: 1000, tolerance: 0.01, power: 0.5 });
    b.setCapacitor("C1", 220e-6);
    const fc = freeFromGuided(b, 1);
    expect(part<DiodeDef>(fc, "D1").legs).toEqual({ a: "12g", k: "12d" });
    expect(part<CapacitorDef>(fc, "C1").legs).toEqual({ a: "13i", b: "12i" });
    expect(part<CapacitorDef>(fc, "C1").nominal).toBe(220e-6);
    expect(part<ResistorDef>(fc, "R1").spec).toEqual({ nominal: 1000, tolerance: 0.01, power: 0.5 });
    // el guía no cambió ni se comparte
    const guia = CIRCUITS.find((c) => c.id === "rectificador")!;
    expect(partsOf(guia, "diode")[0].legs).toEqual({ a: "12d", k: "12g" });
    expect(partsOf(guia, "resistor")[0].spec.nominal).toBe(4700);
    const editado = addJumper(fc, "1a", "2a");
    expect(editado.def.jumpers.length).toBe(guia.jumpers.length + 1);
    expect(guia.jumpers).toHaveLength(2);
    expect(fc.def.jumpers[0]).not.toBe(guia.jumpers[0]);
    expect(fc.def.gen).not.toBe(guia.gen);
  });

  it("los puentes de la copia conservan el id, las consignas siguen igual y el arco sale de jumperArc", () => {
    for (const c of CIRCUITS) {
      const fc = copyOf(c.id);
      // «salida» tiene JC y JB, «zener» y «pote» tienen JL: las consignas los nombran con ese id
      expect(
        fc.def.jumpers.map((j) => j.id),
        c.id,
      ).toEqual(c.jumpers.map((j) => j.id));
      expect(fc.def.tasks, c.id).toEqual(c.tasks);
      // el arco no es el del guía (puesto a mano): sale de la geometría, como el de cualquier puente de la mesa libre
      for (const j of fc.def.jumpers) expect(j.arc, `${c.id}:${j.id}`).toBe(jumperArc(j.a, j.b));
      // y los puentes siguen siendo los mismos (agujeros, color y si están puestos), en el mismo orden
      c.jumpers.forEach((g, i) => {
        const j = fc.def.jumpers[i];
        expect([j.a, j.b, j.color, j.present ?? true], `${c.id}:${g.id}`).toEqual([g.a, g.b, g.color, g.present ?? true]);
      });
    }
    expect(copyOf("pote").def.jumpers.map((j) => j.id)).toEqual(["J1", "J2", "J3", "J4", "JL", "J5", "JW"]);
  });

  it("la copia toma de la mesa el potenciómetro, los puentes, la fuente, el generador y el osciloscopio", () => {
    const b = new Bench();
    b.loadCircuit("pote");
    b.setPot("P1", 0.8);
    b.jumperPresent.set("J1", false);
    b.psu.vset = 7.5;
    b.psu.iset = 0.25;
    const fc = freeFromGuided(b, 1);
    expect(part<PotDef>(fc, "P1").pos).toBe(0.8);
    expect(fc.def.vset).toBe(7.5);
    expect(fc.def.iset).toBe(0.25);
    const presentes = Object.fromEntries(fc.def.jumpers.map((j) => [j.id, j.present ?? true]));
    expect(presentes).toEqual({ J1: false, J2: true, J3: true, J4: true, JL: false, J5: true, JW: true });

    const r = new Bench();
    r.loadCircuit("rc");
    r.gen.setFreq(2000);
    r.gen.setWave("sine");
    r.gen.setVpp(3);
    r.gen.setOffset(1);
    r.scope.setTdiv(2e-3);
    r.scope.ch[1].vdiv = 2;
    r.scope.ch[1].coupling = "AC";
    r.scope.ch[0].on = false;
    r.scope.trig.level = 1.5;
    r.scope.trig.src = 1;
    r.scope.trig.slope = "fall";
    r.probes.ch2 = { kind: "hole", hole: "14b" };
    r.probes.sgnd = { kind: "post", post: "psu-" }; // fuera del protoboard: no se guarda
    r.probes.red = { kind: "hole", hole: "8a" }; // el multímetro no se guarda
    const rc = freeFromGuided(r, 1);
    expect(rc.def.gen).toEqual({ pos: "8b", neg: "RB-:28", wave: "sine", freq: 2000, vpp: 3, offset: 1 });
    expect(rc.def.scope).toEqual({
      ch1: "8a",
      ch2: "14b",
      tdiv: 2e-3,
      hpos: 4e-3,
      ch: [
        { vdiv: 1, pos: -2.5, on: false, coupling: "DC" },
        { vdiv: 2, pos: -2.5, on: true, coupling: "AC" },
      ],
      trig: { src: 1, level: 1.5, slope: "fall" },
    });
    // sin generador en el guía: el generador queda sin pinzas
    const sin = freeFromGuided(new Bench(), 1);
    expect(sin.def.gen).toEqual({ wave: "sine", freq: 1000, vpp: 2, offset: 0 });
    expect(sin.def.scope).toBeDefined();
  });

  it("snapshot vuelca la mesa en un circuito nuevo sin tocar el original ni la mesa", () => {
    const fc = copyOf("emisor");
    const b = new Bench();
    b.loadCircuit("emisor");
    b.psu.vset = 9;
    b.gen.setVpp(0.8);
    b.probes.ch1 = { kind: "hole", hole: "20f" };
    b.probes.ch2 = null;
    const s = snapshot(b, fc);
    expect(s).not.toBe(fc);
    expect(s.def.vset).toBe(9);
    expect(s.def.gen).toMatchObject({ pos: "21j", neg: "RB-:28", vpp: 0.8 });
    expect(s.def.scope!.ch1).toBe("20f");
    expect("ch2" in s.def.scope!).toBe(false);
    expect(fc.def.vset).toBe(12);
    expect(fc.def.gen!.vpp).toBe(0.5);
    expect(b.psu.vset).toBe(9);
    // los demás datos se conservan
    expect(s.def.parts).toEqual(fc.def.parts);
    expect(s.nextSample).toBe(fc.nextSample);
  });

  it("copyOfShared: sin tapar conserva seed y samples; tapado cambia la seed y destapa", () => {
    const base = copyOf("llave", 555);
    const compartido = (hidden: boolean): FreeCircuit => ({ ...base, hidden, def: { ...base.def, id: SHARED_ID, name: "Práctico de Ohm" } });

    const abierto = compartido(false);
    const a = copyOfShared(abierto, 999);
    expect(a.def.id).toBe(FREE_ID);
    expect(a.def.seed).toBe(555);
    expect(a.def.parts.map((p) => p.sample)).toEqual(base.def.parts.map((p) => p.sample));
    expect(a.def.name).toBe("Práctico de Ohm");
    expect(a.hidden).toBe(false);
    expect(a.nextSample).toBe(base.nextSample);

    const tapado = compartido(true);
    const t = copyOfShared(tapado, 999);
    expect(t.def.id).toBe(FREE_ID);
    expect(t.def.seed).toBe(999);
    expect(t.hidden).toBe(false);
    expect(t.def.parts).toEqual(base.def.parts);
    // los de entrada no se tocan
    expect(abierto.def.id).toBe(SHARED_ID);
    expect(tapado.def.seed).toBe(555);
    expect(tapado.hidden).toBe(true);
  });

  it("las copias de todos los guías entran en LIMITS", () => {
    for (const c of CIRCUITS) {
      const fc = copyOf(c.id);
      expect(fc.def.name.length, c.id).toBeLessThanOrEqual(LIMITS.title);
      expect(fc.def.tasks.join("\n").length, c.id).toBeLessThanOrEqual(LIMITS.tasks);
      expect(fc.def.parts.length + fc.def.jumpers.length, c.id).toBeLessThanOrEqual(LIMITS.items);
      expect(overlaps(fc.def), c.id).toEqual([]);
      for (const p of fc.def.parts) expect(ID_RE.test(p.id), `${c.id}:${p.id}`).toBe(true);
      for (const j of fc.def.jumpers) expect(ID_RE.test(j.id), `${c.id}:${j.id}`).toBe(true);
    }
  });
});
