import type { BjtType } from "./bjt";
import { LEGS, WIRE, type Legs, type PartDef, type PartKind, type ScopeDef } from "./circuits";
import type { DiodeType } from "./diode";
import type { Wave } from "./fgen";
import { LIMITS, emptyFree, jumperArc, validateFree, type FreeCircuit } from "./freebuild";
import type { PowerRating } from "./resistor";
import type { Coupling, Slope } from "./scope";

/**
 * El link de un circuito libre (`?practico=<v>.<datos>` y `?armado=<v>.<datos>`): el circuito entero va en la URL,
 * sin backend. Formato v1: un JSON de claves cortas (ver `Wire` abajo) comprimido con deflate-raw y en base64url sin
 * relleno, precedido de `1.`.
 *
 * EL ESQUEMA V1 QUEDA FIJO PARA SIEMPRE: los links que ya se compartieron tienen que decodificar igual. Si el formato
 * cambia, sube la versión y se agrega un caso; nunca se reinterpreta una versión vieja (lo cuida share.fixtures.ts).
 *
 * Todo lo que llega en un link es entrada no confiable: `decodeCircuit` revisa tipos y largos antes de armar nada, pasa
 * el resultado por `validateFree` y acota lo que infla. Cualquier falla sale como `ShareError`, nunca otro `Error`.
 */

/** Lo que dice el aviso cuando un link no sirve. */
export const BROKEN_LINK = "El link del práctico está roto o es de una versión más nueva de la mesa.";

export class ShareError extends Error {
  /** Qué falló, para el diagnóstico y los tests. No es para mostrar (el aviso es siempre el mismo): no va al DOM sin escapar. */
  readonly reason: string;
  constructor(reason = "") {
    super(BROKEN_LINK);
    this.name = "ShareError";
    this.reason = reason;
  }
}

const fail = (reason: string): never => {
  throw new ShareError(reason);
};

/** Versión del formato que escribe `encodeCircuit` y la única que lee este decodificador. */
const VERSION = 1;
const LINK_RE = /^1\.[A-Za-z0-9_-]+$/;
/** Un circuito de 60 ítems con las consignas más largas ocupa ~10 KB de JSON: 64 KB inflados es mucho más que cualquier link legítimo. */
const MAX_JSON = 64 * 1024;
/** Lo que ocuparía en base64 un JSON de MAX_JSON sin compresión posible; más largo que eso no es un link. */
const MAX_LINK = 100_000;

/** Los colores de los puentes, por índice (el orden es parte del formato; no depende del orden de `WIRE`). */
const COLORS = [WIRE.red, WIRE.black, WIRE.yellow, WIRE.green, WIRE.blue, WIRE.orange, WIRE.white];

/**
 * Esquema v1 (claves cortas):
 *
 *     { s: semilla, n: próxima muestra, t: título, c: [consignas], h: 0|1 (valores tapados), v: [vset, iset],
 *       p: [[tipo, id, muestra, [agujeros en el orden de LEGS], ...valor]],
 *       j: [[id, a, b, color, puesto 0|1]],
 *       g: [pinza roja|"", pinza negra|"", onda, freq, vpp, offset],
 *       o?: [ch1|"", ch2|"", masa|"", tdiv, hpos, [vdiv, pos, on, acopl], [vdiv, pos, on, acopl], [src, nivel, flanco]] }
 *
 * Tipos de pieza y su valor: `r` (nominal, tolerancia, potencia), `d` (tipo), `c` (nominal), `q` (tipo), `p` (nominal, pos).
 * Los puentes llevan su id (las consignas y el panel los nombran: «quitá JL») pero no su arco: sale de `jumperArc`.
 * Los campos que el esquema no tiene (id del circuito, grupo, descripción) vuelven con los de `emptyFree`.
 */
const KEYS = ["s", "n", "t", "c", "h", "v", "p", "j", "g", "o"];
const REQUIRED = KEYS.filter((k) => k !== "o");
const PART_CODE: Record<PartKind, string> = { resistor: "r", diode: "d", capacitor: "c", bjt: "q", pot: "p" };
/** Cuántos valores lleva cada tipo de pieza después de los agujeros. */
const VALUE_COUNT: Record<PartKind, number> = { resistor: 3, diode: 1, capacitor: 1, bjt: 1, pot: 2 };

