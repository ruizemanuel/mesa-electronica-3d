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

/**
 * Modelo de edición del armado libre: funciones puras sobre un circuito libre. Las que editan devuelven un
 * circuito nuevo (copia profunda de lo que cambian) y no tocan el de entrada, así deshacer es una pila de
 * instantáneas. Si la edición no cambia nada (id desconocido, pieza sin nada que dar vuelta) devuelven el mismo
 * objeto, para que el que llama pueda saltearse el paso de deshacer.
 */

/** Compartimentos de la bandeja. */
export type TrayBin = "resistor" | "led" | "diode" | "capacitor" | "bjt" | "pot" | "jumper";

/** Un circuito libre: la definición, el contador de muestras (solo crece) y si va con los valores tapados. */
export interface FreeCircuit {
  /** `def.name` es el título, `def.tasks` las consignas y `def.seed` la semilla. `def.gen` está siempre. */
  def: CircuitDef;
  /** Próximo número de muestra libre: cada pieza lleva el suyo, que fija su sorteo de valores reales. */
  nextSample: number;
  hidden: boolean;
}

/** Lo que se puede cambiar del valor de una pieza desde el panel. */
export type PartValue = {
  nominal?: number;
  tolerance?: 0.05 | 0.01;
  power?: PowerRating;
  type?: DiodeType | BjtType;
  /** Posición del cursor del potenciómetro (0…1). */
  pos?: number;
};

/** Id del circuito libre en curso y del práctico compartido (para el selector de circuito). */
export const FREE_ID = "libre";
export const SHARED_ID = "practico";

/** Topes de largo del título y de las consignas (en total), de ítems (piezas y puentes) y de las patas (en agujeros). */
export const LIMITS = { title: 80, tasks: 2000, items: 60, span: 10 } as const;
/** Formato de los ids de piezas y puentes (también lo exige el link). */
export const ID_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/;

// ------------------------------------------------------------------ geometría

const HOLE_RE = /^(\d+)([a-j])$/;
const RAIL_RE = /^(R[TB][+-]):(\d+)$/;
/** Posición de cada fila en pasos de 2,54 mm desde la fila a (hay 3 pasos de hueco entre e y f). */
const ROW_Y: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 7, g: 8, h: 9, i: 10, j: 11 };
const RAIL_Y: Record<string, number> = { "RT-": -3.5, "RT+": -2.5, "RB-": 13.5, "RB+": 14.5 };

/** Posición de un agujero en pasos de 2,54 mm: x es la columna e y, la fila (a = 0). */
export function holePitch(hole: string): { x: number; y: number } {
  const m = HOLE_RE.exec(hole);
  if (m) return { x: Number(m[1]), y: ROW_Y[m[2]] };
  const r = RAIL_RE.exec(hole);
  if (r) return { x: Number(r[2]), y: RAIL_Y[r[1]] };
  throw new Error(`Agujero inválido: ${hole}`);
}

const PITCH_MM = 2.54;
/**
 * Carcasa del potenciómetro de 16 mm (WH148), en mm: ancho (el diámetro) y cuánto llega por delante y por detrás de
 * la fila de patas (la cara de montaje está 8,8 mm delante; la tapa trasera, 2,2 mm detrás). TIENEN QUE COINCIDIR con
 * `POT` (can, front, back) de src/scene/semis3d.ts, que es lo que dibuja `buildPot` (un test de breadboard3d.test.ts
 * lo controla); no se importa de ahí para que src/sim no dependa de three.js. El buje y el eje quedan a ≈ 9 mm de
 * altura y no tapan agujeros.
 */
export const POT_BODY = { w: 17, front: 8.8, back: 2.2 } as const;
/** Todos los agujeros de una columna: las diez filas y los cuatro rieles (si la columna tiene agujero de riel). */
const columnHoles = (col: number): string[] => [
  ...Object.keys(ROW_Y).map((row) => `${col}${row}`),
  ...(railHasCol(col) ? RAILS.map((rail) => `${rail}:${col}`) : []),
];

