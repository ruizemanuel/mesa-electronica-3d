import type { Bench, ProbeTarget } from "./bench";
import { BJT_MODELS, BJT_TYPES, type BjtType } from "./bjt";
import { CAP_VALUES, kindOf } from "./capacitor";
import {
  BB_COLS,
  RAILS,
  WIRE,
  isValidHole,
  legHoles,
  netOfHole,
  railHasCol,
  type BjtDef,
  type CapacitorDef,
  type CircuitDef,
  type DiodeDef,
  type GenDef,
  type JumperDef,
  type PartDef,
  type PotDef,
  type RailName,
  type ResistorDef,
  type ScopeDef,
} from "./circuits";
import { DIODE_TYPES, type DiodeType } from "./diode";
import { FunctionGenerator, WAVES } from "./fgen";
import { POT_VALUES } from "./pot";
import { eSeriesValues, type PowerRating } from "./resistor";
import { HDIVS, TDIVS, VDIVS } from "./scope";

// Las ediciones devuelven otro circuito y no tocan el de entrada: deshacer es una pila de instantáneas. Si no
// cambia nada devuelven el mismo objeto, y el que llama se saltea el paso de deshacer.

export type TrayBin = "resistor" | "led" | "diode" | "capacitor" | "bjt" | "pot" | "jumper";

export interface FreeCircuit {
  /** `def.gen` está siempre. */
  def: CircuitDef;
  /** Solo crece: reusar un número repetiría los valores reales de una pieza que ya salió. */
  nextSample: number;
  hidden: boolean;
}

export type PartValue = {
  nominal?: number;
  tolerance?: 0.05 | 0.01;
  power?: PowerRating;
  type?: DiodeType | BjtType;
  pos?: number;
};

export const FREE_ID = "libre";
export const SHARED_ID = "practico";

/** `title` y `tasks` en caracteres (las consignas, sumadas) y `span` en agujeros. */
export const LIMITS = { title: 80, tasks: 2000, items: 60, span: 10 } as const;
/** También lo exige el link. */
export const ID_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/;

const HOLE_RE = /^(\d+)([a-j])$/;
const RAIL_RE = /^(R[TB][+-]):(\d+)$/;
/** En pasos de 2,54 mm: entre e y f hay 3. */
const ROW_Y: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 7, g: 8, h: 9, i: 10, j: 11 };
const RAIL_Y: Record<string, number> = { "RT-": -3.5, "RT+": -2.5, "RB-": 13.5, "RB+": 14.5 };

export function holePitch(hole: string): { x: number; y: number } {
  const m = HOLE_RE.exec(hole);
  if (m) return { x: Number(m[1]), y: ROW_Y[m[2]] };
  const r = RAIL_RE.exec(hole);
  if (r) return { x: Number(r[2]), y: RAIL_Y[r[1]] };
  throw new Error(`Agujero inválido: ${hole}`);
}

const PITCH_MM = 2.54;
/**
 * En mm, de un WH148 de 16 mm. Tiene que coincidir con `POT` (can, front, back) de src/scene/semis3d.ts, que es lo
 * que se dibuja: lo controla breadboard3d.test.ts. No se importa, para que src/sim no dependa de three.js.
 */
export const POT_BODY = { w: 17, front: 8.8, back: 2.2 } as const;
const columnHoles = (col: number): string[] => [
  ...Object.keys(ROW_Y).map((row) => `${col}${row}`),
  ...(railHasCol(col) ? RAILS.map((rail) => `${rail}:${col}`) : []),
];

/**
 * Con la pata a en la columna menor, la carcasa va hacia la fila j y el riel − de abajo: el eje mira al alumno. Lo
 * que cae fuera del protoboard no ocupa nada. Medidas y criterio: docs/simulacion.md.
 */