// ------------------------------------------------------------------ circuito → JSON

function partToWire(p: PartDef): unknown[] {
  // la muestra que falta vale 0 (así sortea el banco) y el cursor del pote que falta, al medio (como lo arma el banco)
  const head = [PART_CODE[p.kind], p.id, p.sample ?? 0, LEGS[p.kind].map((pin) => (p.legs as Record<string, string>)[pin])];
  switch (p.kind) {
    case "resistor":
      return [...head, p.spec.nominal, p.spec.tolerance, p.spec.power];
    case "diode":
    case "bjt":
      return [...head, p.type];
    case "capacitor":
      return [...head, p.nominal];
    case "pot":
      return [...head, p.nominal, p.pos ?? 0.5];
  }
}

function scopeToWire(s: ScopeDef): unknown[] {
  // lo que el esquema no puede dejar ausente (posición horizontal, canal encendido, acoplamiento, flanco) lleva el valor por defecto del osciloscopio
  const chan = (c: ScopeDef["ch"][number]) => [c.vdiv, c.pos, c.on === false ? 0 : 1, c.coupling ?? "DC"];
  return [s.ch1 ?? "", s.ch2 ?? "", s.gnd ?? "", s.tdiv, s.hpos ?? 0, chan(s.ch[0]), chan(s.ch[1]), [s.trig.src, s.trig.level, s.trig.slope ?? "rise"]];
}

/** El JSON del esquema v1 de un circuito que ya pasó `validateFree` (la semilla y el generador están; sobran los avisos, no los tipos). */
function toWire(fc: FreeCircuit): object {
  const d = fc.def;
  if (d.seed === undefined || !d.gen) throw new Error("Un circuito libre siempre lleva semilla y generador.");
  return {
    s: d.seed,
    n: fc.nextSample,
    t: d.name,
    c: d.tasks,
    h: fc.hidden ? 1 : 0,
    v: [d.vset, d.iset],
    p: d.parts.map(partToWire),
    j: d.jumpers.map((j) => {
      const color = COLORS.indexOf(j.color);
      if (color < 0) throw new Error(`El puente ${j.id} tiene un color fuera de la paleta.`);
      return [j.id, j.a, j.b, color, j.present === false ? 0 : 1];
    }),
    g: [d.gen.pos ?? "", d.gen.neg ?? "", d.gen.wave, d.gen.freq, d.gen.vpp, d.gen.offset],
    ...(d.scope ? { o: scopeToWire(d.scope) } : {}),
  };
}

// ------------------------------------------------------------------ JSON → circuito (entrada no confiable)

const num = (x: unknown, what: string): number => (typeof x === "number" && Number.isFinite(x) ? x : fail(`${what}: no es un número válido.`));
const str = (x: unknown, what: string): string => (typeof x === "string" ? x : fail(`${what}: no es texto.`));
/** Booleano del link: 0 o 1. */
const bool = (x: unknown, what: string): boolean => (x === 0 || x === 1 ? x === 1 : fail(`${what}: tiene que ser 0 o 1.`));
/** Lista de exactamente `n` elementos (o de cualquier largo, sin `n`). */
function list(x: unknown, what: string, n?: number): unknown[] {
  if (!Array.isArray(x)) return fail(`${what}: no es una lista.`);
  if (n !== undefined && x.length !== n) return fail(`${what}: tiene que tener ${n} elementos y tiene ${x.length} (largo incorrecto).`);
  return x;
}
/** Los agujeros opcionales viajan como "" cuando no hay. */
const optHole = (x: unknown, what: string): string | undefined => str(x, what) || undefined;

function kindFromCode(code: unknown): PartKind {
  switch (code) {
    case "r":
      return "resistor";
    case "d":
      return "diode";
    case "c":
      return "capacitor";
    case "q":
      return "bjt";
    case "p":
      return "pot";
    default:
      return fail("Hay un tipo de pieza desconocido.");
  }
}