/**
 * Agujeros que tapa la carcasa de un potenciómetro (sin contar sus patas): los que existen y cuyo centro cae dentro de
 * la proyección de la carcasa que dibuja `buildPot`. La caja está centrada en la pata del medio (el cursor), mide
 * `POT_BODY.w` a lo ancho y va de `POT_BODY.back` detrás de las patas a `POT_BODY.front` delante. Con la pata a en la
 * columna menor (lo normal) "delante" es hacia la fila j y el riel − de abajo, donde está el alumno: el eje lo mira.
 * Con a en la columna mayor el pote está girado 180° y la carcasa va hacia las filas de arriba. Lo que cae fuera del
 * protoboard no ocupa nada, así que el pote entra en cualquier fila. No se cuenta el hueco de 4 mm bajo la carcasa.
 */
function potBodyHoles(p: PartDef & { kind: "pot" }): string[] {
  const legs = legHoles(p);
  const pa = holePitch(p.legs.a);
  const pb = holePitch(p.legs.b);
  // marco como el de `rowFrame`: derecha = de a hacia b; adelante (normal) = derecha × arriba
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

/**
 * Agujeros que ocupa una pieza: sus patas y, en el potenciómetro, los que tapa su carcasa (ver `potBodyHoles`: con las
 * patas en j, los de la fila j entre y junto a las patas y el riel − de abajo).
 */
export function footprint(p: PartDef): string[] {
  const out = legHoles(p);
  if (p.kind === "pot") out.push(...potBodyHoles(p));
  return out;
}

/**
 * Agujeros de los pines de los cables de la fuente: están siempre ocupados, y ningún circuito guía los usa.
 */
export const PSU_PIN: Readonly<Record<"psu+" | "psu-", string>> = { "psu+": "RT+:2", "psu-": "RB-:2" };
/** El dueño es como lo nombra el aviso («ya está ocupado por la fuente»). */
const PSU_HOLES: readonly [string, string][] = Object.values(PSU_PIN).map((h) => [h, "la fuente"]);

/** Cada agujero ocupado con el id de quien lo ocupa (las pinzas del generador son "gen+" y "gen-"; los pines de la fuente, "la fuente"). */
function uses(def: CircuitDef): [string, string][] {
  const out: [string, string][] = [...PSU_HOLES];
  for (const p of def.parts) for (const h of footprint(p)) out.push([h, p.id]);
  for (const j of def.jumpers) out.push([j.a, j.id], [j.b, j.id]);
  if (def.gen?.pos) out.push([def.gen.pos, "gen+"]);
  if (def.gen?.neg) out.push([def.gen.neg, "gen-"]);
  return out;
}

/** Agujero → id de quien lo ocupa. */
export function occupancy(def: CircuitDef): Map<string, string> {
  const m = new Map<string, string>();
  for (const [h, owner] of uses(def)) if (!m.has(h)) m.set(h, owner);
  return m;
}

/** Agujeros usados por más de una pata, punta de puente o pinza. */
export function overlaps(def: CircuitDef): string[] {
  const count = new Map<string, number>();
  for (const [h] of uses(def)) count.set(h, (count.get(h) ?? 0) + 1);
  return [...count].filter(([, n]) => n > 1).map(([h]) => h);
}

/** Los agujeros de un TO-92 a partir del de la pata izquierda: misma fila, tres columnas seguidas. */
export function threeLegHoles(first: string): [string, string, string] | null {
  return legsEvery(first, 1);
}

/**
 * Los agujeros de un potenciómetro de 16 mm a partir del de la pata izquierda: misma fila, columnas n, n+2 y n+4 (sus
 * patas están a 5 mm, casi exacto dos pasos de 2,54 mm).
 */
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

/** Nombre de la tira o del riel de un agujero, como lo dice el cartel: «25a–e», «25f–j» o «riel + superior». */
export function stripName(hole: string): string {
  const m = HOLE_RE.exec(hole);
  if (m) return `${m[1]}${"abcde".includes(m[2]) ? "a–e" : "f–j"}`;
  const r = RAIL_RE.exec(hole);
  if (r) return `riel ${r[1][2] === "+" ? "+" : "−"} ${r[1][1] === "T" ? "superior" : "inferior"}`;
  throw new Error(`Agujero inválido: ${hole}`);
}

// ------------------------------------------------------------------ validación

/** ¿Quedan las dos patas de una pieza más lejos de lo que llegan (`LIMITS.span`, en agujeros)? Los agujeros tienen que ser válidos. */
function tooLong(a: string, b: string): boolean {
  const pa = holePitch(a);
  const pb = holePitch(b);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) > LIMITS.span + 1e-9;
}