function potBodyHoles(p: PartDef & { kind: "pot" }): string[] {
  const legs = legHoles(p);
  const pa = holePitch(p.legs.a);
  const pb = holePitch(p.legs.b);
  // El mismo marco que `rowFrame`: a la derecha, de a hacia b; adelante, derecha × arriba.
  let rx = pb.x - pa.x;
  let ry = pb.y - pa.y;
  const len = Math.hypot(rx, ry);
  if (len < 1e-6) [rx, ry] = [1, 0];
  else [rx, ry] = [rx / len, ry / len];
  const nx = -ry;
  const ny = rx;
  const { x: mx, y: my } = holePitch(p.legs.w);
  const half = POT_BODY.w / 2 / PITCH_MM;
  const front = POT_BODY.front / PITCH_MM;
  const back = -POT_BODY.back / PITCH_MM;
  const out: string[] = [];
  const reach = Math.ceil(Math.hypot(half, Math.max(front, -back))) + 1;
  for (let col = Math.max(1, Math.round(mx) - reach); col <= Math.min(BB_COLS, Math.round(mx) + reach); col++) {
    for (const h of columnHoles(col)) {
      if (legs.includes(h)) continue;
      const q = holePitch(h);
      const dx = q.x - mx;
      const dy = q.y - my;
      const u = dx * rx + dy * ry;
      const v = dx * nx + dy * ny;
      if (Math.abs(u) < half && v > back && v < front) out.push(h);
    }
  }
  return out;
}

export function footprint(p: PartDef): string[] {
  const out = legHoles(p);
  if (p.kind === "pot") out.push(...potBodyHoles(p));
  return out;
}

/** Ocupados siempre: ningún circuito guía los usa. */
export const PSU_PIN: Readonly<Record<"psu+" | "psu-", string>> = { "psu+": "RT+:2", "psu-": "RB-:2" };
/** Como lo nombra el aviso: «ya está ocupado por la fuente». */
const PSU_HOLES: readonly [string, string][] = Object.values(PSU_PIN).map((h) => [h, "la fuente"]);

function uses(def: CircuitDef): [string, string][] {
  const out: [string, string][] = [...PSU_HOLES];
  for (const p of def.parts) for (const h of footprint(p)) out.push([h, p.id]);
  for (const j of def.jumpers) out.push([j.a, j.id], [j.b, j.id]);
  if (def.gen?.pos) out.push([def.gen.pos, "gen+"]);
  if (def.gen?.neg) out.push([def.gen.neg, "gen-"]);
  return out;
}

export function occupancy(def: CircuitDef): Map<string, string> {
  const m = new Map<string, string>();
  for (const [h, owner] of uses(def)) if (!m.has(h)) m.set(h, owner);
  return m;
}

export function overlaps(def: CircuitDef): string[] {
  const count = new Map<string, number>();
  for (const [h] of uses(def)) count.set(h, (count.get(h) ?? 0) + 1);
  return [...count].filter(([, n]) => n > 1).map(([h]) => h);
}

export function threeLegHoles(first: string): [string, string, string] | null {
  return legsEvery(first, 1);
}

/** Las patas están a 5 mm, casi exacto dos pasos de 2,54 mm. */
export function potLegHoles(first: string): [string, string, string] | null {
  return legsEvery(first, 2);
}

function legsEvery(first: string, step: number): [string, string, string] | null {
  const m = HOLE_RE.exec(first);
  if (!m) return null;
  const col = Number(m[1]);
  if (col < 1 || col + 2 * step > BB_COLS) return null;
  return [first, `${col + step}${m[2]}`, `${col + 2 * step}${m[2]}`];
}

export function stripName(hole: string): string {
  const m = HOLE_RE.exec(hole);
  if (m) return `${m[1]}${"abcde".includes(m[2]) ? "a–e" : "f–j"}`;
  const r = RAIL_RE.exec(hole);
  if (r) return `riel ${r[1][2] === "+" ? "+" : "−"} ${r[1][1] === "T" ? "superior" : "inferior"}`;
  throw new Error(`Agujero inválido: ${hole}`);
}

function tooLong(a: string, b: string): boolean {
  const pa = holePitch(a);
  const pb = holePitch(b);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) > LIMITS.span + 1e-9;
}