function partFromWire(entry: unknown): PartDef {
  const e = list(entry, "pieza");
  const kind = kindFromCode(e[0]);
  if (e.length !== 4 + VALUE_COUNT[kind]) fail(`pieza ${String(e[0])}: largo incorrecto.`);
  const id = str(e[1], "id de pieza");
  const sample = num(e[2], "muestra");
  const holes = list(e[3], "patas", LEGS[kind].length).map((h) => str(h, "agujero"));
  const legs = Object.fromEntries(LEGS[kind].map((pin, i) => [pin, holes[i]]));
  switch (kind) {
    case "resistor":
      return {
        kind,
        id,
        legs: legs as Legs<"resistor">,
        spec: { nominal: num(e[4], "valor"), tolerance: num(e[5], "tolerancia") as 0.05, power: num(e[6], "potencia") as PowerRating },
        sample,
      };
    case "diode":
      return { kind, id, legs: legs as Legs<"diode">, type: str(e[4], "tipo") as DiodeType, sample };
    case "capacitor":
      return { kind, id, legs: legs as Legs<"capacitor">, nominal: num(e[4], "valor"), sample };
    case "bjt":
      return { kind, id, legs: legs as Legs<"bjt">, type: str(e[4], "tipo") as BjtType, sample };
    case "pot":
      return { kind, id, legs: legs as Legs<"pot">, nominal: num(e[4], "valor"), pos: num(e[5], "posición"), sample };
  }
}

function scopeFromWire(raw: unknown): ScopeDef {
  const o = list(raw, "osciloscopio", 8);
  const chan = (x: unknown): ScopeDef["ch"][number] => {
    const c = list(x, "canal", 4);
    return { vdiv: num(c[0], "V/div"), pos: num(c[1], "posición del canal"), on: bool(c[2], "canal encendido"), coupling: str(c[3], "acoplamiento") as Coupling };
  };
  const t = list(o[7], "disparo", 3);
  const ch1 = optHole(o[0], "punta CH1");
  const ch2 = optHole(o[1], "punta CH2");
  const gnd = optHole(o[2], "punta de masa");
  return {
    ...(ch1 ? { ch1 } : {}),
    ...(ch2 ? { ch2 } : {}),
    ...(gnd ? { gnd } : {}),
    tdiv: num(o[3], "base de tiempo"),
    hpos: num(o[4], "posición horizontal"),
    ch: [chan(o[5]), chan(o[6])],
    trig: { src: num(t[0], "canal de disparo") as 0, level: num(t[1], "nivel de disparo"), slope: str(t[2], "flanco") as Slope },
  };
}

/** Arma el circuito a partir del JSON ya parseado. Revisa tipos, largos y claves; el significado (listas, rangos, agujeros) lo revisa `validateFree`. */
function fromWire(raw: unknown): FreeCircuit {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("La raíz no es un objeto.");
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!KEYS.includes(k)) return fail("Hay una clave desconocida.");
  for (const k of REQUIRED) if (!Object.hasOwn(r, k)) return fail(`Falta la clave ${k}.`);

  const seed = num(r.s, "semilla");
  const nextSample = num(r.n, "próxima muestra");
  const title = str(r.t, "título");
  const tasks = list(r.c, "consignas").map((t) => str(t, "consigna"));
  const hidden = bool(r.h, "valores tapados");
  const supply = list(r.v, "fuente", 2);
  const parts = list(r.p, "piezas");
  const jumpers = list(r.j, "puentes");
  if (parts.length + jumpers.length > LIMITS.items) fail(`Hay más de ${LIMITS.items} ítems.`);
  const gen = list(r.g, "generador", 6);

  const fc = emptyFree(seed);
  fc.nextSample = nextSample;
  fc.hidden = hidden;
  const def = fc.def;
  def.name = title;
  def.tasks = tasks;
  def.vset = num(supply[0], "tensión de la fuente");
  def.iset = num(supply[1], "límite de corriente");
  def.parts = parts.map(partFromWire);
  def.jumpers = jumpers.map((entry) => {
    const j = list(entry, "puente", 5);
    const color = num(j[3], "color de puente");
    if (!Number.isInteger(color) || color < 0 || color >= COLORS.length) fail("El color de un puente está fuera de la paleta.");
    const present = bool(j[4], "puente puesto");
    return { id: str(j[0], "id de puente"), a: str(j[1], "agujero"), b: str(j[2], "agujero"), color: COLORS[color], ...(present ? {} : { present: false }) };
  });
  const pos = optHole(gen[0], "pinza roja");
  const neg = optHole(gen[1], "pinza negra");
  def.gen = {
    ...(pos ? { pos } : {}),
    ...(neg ? { neg } : {}),
    wave: str(gen[2], "onda") as Wave,
    freq: num(gen[3], "frecuencia"),
    vpp: num(gen[4], "amplitud"),
    offset: num(gen[5], "offset"),
  };
  if (Object.hasOwn(r, "o")) def.scope = scopeFromWire(r.o);
  return fc;
}