/** ¿Tres agujeros en la misma fila a–j, con las columnas a `gap` una de otra, en un sentido o en el otro? */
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

/**
 * ¿Se puede clavar algo en estos agujeros (patas de una pieza, su huella o los dos extremos de un puente)?
 * Devuelve null si se puede, o el aviso para el usuario. `ignore` es el id del ítem que se está moviendo
 * (o "gen+" / "gen-" para una pinza): sus agujeros actuales no cuentan como ocupados y no suma al tope de
 * ítems. Las piezas de dos patas tienen un largo máximo; los puentes no (`jumper`).
 */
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

// ------------------------------------------------------------------ validación de un circuito entero

/** Valores de resistencia que ofrece el panel. */
const RES_VALUES = eSeriesValues(10, 1e7);
const RES_TOLERANCES = [0.05, 0.01];
const RES_POWERS = [0.25, 0.5, 1, 2];
const COUPLINGS = ["DC", "AC", "GND"];
const SLOPES = ["rise", "fall"];
/** Topes de los controles del osciloscopio: la posición vertical de un canal, en divisiones. */
const SCOPE_POS_MAX = 4;
/** Límites del generador (los de la mesa: frecuencia, y la salida de ±10 V). */
const GEN_LIMITS = new FunctionGenerator();

const near = (x: number, v: number): boolean => Math.abs(x - v) <= Math.abs(x) * 1e-9;
/** ¿Está `v` en la lista, con una tolerancia relativa de 1e-9? Los números del link son finitos, pero NaN e infinitos no entran. */
const inList = (list: readonly number[], v: number): boolean => Number.isFinite(v) && list.some((x) => near(x, v));
const within = (v: number, lo: number, hi: number): boolean => Number.isFinite(v) && v >= lo && v <= hi;
/** Un agujero bien escrito: dentro del protoboard y sin ceros de más ("01a" y "1a" serían el mismo agujero con dos nombres). */
const holeOk = (h: string): boolean => isValidHole(h) && !/(^|:)0/.test(h);

/** Valores de una pieza dentro de lo que ofrece el panel (el id ya está validado). */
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
 * ¿Es válido este circuito libre? Devuelve null si lo es, o el motivo (para el diagnóstico y los tests; no se muestra).
 * Es la puerta de entrada de los links: lo que viene de ahí es entrada no confiable, así que se exige todo lo que el
 * panel y la bandeja garantizan al armar a mano. Agujeros bien escritos, la forma de las piezas (las de dos patas no
 * pasan de `LIMITS.span`; el TO-92 y el pote van en tres columnas seguidas de una fila, de menor a mayor o al revés),
 * sin superposiciones (patas, el cuerpo del potenciómetro, puentes y pinzas del generador: ver `overlaps`), ids con
 * `ID_RE` y únicos entre piezas y puentes, los topes de `LIMITS`, y valores, tipos y ajustes de las listas y los
 * rangos del panel. Las consignas cuentan como las
 * escribe el autor, una por línea. Un número de muestra vale como 0 si falta (es el sorteo que da el banco).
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

  // los agujeros se validan antes de pedir la huella de las piezas (`holePitch` no acepta agujeros inválidos)
  for (const p of d.parts) if (!legHoles(p).every(holeOk)) return `La pieza ${p.id} tiene un agujero fuera del protoboard o mal escrito.`;
  for (const j of d.jumpers) if (!holeOk(j.a) || !holeOk(j.b)) return `El puente ${j.id} tiene un agujero fuera del protoboard o mal escrito.`;
  for (const [what, hole] of [["pinza roja", d.gen?.pos], ["pinza negra", d.gen?.neg], ["punta CH1", d.scope?.ch1], ["punta CH2", d.scope?.ch2], ["punta de masa", d.scope?.gnd]] as const) {
    if (hole !== undefined && !holeOk(hole)) return `La ${what} tiene un agujero fuera del protoboard o mal escrito.`;
  }
  // la forma de cada pieza: las de dos patas no pasan de `LIMITS.span`, el TO-92 va en tres columnas seguidas y el
  // pote en columnas salteadas (n, n+2 y n+4)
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

// ------------------------------------------------------------------ edición