function inARow(holes: string[], gap: number): boolean {
  const cols: number[] = [];
  let row = "";
  for (const h of holes) {
    const m = HOLE_RE.exec(h);
    if (!m || (row && m[2] !== row)) return false;
    row = m[2];
    cols.push(Number(m[1]));
  }
  const step = cols[1] - cols[0];
  return Math.abs(step) === gap && cols[2] - cols[1] === step;
}

/** Con `ignore` (lo que se está moviendo) sus agujeros no cuentan como ocupados y no suma al tope de ítems. */
export function checkPlacement(def: CircuitDef, holes: string[], ignore?: string, opts: { jumper?: boolean } = {}): string | null {
  if (holes.some((h) => !isValidHole(h))) return "Fuera del protoboard.";
  const taken = new Map<string, string>();
  for (const [h, owner] of uses(def)) if (owner !== ignore && !taken.has(h)) taken.set(h, owner);
  for (const h of holes) {
    const owner = taken.get(h);
    if (owner) return `El agujero ${h} ya está ocupado por ${owner}.`;
  }
  if (holes.length === 2) {
    if (holes[0] === holes[1]) return "Las dos patas no pueden ir en el mismo agujero.";
    if (!opts.jumper && tooLong(holes[0], holes[1])) return `Demasiado largo: las patas no llegan (máx. ${LIMITS.span} agujeros).`;
  }
  if (ignore === undefined && def.parts.length + def.jumpers.length >= LIMITS.items) return `Llegaste al máximo de ${LIMITS.items} piezas y puentes.`;
  return null;
}

const RES_VALUES = eSeriesValues(10, 1e7);
const RES_TOLERANCES = [0.05, 0.01];
const RES_POWERS = [0.25, 0.5, 1, 2];
const COUPLINGS = ["DC", "AC", "GND"];
const SLOPES = ["rise", "fall"];
/** En divisiones. */
const SCOPE_POS_MAX = 4;
const GEN_LIMITS = new FunctionGenerator();

const near = (x: number, v: number): boolean => Math.abs(x - v) <= Math.abs(x) * 1e-9;
/** Relativa, de 1e-9: el valor puede venir de un cálculo y no ser igual bit a bit. NaN e infinitos no entran. */
const inList = (list: readonly number[], v: number): boolean => Number.isFinite(v) && list.some((x) => near(x, v));
const within = (v: number, lo: number, hi: number): boolean => Number.isFinite(v) && v >= lo && v <= hi;
/** Sin ceros de más: "01a" y "1a" serían el mismo agujero con dos nombres. */
const holeOk = (h: string): boolean => isValidHole(h) && !/(^|:)0/.test(h);

function checkPartValues(p: PartDef): string | null {
  switch (p.kind) {
    case "resistor":
      if (!inList(RES_VALUES, p.spec.nominal)) return `${p.id}: valor de resistencia fuera de la lista.`;
      if (!RES_TOLERANCES.includes(p.spec.tolerance)) return `${p.id}: tolerancia fuera de la lista.`;
      if (!RES_POWERS.includes(p.spec.power)) return `${p.id}: potencia fuera de la lista.`;
      return null;
    case "diode":
      return (DIODE_TYPES as string[]).includes(p.type) ? null : `${p.id}: tipo de diodo desconocido.`;
    case "capacitor":
      return inList(CAP_VALUES, p.nominal) ? null : `${p.id}: valor de capacidad fuera de la lista.`;
    case "bjt":
      return (BJT_TYPES as string[]).includes(p.type) ? null : `${p.id}: tipo de transistor desconocido.`;
    case "pot":
      if (!inList(POT_VALUES, p.nominal)) return `${p.id}: valor del potenciómetro fuera de la lista.`;
      if (p.pos !== undefined && !within(p.pos, 0, 1)) return `${p.id}: posición del cursor fuera de 0…1.`;
      return null;
  }
}

/**
 * La puerta de entrada de los links, que son entrada no confiable: exige todo lo que el panel y la bandeja
 * garantizan al armar a mano. El motivo es para el diagnóstico y los tests, no se muestra.
 */