// ------------------------------------------------------------------ bytes ↔ base64url ↔ deflate-raw

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  if (text.length % 4 === 1) fail("base64 con un largo imposible.");
  const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deflateRaw(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Infla, y corta en cuanto pasa de `max` bytes (una bomba de descompresión no llega a ocupar memoria). */
async function inflateRaw(bytes: Uint8Array, max: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return fail(`El contenido pasa de ${max} bytes (tamaño excesivo).`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

// ------------------------------------------------------------------ API

/**
 * El link v1 del circuito: `"1." + base64url(deflateRaw(JSON))`, sin relleno. Un circuito inválido nunca da un link
 * (el alumno vería «link roto»): tira un `Error` común con el motivo de `validateFree`, para que lo lea el autor.
 */
export async function encodeCircuit(fc: FreeCircuit): Promise<string> {
  const why = validateFree(fc);
  if (why) throw new Error(why);
  return `${VERSION}.${toBase64Url(await deflateRaw(JSON.stringify(toWire(fc))))}`;
}

/**
 * Lee un link v1. Tira `ShareError` (siempre con el aviso del práctico roto) si no tiene el formato, no se puede
 * descomprimir, el JSON no es el del esquema o el circuito no pasa `validateFree`.
 */
export async function decodeCircuit(text: string): Promise<FreeCircuit> {
  try {
    if (typeof text !== "string" || text.length > MAX_LINK || !LINK_RE.test(text)) return fail("El texto no tiene el formato de un link v1.");
    const json = new TextDecoder("utf-8", { fatal: true }).decode(await inflateRaw(fromBase64Url(text.slice(2)), MAX_JSON));
    const fc = fromWire(JSON.parse(json));
    const why = validateFree(fc);
    if (why) return fail(why);
    // los arcos no viajan en el link: salen de la geometría (con los agujeros ya validados)
    for (const j of fc.def.jumpers) j.arc = jumperArc(j.a, j.b);
    return fc;
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError(e instanceof Error ? e.message : "Error desconocido.");
  }
}

/** Qué pidió la URL al abrir la mesa. */
export type Startup = { kind: "practico" | "armado"; payload: string } | { kind: "ejercicio"; key: string } | null;

/**
 * Lee la URL de arranque. Precedencia: `practico` > `armado` > `ejercicio`. En el teléfono no hay edición, así que
 * un link de armado abre como práctico compartido. Un `?practico=` sin datos es un link roto (lo avisa el decodificador);
 * un `?ejercicio=` sin clave no pide nada.
 */
export function parseStartup(search: string, touch: boolean): Startup {
  const q = new URLSearchParams(search);
  const practico = q.get("practico");
  if (practico !== null) return { kind: "practico", payload: practico };
  const armado = q.get("armado");
  if (armado !== null) return { kind: touch ? "practico" : "armado", payload: armado };
  const key = q.get("ejercicio");
  return key ? { kind: "ejercicio", key } : null;
}