const clone = <T>(x: T): T => structuredClone(x);
const defaultGen = (): GenDef => ({ wave: "sine", freq: 1000, vpp: 1, offset: 0 });

/** Protoboard vacío: la fuente en 5 V / 0,1 A y el generador a 1 kHz, 1 Vpp, sin pinzas. */
export function emptyFree(seed: number): FreeCircuit {
  return {
    def: { id: FREE_ID, name: "Mi circuito", group: "Armado libre", description: "", vset: 5, iset: 0.1, parts: [], gen: defaultGen(), jumpers: [], tasks: [], seed },
    nextSample: 1,
    hidden: false,
  };
}

/** El primer `prefijo + n` (n ≥ 1) que no usa ninguna pieza ni puente. */
export function nextId(def: CircuitDef, prefix: string): string {
  const used = new Set<string>([...def.parts.map((p) => p.id), ...def.jumpers.map((j) => j.id)]);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

const PREFIX: Record<Exclude<TrayBin, "jumper">, string> = { resistor: "R", led: "LED", diode: "D", capacitor: "C", bjt: "Q", pot: "P" };

/**
 * La pieza que se toma de un compartimento, con sus valores por defecto y la muestra siguiente. `holes` va
 * en el orden en que se clavan: a y b (resistor, capacitor), ánodo y cátodo (diodo, LED), la pata izquierda
 * a la derecha (TO-92, que sigue el pinout del BC547B, y potenciómetro: a, cursor y b).
 */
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

/** La pieza de cada compartimento, con su tipo de definición. */
type BinPart = { resistor: ResistorDef; led: DiodeDef; diode: DiodeDef; capacitor: CapacitorDef; bjt: BjtDef; pot: PotDef };

/**
 * La pieza tal como sale de un compartimento, sin agujeros (los valores de `defaultPart`): de acá salen los carteles de
 * la bandeja, el fantasma y la muestra de la bandeja, así los valores por defecto están en un solo lugar.
 */
export function binPart<B extends Exclude<TrayBin, "jumper">>(bin: B): BinPart[B] {
  return defaultPart(emptyFree(0), bin, ["", "", ""]) as BinPart[B];
}

/** Agrega una pieza (tira el aviso de `checkPlacement` si no se puede). Sin muestra, le da la siguiente. */
export function addPart(fc: FreeCircuit, part: PartDef): FreeCircuit {
  const msg = checkPlacement(fc.def, footprint(part));
  if (msg) throw new Error(msg);
  const next = clone(fc);
  const sample = part.sample ?? next.nextSample;
  next.def.parts.push({ ...clone(part), sample });
  next.nextSample = Math.max(next.nextSample, sample + 1);
  return next;
}

/** Agrega un puente entre dos agujeros, con el color y el arco que salen solos. */
export function addJumper(fc: FreeCircuit, a: string, b: string): FreeCircuit {
  const msg = checkPlacement(fc.def, [a, b], undefined, { jumper: true });
  if (msg) throw new Error(msg);
  const next = clone(fc);
  next.def.jumpers.push({ id: nextId(fc.def, "J"), a, b, color: jumperColor(fc.def, a, b), arc: jumperArc(a, b) });
  return next;
}

/** Saca una pieza o un puente. */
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

/** Da vuelta un diodo (a ↔ k), un electrolítico (a ↔ b) o un TO-92 (c ↔ e): la orientación está en las patas. */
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

/** Cambia la pieza por otra muestra del lote (muestra nueva: mismos valores nominales y otros reales). */
export function replacePart(fc: FreeCircuit, id: string): FreeCircuit {
  if (!fc.def.parts.some((p) => p.id === id)) return fc;
  const next = clone(fc);
  next.def.parts.find((p) => p.id === id)!.sample = next.nextSample;
  next.nextSample++;
  return next;
}

/**
 * Cambia el valor o el tipo de una pieza y conserva su muestra. Un TO-92 que pasa a un tipo con la primera
 * pata del pinout distinta (C-B-E ↔ E-B-C) deja la cápsula donde estaba, así que sus patas C y E se cambian.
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

/** Pone una pinza del generador en un agujero, o la suelta (`null`). Tira el aviso de `checkPlacement` si no se puede. */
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

/** Título, consignas y si los valores van tapados. */
export function setMeta(fc: FreeCircuit, m: { title?: string; tasks?: string[]; hidden?: boolean }): FreeCircuit {
  const next = clone(fc);
  if (m.title !== undefined) next.def.name = m.title;
  if (m.tasks !== undefined) next.def.tasks = [...m.tasks];
  if (m.hidden !== undefined) next.hidden = m.hidden;
  return next;
}

/**
 * Protoboard vacío: sin piezas, puentes ni pinzas del generador (las pinzas quedan sin colocar). Conserva el título, las
 * consignas, lo tapado, la semilla, la cuenta de muestras (solo crece), la fuente y los instrumentos. Si no hay nada
 * que sacar devuelve `fc` mismo, para que el que llama se saltee el paso de deshacer.
 */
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

// ------------------------------------------------------------------ puentes

const isRail = (hole: string): boolean => hole.startsWith("R");
const AUTO_COLORS = [WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange];

/** Color automático: rojo si una punta va a un riel +, negro si va a uno −, y el resto alterna amarillo, verde, azul y naranja. */
export function jumperColor(def: CircuitDef, a: string, b: string): string {
  const ends = [a, b];
  if (ends.some((h) => h.startsWith("RT+") || h.startsWith("RB+"))) return WIRE.red;
  if (ends.some((h) => h.startsWith("RT-") || h.startsWith("RB-"))) return WIRE.black;
  const sinRiel = def.jumpers.filter((j) => !isRail(j.a) && !isRail(j.b)).length;
  return AUTO_COLORS[sinRiel % AUTO_COLORS.length];
}

/** Altura (mm) del arco de un puente: determinística y creciente con el largo (≈ 3 mm a 3 agujeros, ≈ 10 mm a 17). */
export function jumperArc(a: string, b: string): number {
  const pa = holePitch(a);
  const pb = holePitch(b);
  return 1.5 + 0.5 * Math.hypot(pa.x - pb.x, pa.y - pb.y);
}

// ------------------------------------------------------------------ pistas

/**
 * Rieles sueltos: RT− o RB+ con una pata, un puente o una pinza, que no llegan por puentes a los nodos de la
 * fuente (RT+ y RB−, donde van sus cables). Los puentes quitados (`present: false`) no cuentan.
 */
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

/** Una pieza con dos patas en la misma tira (o en el mismo riel): su id, el nombre de esa tira y si tiene tres patas (TO-92, pote). */
export interface ShortedStrip {
  id: string;
  strip: string;
  threeLeg: boolean;
}

/**
 * Piezas con dos patas en la misma tira (o en el mismo riel): el protoboard las une y la pieza queda en corto. De cada
 * una da la primera tira que se repite, siguiendo el orden de las patas.
 */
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
    // `threeLeg` queda de resguardo: la colocación y `validateFree` ponen el TO-92 y el pote en tres columnas (tres tiras)
    if (dup !== undefined) out.push({ id: p.id, strip: stripName(dup), threeLeg: holes.length === 3 });
  }
  return out;
}