export function validateFree(fc: FreeCircuit): string | null {
  const d = fc.def;
  if (!Number.isSafeInteger(fc.nextSample) || fc.nextSample < 1) return "La cuenta de muestras no es válida.";
  if (d.seed === undefined || !Number.isSafeInteger(d.seed) || d.seed < 0) return "La semilla no es válida.";
  if (d.name.length > LIMITS.title) return `El título pasa de ${LIMITS.title} caracteres.`;
  if (/[\r\n]/.test(d.name)) return "El título tiene un salto de línea.";
  if (d.tasks.join("\n").length > LIMITS.tasks) return `Las consignas pasan de ${LIMITS.tasks} caracteres.`;
  if (d.parts.length + d.jumpers.length > LIMITS.items) return `Hay más de ${LIMITS.items} ítems (piezas y puentes).`;

  const ids = new Set<string>();
  for (const id of [...d.parts.map((p) => p.id), ...d.jumpers.map((j) => j.id)]) {
    if (!ID_RE.test(id)) return "Hay un id con formato inválido.";
    if (ids.has(id)) return `El id ${id} está repetido.`;
    ids.add(id);
  }

  // Van antes que la huella: `holePitch` no acepta agujeros inválidos.
  for (const p of d.parts) if (!legHoles(p).every(holeOk)) return `La pieza ${p.id} tiene un agujero fuera del protoboard o mal escrito.`;
  for (const j of d.jumpers) if (!holeOk(j.a) || !holeOk(j.b)) return `El puente ${j.id} tiene un agujero fuera del protoboard o mal escrito.`;
  for (const [what, hole] of [["pinza roja", d.gen?.pos], ["pinza negra", d.gen?.neg], ["punta CH1", d.scope?.ch1], ["punta CH2", d.scope?.ch2], ["punta de masa", d.scope?.gnd]] as const) {
    if (hole !== undefined && !holeOk(hole)) return `La ${what} tiene un agujero fuera del protoboard o mal escrito.`;
  }
  for (const p of d.parts) {
    const holes = legHoles(p);
    if (holes.length === 2) {
      if (tooLong(holes[0], holes[1])) return `La pieza ${p.id} tiene las patas demasiado lejos (máx. ${LIMITS.span} agujeros).`;
    } else if (p.kind === "pot") {
      if (!inARow(holes, 2)) return `La pieza ${p.id} tiene que ir en una misma fila, con las patas en columnas salteadas (n, n+2 y n+4).`;
    } else if (!inARow(holes, 1)) return `La pieza ${p.id} tiene que ir en tres columnas seguidas de la misma fila.`;
  }
  const dup = overlaps(d);
  if (dup.length > 0) return `El agujero ${dup[0]} está ocupado por más de una pieza.`;

  for (const p of d.parts) {
    const sample = p.sample ?? 0;
    if (!Number.isSafeInteger(sample) || sample < 0 || sample >= fc.nextSample) return `${p.id}: número de muestra no válido.`;
    const why = checkPartValues(p);
    if (why) return why;
  }
  const colors = Object.values(WIRE);
  for (const j of d.jumpers) if (!colors.includes(j.color)) return `El puente ${j.id} tiene un color fuera de la paleta.`;

  if (!within(d.vset, 0, 30)) return "La tensión de la fuente tiene que estar entre 0 y 30 V.";
  if (!within(d.iset, 0, 3)) return "El límite de corriente de la fuente tiene que estar entre 0 y 3 A.";

  const g = d.gen;
  if (!g) return "Falta el generador.";
  if (!WAVES.includes(g.wave)) return "La onda del generador no existe.";
  if (!within(g.freq, GEN_LIMITS.fMin, GEN_LIMITS.fMax)) return "La frecuencia del generador está fuera de rango.";
  if (!within(g.vpp, 0, 2 * GEN_LIMITS.vLimit)) return "La amplitud del generador está fuera de rango.";
  if (!within(g.offset, -GEN_LIMITS.vLimit, GEN_LIMITS.vLimit)) return "El offset del generador está fuera de rango.";

  const s = d.scope;
  if (s) {
    if (!inList(TDIVS, s.tdiv)) return "La base de tiempo del osciloscopio no está en la lista.";
    const hmax = (HDIVS / 2) * s.tdiv * (1 + 1e-9);
    if (s.hpos !== undefined && !within(s.hpos, -hmax, hmax)) return "La posición horizontal del osciloscopio está fuera de rango.";
    for (const c of s.ch) {
      if (!inList(VDIVS, c.vdiv)) return "Los V/div de un canal del osciloscopio no están en la lista.";
      if (!within(c.pos, -SCOPE_POS_MAX, SCOPE_POS_MAX)) return "La posición vertical de un canal está fuera de rango.";
      if (c.coupling !== undefined && !COUPLINGS.includes(c.coupling)) return "El acoplamiento de un canal no existe.";
    }
    if (s.trig.src !== 0 && s.trig.src !== 1) return "El canal de disparo no existe.";
    if (!Number.isFinite(s.trig.level)) return "El nivel de disparo no es un número válido.";
    if (s.trig.slope !== undefined && !SLOPES.includes(s.trig.slope)) return "El flanco de disparo no existe.";
  }
  return null;
}