/** Los ids de las piezas en corto (ver `shortedStrips`). */
export function shortedParts(def: CircuitDef): string[] {
  return shortedStrips(def).map((s) => s.id);
}

// ------------------------------------------------------------------ copias y estado de la mesa

/**
 * Vuelca el estado de la mesa en el circuito: la fuente (`vset` e `iset`), la onda, la frecuencia, la amplitud y el
 * offset del generador (las pinzas quedan como están en `fc`), el osciloscopio entero (las puntas, solo las que
 * están en un agujero) y, de los puentes y los potenciómetros, si están puestos y dónde está el cursor.
 */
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
 * La copia libre de un circuito guía, con los valores y los tipos que tiene ahora en la mesa. La orientación
 * pasa a las patas (diodos, electrolíticos y TO-92 dados vuelta), cada pieza recibe su número de muestra
 * (1 a n: los valores reales de la copia son otros) y el generador y el osciloscopio salen de la mesa. Los puentes
 * conservan sus ids y llevan el arco que da `jumperArc`, como los de cualquier circuito libre: el link no guarda arcos.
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
 * La copia editable de un práctico compartido. Sin los valores tapados conserva la semilla y las muestras (mismos
 * valores reales: sirve para versionar el práctico). Tapado, sortea de nuevo con la semilla nueva y se destapa,
 * porque el que edita es el autor de su copia (si no, cualquiera vería las respuestas en dos clics).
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