const clone = <T>(x: T): T => structuredClone(x);
const defaultGen = (): GenDef => ({ wave: "sine", freq: 1000, vpp: 1, offset: 0 });

export function emptyFree(seed: number): FreeCircuit {
  return {
    def: { id: FREE_ID, name: "Mi circuito", group: "Armado libre", description: "", vset: 5, iset: 0.1, parts: [], gen: defaultGen(), jumpers: [], tasks: [], seed },
    nextSample: 1,
    hidden: false,
  };
}

export function nextId(def: CircuitDef, prefix: string): string {
  const used = new Set<string>([...def.parts.map((p) => p.id), ...def.jumpers.map((j) => j.id)]);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

const PREFIX: Record<Exclude<TrayBin, "jumper">, string> = { resistor: "R", led: "LED", diode: "D", capacitor: "C", bjt: "Q", pot: "P" };

/** `holes` va en el orden en que se clavan: el TO-92 sigue el pinout del BC547B, de izquierda a derecha. */
export function defaultPart(fc: FreeCircuit, bin: Exclude<TrayBin, "jumper">, holes: string[]): PartDef {
  const id = nextId(fc.def, PREFIX[bin]);
  const sample = fc.nextSample;
  switch (bin) {
    case "resistor":
      return { kind: "resistor", id, legs: { a: holes[0], b: holes[1] }, spec: { nominal: 1000, tolerance: 0.05, power: 0.25 }, sample };
    case "led":
      return { kind: "diode", id, legs: { a: holes[0], k: holes[1] }, type: "led-rojo", sample };
    case "diode":
      return { kind: "diode", id, legs: { a: holes[0], k: holes[1] }, type: "1N4007", sample };
    case "capacitor":
      return { kind: "capacitor", id, legs: { a: holes[0], b: holes[1] }, nominal: 100e-9, sample };
    case "bjt": {
      const legs = { c: "", b: "", e: "" };
      BJT_MODELS.BC547B.pinout.forEach((pin, i) => (legs[pin] = holes[i]));
      return { kind: "bjt", id, legs, type: "BC547B", sample };
    }
    case "pot":
      return { kind: "pot", id, legs: { a: holes[0], w: holes[1], b: holes[2] }, nominal: 10e3, pos: 0.5, sample };
  }
}

type BinPart = { resistor: ResistorDef; led: DiodeDef; diode: DiodeDef; capacitor: CapacitorDef; bjt: BjtDef; pot: PotDef };

/** Sale de `defaultPart` para que los valores por defecto estén en un solo lugar. */
export function binPart<B extends Exclude<TrayBin, "jumper">>(bin: B): BinPart[B] {
  return defaultPart(emptyFree(0), bin, ["", "", ""]) as BinPart[B];
}

export function addPart(fc: FreeCircuit, part: PartDef): FreeCircuit {
  const msg = checkPlacement(fc.def, footprint(part));
  if (msg) throw new Error(msg);
  const next = clone(fc);
  const sample = part.sample ?? next.nextSample;
  next.def.parts.push({ ...clone(part), sample });
  next.nextSample = Math.max(next.nextSample, sample + 1);
  return next;
}

export function addJumper(fc: FreeCircuit, a: string, b: string): FreeCircuit {
  const msg = checkPlacement(fc.def, [a, b], undefined, { jumper: true });
  if (msg) throw new Error(msg);
  const next = clone(fc);
  next.def.jumpers.push({ id: nextId(fc.def, "J"), a, b, color: jumperColor(fc.def, a, b), arc: jumperArc(a, b) });
  return next;
}

export function removeItem(fc: FreeCircuit, id: string): FreeCircuit {
  if (!fc.def.parts.some((p) => p.id === id) && !fc.def.jumpers.some((j) => j.id === id)) return fc;
  const next = clone(fc);
  next.def.parts = next.def.parts.filter((p) => p.id !== id);
  next.def.jumpers = next.def.jumpers.filter((j) => j.id !== id);
  return next;
}

const swap = <T extends object>(legs: T, x: keyof T, y: keyof T): void => {
  [legs[x], legs[y]] = [legs[y], legs[x]];
};

const canFlip = (p: PartDef): boolean => p.kind === "diode" || p.kind === "bjt" || (p.kind === "capacitor" && kindOf(p.nominal) === "electrolitico");

/** La orientación está en las patas: no hay un campo aparte. */
export function flipPart(fc: FreeCircuit, id: string): FreeCircuit {
  const p = fc.def.parts.find((x) => x.id === id);
  if (!p || !canFlip(p)) return fc;
  const next = clone(fc);
  const q = next.def.parts.find((x) => x.id === id)!;
  if (q.kind === "diode") swap(q.legs, "a", "k");
  else if (q.kind === "capacitor") swap(q.legs, "a", "b");
  else if (q.kind === "bjt") swap(q.legs, "c", "e");
  return next;
}

export function replacePart(fc: FreeCircuit, id: string): FreeCircuit {
  if (!fc.def.parts.some((p) => p.id === id)) return fc;
  const next = clone(fc);
  next.def.parts.find((p) => p.id === id)!.sample = next.nextSample;
  next.nextSample++;
  return next;
}

/**
 * Conserva la muestra. Si el otro TO-92 tiene el pinout al revés (C-B-E ↔ E-B-C), la cápsula queda donde estaba y
 * se cambian C y E.
 */
export function setPartValue(fc: FreeCircuit, id: string, v: PartValue): FreeCircuit {
  if (!fc.def.parts.some((p) => p.id === id)) return fc;
  const next = clone(fc);
  const p = next.def.parts.find((x) => x.id === id)!;
  switch (p.kind) {
    case "resistor":
      p.spec = { nominal: v.nominal ?? p.spec.nominal, tolerance: v.tolerance ?? p.spec.tolerance, power: v.power ?? p.spec.power };
      break;
    case "diode":
      if (v.type && (DIODE_TYPES as string[]).includes(v.type)) p.type = v.type as DiodeType;
      break;
    case "capacitor":
      if (v.nominal !== undefined) p.nominal = v.nominal;
      break;
    case "bjt":
      if (v.type && (BJT_TYPES as string[]).includes(v.type)) {
        const type = v.type as BjtType;
        if (BJT_MODELS[p.type].pinout[0] !== BJT_MODELS[type].pinout[0]) swap(p.legs, "c", "e");
        p.type = type;
      }
      break;
    case "pot":
      if (v.nominal !== undefined) p.nominal = v.nominal;
      if (v.pos !== undefined) p.pos = Math.min(1, Math.max(0, v.pos));
      break;
  }
  return next;
}

export function setGenClip(fc: FreeCircuit, which: "pos" | "neg", hole: string | null): FreeCircuit {
  if (hole !== null) {
    const msg = checkPlacement(fc.def, [hole], which === "pos" ? "gen+" : "gen-");
    if (msg) throw new Error(msg);
  }
  const next = clone(fc);
  const gen = (next.def.gen ??= defaultGen());
  if (hole === null) delete gen[which];
  else gen[which] = hole;
  return next;
}

export function setMeta(fc: FreeCircuit, m: { title?: string; tasks?: string[]; hidden?: boolean }): FreeCircuit {
  const next = clone(fc);
  if (m.title !== undefined) next.def.name = m.title;
  if (m.tasks !== undefined) next.def.tasks = [...m.tasks];
  if (m.hidden !== undefined) next.hidden = m.hidden;
  return next;
}

/** La cuenta de muestras no vuelve a empezar: una pieza nueva no repite los valores reales de una que salió. */
export function clearBoard(fc: FreeCircuit): FreeCircuit {
  const gen = fc.def.gen;
  const clips = gen !== undefined && (gen.pos !== undefined || gen.neg !== undefined);
  if (fc.def.parts.length === 0 && fc.def.jumpers.length === 0 && !clips) return fc;
  const next = clone(fc);
  next.def.parts = [];
  next.def.jumpers = [];
  if (next.def.gen) {
    delete next.def.gen.pos;
    delete next.def.gen.neg;
  }
  return next;
}

const isRail = (hole: string): boolean => hole.startsWith("R");
const AUTO_COLORS = [WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange];

/** Rojo a un riel + y negro a uno −, como se cablea en la práctica. */
export function jumperColor(def: CircuitDef, a: string, b: string): string {
  const ends = [a, b];
  if (ends.some((h) => h.startsWith("RT+") || h.startsWith("RB+"))) return WIRE.red;
  if (ends.some((h) => h.startsWith("RT-") || h.startsWith("RB-"))) return WIRE.black;
  const sinRiel = def.jumpers.filter((j) => !isRail(j.a) && !isRail(j.b)).length;
  return AUTO_COLORS[sinRiel % AUTO_COLORS.length];
}

/** En mm: ≈ 3 a 3 agujeros y ≈ 10 a 17. El link no guarda arcos, así que sale solo de los agujeros. */
export function jumperArc(a: string, b: string): number {
  const pa = holePitch(a);
  const pb = holePitch(b);
  return 1.5 + 0.5 * Math.hypot(pa.x - pb.x, pa.y - pb.y);
}

/** Los cables de la fuente van a RT+ y RB−: los otros dos rieles quedan sueltos si ningún puente los une a esos. */
export function floatingRails(def: CircuitDef): RailName[] {
  const parent = new Map<string, string>();
  const find = (n: string): string => {
    let r = n;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  const touched = new Set<string>();
  for (const p of def.parts) for (const h of legHoles(p)) touched.add(netOfHole(h));
  if (def.gen?.pos) touched.add(netOfHole(def.gen.pos));
  if (def.gen?.neg) touched.add(netOfHole(def.gen.neg));
  for (const j of def.jumpers) {
    if (j.present === false) continue;
    const a = find(netOfHole(j.a));
    const b = find(netOfHole(j.b));
    touched.add(netOfHole(j.a)).add(netOfHole(j.b));
    if (a !== b) parent.set(a, b);
  }
  const live = new Set([find("RT+"), find("RB-")]);
  return (["RT-", "RB+"] as const).filter((rail) => touched.has(rail) && !live.has(find(rail)));
}

export interface ShortedStrip {
  id: string;
  strip: string;
  threeLeg: boolean;
}

export function shortedStrips(def: CircuitDef): ShortedStrip[] {
  const out: ShortedStrip[] = [];
  for (const p of def.parts) {
    const holes = legHoles(p);
    const seen = new Set<string>();
    const dup = holes.find((h) => {
      const net = netOfHole(h);
      if (seen.has(net)) return true;
      seen.add(net);
      return false;
    });
    // `threeLeg` es un resguardo: la colocación y `validateFree` ya ponen el TO-92 y el pote en tres tiras.
    if (dup !== undefined) out.push({ id: p.id, strip: stripName(dup), threeLeg: holes.length === 3 });
  }
  return out;
}

export function shortedParts(def: CircuitDef): string[] {
  return shortedStrips(def).map((s) => s.id);
}

/** Las pinzas del generador quedan como están en `fc`, y de las puntas entran las que están en un agujero. */
export function snapshot(b: Bench, fc: FreeCircuit): FreeCircuit {
  const next = clone(fc);
  const def = next.def;
  def.vset = b.psu.vset;
  def.iset = b.psu.iset;
  def.gen = { ...def.gen, wave: b.gen.wave, freq: b.gen.freq, vpp: b.gen.vpp, offset: b.gen.offset };
  const hole = (t: ProbeTarget): string | undefined => (t?.kind === "hole" ? t.hole : undefined);
  const sc = b.scope;
  const ch1 = hole(b.probes.ch1);
  const ch2 = hole(b.probes.ch2);
  const gnd = hole(b.probes.sgnd);
  const ch = (i: 0 | 1) => ({ vdiv: sc.ch[i].vdiv, pos: sc.ch[i].pos, on: sc.ch[i].on, coupling: sc.ch[i].coupling });
  const scope: ScopeDef = {
    ...(ch1 ? { ch1 } : {}),
    ...(ch2 ? { ch2 } : {}),
    ...(gnd ? { gnd } : {}),
    tdiv: sc.tdiv,
    hpos: sc.hpos,
    ch: [ch(0), ch(1)],
    trig: { src: sc.trig.src, level: sc.trig.level, slope: sc.trig.slope },
  };
  def.scope = scope;
  for (const j of def.jumpers) {
    if (b.jumperPresent.get(j.id) ?? j.present ?? true) delete j.present;
    else j.present = false;
  }
  for (const p of def.parts) {
    if (p.kind !== "pot") continue;
    const pot = b.pots.get(p.id);
    if (pot) p.pos = pot.pos;
  }
  return next;
}

/**
 * La orientación pasa a las patas y cada pieza recibe otra muestra: los valores reales de la copia son otros. Los
 * puentes llevan el arco de `jumperArc`, porque el link no guarda arcos.
 */
export function freeFromGuided(b: Bench, seed: number): FreeCircuit {
  const src = b.circuit;
  const parts: PartDef[] = src.parts.map((p, i): PartDef => {
    const sample = i + 1;
    switch (p.kind) {
      case "resistor":
        return { kind: "resistor", id: p.id, legs: { ...p.legs }, spec: { ...(b.parts.get(p.id)?.spec ?? p.spec) }, sample };
      case "diode": {
        const h = b.diodeHoles(p);
        return { kind: "diode", id: p.id, legs: { a: h.a, k: h.k }, type: b.diodes.get(p.id)?.type ?? p.type, sample };
      }
      case "capacitor": {
        const h = b.capHoles(p);
        return { kind: "capacitor", id: p.id, legs: { a: h.p, b: h.n }, nominal: b.caps.get(p.id)?.nominal ?? p.nominal, sample };
      }
      case "bjt": {
        const h = b.bjtHoles(p);
        return { kind: "bjt", id: p.id, legs: { c: h.c, b: h.b, e: h.e }, type: b.bjts.get(p.id)?.type ?? p.type, sample };
      }
      case "pot":
        return { kind: "pot", id: p.id, legs: { ...p.legs }, nominal: b.pots.get(p.id)?.nominal ?? p.nominal, ...(p.pos === undefined ? {} : { pos: p.pos }), sample };
    }
  });
  const jumpers: JumperDef[] = src.jumpers.map((j) => ({ ...j, arc: jumperArc(j.a, j.b) }));
  const base: FreeCircuit = {
    def: {
      id: FREE_ID,
      name: `Copia de «${src.name}»`,
      group: "Armado libre",
      description: "",
      vset: src.vset,
      iset: src.iset,
      parts,
      gen: src.gen ? { ...src.gen } : defaultGen(),
      jumpers,
      tasks: [...src.tasks],
      seed,
    },
    nextSample: parts.length + 1,
    hidden: false,
  };
  return snapshot(b, base);
}

/**
 * Sin tapar conserva la semilla y las muestras: sirve para versionar el práctico. Tapado, sortea de nuevo antes de
 * destaparse: si no, cualquiera vería las respuestas en dos clics.
 */
export function copyOfShared(fc: FreeCircuit, seed: number): FreeCircuit {
  const next = clone(fc);
  next.def.id = FREE_ID;
  if (next.hidden) {
    next.def.seed = seed;
    next.hidden = false;
  }
  return next;
}
