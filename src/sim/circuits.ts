import type { BjtPin, BjtType } from "./bjt";
import type { DiodeType } from "./diode";
import type { Wave } from "./fgen";
import type { ResistorSpec } from "./resistor";
import type { Coupling, Slope } from "./scope";

/**
 * Protoboard de 400 puntos: 30 columnas, filas a–e (mitad superior) y f–j (mitad inferior),
 * dos pares de rieles. Agujeros:  "14d" (columna 14, fila d)  ·  "RT+:5" (riel superior +, col. 5)
 *
 * Nets: cada tira vertical de 5 agujeros es un nodo (T14 = 14a..14e, B14 = 14f..14j);
 * cada riel es un nodo continuo (RT+, RT-, RB+, RB-).
 */
export const BB_COLS = 30;
export const TOP_ROWS = ["a", "b", "c", "d", "e"] as const;
export const BOTTOM_ROWS = ["f", "g", "h", "i", "j"] as const;
export const RAILS = ["RT-", "RT+", "RB-", "RB+"] as const;
export type RailName = (typeof RAILS)[number];

/** Columnas con agujero en los rieles (5 grupos de 5, como un protoboard real). */
export const railHasCol = (col: number): boolean => col >= 1 && col <= BB_COLS && (col - 1) % 6 !== 0;

export function netOfHole(hole: string): string {
  const m = /^(\d+)([a-j])$/.exec(hole);
  if (m) {
    const col = Number(m[1]);
    return "abcde".includes(m[2]) ? `T${col}` : `B${col}`;
  }
  const r = /^(R[TB][+-]):(\d+)$/.exec(hole);
  if (r) return r[1];
  throw new Error(`Agujero inválido: ${hole}`);
}

export function isValidHole(hole: string): boolean {
  const m = /^(\d+)([a-j])$/.exec(hole);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= BB_COLS;
  const r = /^(R[TB][+-]):(\d+)$/.exec(hole);
  return !!r && railHasCol(Number(r[2]));
}

/**
 * Piezas con N patas en agujeros del protoboard. Cada tipo declara sus pines en orden; la pieza dice en
 * qué agujero va cada pata (con el componente puesto al derecho).
 */
export const LEGS = {
  resistor: ["a", "b"],
  /** Ánodo y cátodo. */
  diode: ["a", "k"],
  /** Pata + (o una de las dos, si no es polarizado) y pata −. */
  capacitor: ["a", "b"],
  /** Colector, base y emisor (el orden en el TO-92 depende del modelo: ver BJT_MODELS). */
  bjt: ["c", "b", "e"],
  /** Extremos de la pista (a, b) y cursor (w). */
  pot: ["a", "w", "b"],
} as const;
export type PartKind = keyof typeof LEGS;
export type Legs<K extends PartKind> = Record<(typeof LEGS)[K][number], string>;

export interface ResistorDef {
  kind: "resistor";
  id: string;
  legs: Legs<"resistor">;
  spec: ResistorSpec;
  /** Circuito libre: número de muestra de la pieza (entero, único en el circuito) que fija su sorteo de valores reales. */
  sample?: number;
}
export interface DiodeDef {
  kind: "diode";
  id: string;
  legs: Legs<"diode">;
  type: DiodeType;
  /** Circuito libre: número de muestra de la pieza (entero, único en el circuito) que fija su sorteo de valores reales. */
  sample?: number;
}
export interface CapacitorDef {
  kind: "capacitor";
  id: string;
  legs: Legs<"capacitor">;
  nominal: number;
  /** Circuito libre: número de muestra de la pieza (entero, único en el circuito) que fija su sorteo de valores reales. */
  sample?: number;
}
export interface BjtDef {
  kind: "bjt";
  id: string;
  legs: Legs<"bjt">;
  type: BjtType;
  /** Circuito libre: número de muestra de la pieza (entero, único en el circuito) que fija su sorteo de valores reales. */
  sample?: number;
}
export interface PotDef {
  kind: "pot";
  id: string;
  legs: Legs<"pot">;
  nominal: number;
  /** Posición inicial del cursor (0 = junto a la pata a; por defecto, al medio). */
  pos?: number;
  /** Circuito libre: número de muestra de la pieza (entero, único en el circuito) que fija su sorteo de valores reales. */
  sample?: number;
}
export type PartDef = ResistorDef | DiodeDef | CapacitorDef | BjtDef | PotDef;
export type PartOf<K extends PartKind> = Extract<PartDef, { kind: K }>;

/**
 * Orden en que se sortean las muestras al armar un circuito: por tipo y, dentro de cada tipo, en el orden
 * de la lista. Es el de antes de las piezas de N patas (resistores, diodos, capacitores): cambiarlo, o
 * meter un tipo nuevo en el medio, cambia los valores reales de los links de ejercicio ya compartidos.
 * Los tipos nuevos van al final.
 */
export const SAMPLE_ORDER: readonly PartKind[] = ["resistor", "diode", "capacitor", "bjt", "pot"];

/** Las piezas de un tipo, en el orden de la lista. */
export function partsOf<K extends PartKind>(def: Pick<CircuitDef, "parts">, kind: K): PartOf<K>[] {
  return def.parts.filter((p): p is PartOf<K> => p.kind === kind);
}
/**
 * ¿La cara plana del TO-92 mira hacia el alumno? Pasa cuando la pata que va primera en el pinout del modelo
 * (mirando la cara plana, de izquierda a derecha) está en una columna menor que la que va tercera.
 */
export function flatFaceFront(pinout: readonly BjtPin[], holes: { c: string; b: string; e: string }): boolean {
  return parseInt(holes[pinout[0]], 10) < parseInt(holes[pinout[2]], 10);
}
/** Agujeros de todas las patas de la pieza, en el orden de los pines de su tipo. */
export function legHoles(p: PartDef): string[] {
  const legs = p.legs as Record<string, string>;
  return LEGS[p.kind].map((pin) => legs[pin]);
}
export interface JumperDef {
  id: string;
  a: string;
  b: string;
  color: string;
  /** Altura del arco del cable en mm (para que no se crucen). */
  arc?: number;
  /** Puesto al cargar el circuito (por defecto sí). */
  present?: boolean;
}
/** Dónde quedan las pinzas del cable del generador y cómo arranca configurado. */
export interface GenDef {
  /** Agujero de la pinza roja (en un circuito libre puede faltar: la pinza está sin colocar). */
  pos?: string;
  /** Agujero de la pinza negra (ídem). */
  neg?: string;
  wave: Wave;
  freq: number;
  vpp: number;
  offset: number;
}
/** Puntas del osciloscopio ya colocadas y ajustes con los que arranca (como lo dejaría un ayudante). */
export interface ScopeDef {
  ch1?: string;
  ch2?: string;
  gnd?: string;
  tdiv: number;
  hpos?: number;
  ch: [{ vdiv: number; pos: number; on?: boolean; coupling?: Coupling }, { vdiv: number; pos: number; on?: boolean; coupling?: Coupling }];
  trig: { src: 0 | 1; level: number; slope?: Slope };
}
export type CircuitGroup = "Resistores" | "Diodos y LED" | "Capacitores y señales" | "Transistores" | "Armado libre";
/** Cálculos y tarjetas extra del panel: τ, filtro, rectificador, curvas de salida del transistor. */
export type Analysis = "rc" | "lowpass" | "rectifier" | "curves";

export interface CircuitDef {
  id: string;
  name: string;
  group: CircuitGroup;
  description: string;
  vset: number;
  iset: number;
  /** Componentes en el protoboard (resistores, diodos, capacitores…), cada uno con sus patas en agujeros. */
  parts: PartDef[];
  gen?: GenDef;
  scope?: ScopeDef;
  /** Cálculos teóricos que muestra el panel para los circuitos con capacitores. */
  analysis?: Analysis;
  jumpers: JumperDef[];
  tasks: string[];
  /** Circuito libre: semilla del sorteo por pieza. */
  seed?: number;
}

const res = (id: string, a: string, b: string, spec: ResistorSpec): ResistorDef => ({ kind: "resistor", id, legs: { a, b }, spec });
const dio = (id: string, a: string, k: string, type: DiodeType): DiodeDef => ({ kind: "diode", id, legs: { a, k }, type });
const cap = (id: string, a: string, b: string, nominal: number): CapacitorDef => ({ kind: "capacitor", id, legs: { a, b }, nominal });
const bjt = (id: string, c: string, b: string, e: string, type: BjtType): BjtDef => ({ kind: "bjt", id, legs: { c, b, e }, type });
const pot = (id: string, a: string, w: string, b: string, nominal: number, pos?: number): PotDef => ({ kind: "pot", id, legs: { a, w, b }, nominal, ...(pos === undefined ? {} : { pos }) });

const q = (nominal: number, tolerance: 0.05 | 0.01 = 0.05, power: ResistorSpec["power"] = 0.25): ResistorSpec => ({
  nominal,
  tolerance,
  power,
});

export const WIRE = {
  red: "#d42a22",
  black: "#1c1c1c",
  yellow: "#e6c21b",
  green: "#2f9a3e",
  blue: "#2459c4",
  orange: "#e5741c",
  white: "#e8e8e8",
};

export const CIRCUITS: CircuitDef[] = [
  {
    id: "ohm",
    group: "Resistores",
    name: "Ley de Ohm: un resistor",
    description: "Una resistencia conectada a la fuente. Medí V, I y calculá P = V·I.",
    vset: 5,
    iset: 0.1,
    parts: [res("R1", "14d", "14g", q(1000))],
    jumpers: [
      { id: "J1", a: "RT+:14", b: "14a", color: WIRE.red },
      { id: "J2", a: "14j", b: "RB-:14", color: WIRE.black },
    ],
    tasks: [
      "Multímetro en V⎓, punta roja en VΩ: medí la tensión sobre R1 (agujeros 14a–e y 14f–j).",
      "Apagá la fuente, poné el multímetro en Ω y medí R1: vas a ver su valor REAL, no el nominal.",
      "Para medir corriente: quitá el puente J1, pasá la punta roja a la borna mA y poné las puntas en los dos agujeros que quedaron abiertos (en serie).",
      "Calculá P = V·I y comparala con V²/R e I²·R.",
    ],
  },
  {
    id: "serie",
    group: "Resistores",
    name: "Serie: divisor de tensión",
    description: "Tres resistencias en serie. La corriente es la misma en todo el lazo y las tensiones se reparten.",
    vset: 10,
    iset: 0.1,
    parts: [
      res("R1", "8c", "12c", q(1000)),
      res("R2", "12b", "16b", q(2200)),
      res("R3", "18e", "18h", q(4700)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:8", b: "8a", color: WIRE.red },
      { id: "J2", a: "16d", b: "18d", color: WIRE.yellow, arc: 3 },
      { id: "J3", a: "18j", b: "RB-:18", color: WIRE.black },
    ],
    tasks: [
      "Medí la tensión en cada resistor y verificá que V1 + V2 + V3 = V de la fuente (ley de Kirchhoff de tensiones).",
      "Medí la corriente abriendo J1 y después abriendo J2: es la misma.",
      "Calculá la potencia de cada resistor. ¿Cuál disipa más y por qué?",
    ],
  },
  {
    id: "paralelo",
    group: "Resistores",
    name: "Paralelo",
    description: "Tres resistencias en paralelo. La tensión es la misma y las corrientes se suman.",
    vset: 5,
    iset: 0.2,
    parts: [
      res("R1", "10d", "10g", q(1000)),
      res("R2", "16d", "16g", q(2200)),
      res("R3", "22d", "22g", q(4700)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:5", b: "5a", color: WIRE.red },
      { id: "J2", a: "5b", b: "10a", color: WIRE.yellow, arc: 4 },
      { id: "J3", a: "5c", b: "16a", color: WIRE.green, arc: 7 },
      { id: "J4", a: "5d", b: "22a", color: WIRE.blue, arc: 10 },
      { id: "J5", a: "10j", b: "RB-:10", color: WIRE.black },
      { id: "J6", a: "16j", b: "RB-:16", color: WIRE.black },
      { id: "J7", a: "22j", b: "RB-:22", color: WIRE.black },
    ],
    tasks: [
      "Medí la tensión sobre cada resistor: es la misma.",
      "Medí la corriente de cada rama (abrí J2, J3 o J4) y la total (abrí J1). Verificá I = I1 + I2 + I3 (Kirchhoff de corrientes).",
      "Calculá la resistencia equivalente con V/I y comparala con la teoría.",
    ],
  },
  {
    id: "mixto",
    group: "Resistores",
    name: "Mixto: serie-paralelo",
    description: "R1 en serie con el paralelo de R2 y R3.",
    vset: 9,
    iset: 0.1,
    parts: [
      res("R1", "5c", "9c", q(1000)),
      res("R2", "12d", "12g", q(2200)),
      res("R3", "18d", "18g", q(3300)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:5", b: "5a", color: WIRE.red },
      { id: "J2", a: "9a", b: "12a", color: WIRE.yellow, arc: 3 },
      { id: "J3", a: "9b", b: "18a", color: WIRE.green, arc: 6 },
      { id: "J4", a: "12j", b: "RB-:12", color: WIRE.black },
      { id: "J5", a: "18j", b: "RB-:18", color: WIRE.black },
    ],
    tasks: [
      "Medí la tensión en R1 y en el paralelo R2‖R3.",
      "Medí la corriente total (J1) y la de cada rama (J2/J3 o J4/J5).",
      "Calculá la potencia total entregada por la fuente y comparala con la suma de las potencias de cada resistor.",
    ],
  },
  {
    id: "carga",
    group: "Resistores",
    name: "Efecto de carga del voltímetro",
    description: "Divisor con resistencias de 4,7 MΩ: la impedancia de entrada del multímetro (10 MΩ) altera la medición.",
    vset: 10,
    iset: 0.01,
    parts: [
      res("R1", "8c", "12c", q(4.7e6, 0.01)),
      res("R2", "12e", "12h", q(4.7e6, 0.01)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:8", b: "8a", color: WIRE.red },
      { id: "J2", a: "12j", b: "RB-:12", color: WIRE.black },
    ],
    tasks: [
      "En teoría el punto medio está a 5,00 V. Medilo: vas a leer cerca de 4 V.",
      "Explicación: los 10 MΩ del multímetro quedan en paralelo con R2 (4,7 MΩ ‖ 10 MΩ ≈ 3,2 MΩ).",
      "Probá con R1 = R2 = 10 kΩ: el error desaparece. Regla práctica: la impedancia del instrumento tiene que ser ≫ que la del circuito.",
    ],
  },
  {
    id: "led",
    group: "Diodos y LED",
    name: "LED con resistencia limitadora",
    description: "Un LED rojo con su resistencia en serie. La resistencia fija la corriente: I = (V − Vf) / R.",
    vset: 5,
    iset: 0.5,
    parts: [
      res("R1", "8c", "12c", q(330)),
      dio("LED1", "12h", "11h", "led-rojo"),
    ],
    jumpers: [
      { id: "J1", a: "RT+:8", b: "8a", color: WIRE.red },
      { id: "J2", a: "12e", b: "12f", color: WIRE.green, arc: 1 },
      { id: "J3", a: "8b", b: "12b", color: WIRE.yellow, arc: 2.2, present: false },
      { id: "J4", a: "11j", b: "RB-:11", color: WIRE.black },
    ],
    tasks: [
      "Encendé la fuente: el LED prende. La pata larga es el ánodo (+) y el lado plano del borde, el cátodo (−).",
      "Medí la tensión sobre el LED (tiras 12f–j y 11f–j) y sobre R1: las dos suman los 5 V de la fuente.",
      "Medí la corriente quitando J1 (multímetro en serie, borna mA): I = (5 V − Vf) / 330 Ω ≈ 9 mA, bien por debajo del máximo de 30 mA.",
      "Probá otros colores en el panel de componentes: con la misma R, el azul y el blanco (Vf ≈ 3 V) toman menos corriente que el rojo (Vf ≈ 1,8 V).",
      "¿Y sin resistencia? Poné el puente J3, que la cortocircuita: con 0,5 A de límite el LED se quema al instante. Reemplazalo, bajá el límite a 0,025 A y repetí: la fuente entra en CC y el LED sobrevive. Esa limitación es lo que hace la resistencia.",
      "Calculá la R para 20 mA con 5 V: R = (5 − 1,8) / 0,02 = 160 Ω → se usa el valor comercial siguiente, 180 Ω. Probala.",
    ],
  },
  {
    id: "diodo",
    group: "Diodos y LED",
    name: "Diodo: directa e inversa",
    description: "Un 1N4007 en serie con 1 kΩ. En directa conduce con ≈ 0,6 V de caída; en inversa bloquea.",
    vset: 5,
    iset: 0.1,
    parts: [
      res("R1", "8c", "12c", q(1000)),
      dio("D1", "12d", "12g", "1N4007"),
    ],
    jumpers: [
      { id: "J1", a: "RT+:8", b: "8a", color: WIRE.red },
      { id: "J2", a: "12j", b: "RB-:12", color: WIRE.black },
    ],
    tasks: [
      "Medí la tensión sobre D1 (ánodo en la tira 12a–e, cátodo —el lado de la banda— en 12f–j): ≈ 0,6 V. El resto de los 5 V cae en R1.",
      "Medí la corriente (quitá J1): ≈ 4,4 mA = (5 V − 0,6 V) / 1 kΩ.",
      "Dalo vuelta (botón «Dar vuelta» en el panel): queda en inversa. La corriente es prácticamente cero y los 5 V quedan sobre el diodo.",
      "Apagá la fuente y usá la prueba de diodos (llave en Ω y SELECT hasta ▶|): con la roja en el ánodo marca ≈ 0,55 V; al revés, OL. Así se encuentra el cátodo de un diodo sin marcas.",
      "Con el diodo en directa subí la fuente a 10 V: la corriente se duplica, pero la caída en el diodo apenas pasa de ≈ 0,62 a 0,65 V. Un diodo no se comporta como una resistencia.",
    ],
  },
  {
    id: "curva",
    group: "Diodos y LED",
    name: "Curva I-V de un LED",
    description: "LED con 100 Ω (±1 %) en serie para medir la corriente. Variá la tensión de la fuente y armá la curva punto por punto.",
    vset: 1,
    iset: 0.05,
    parts: [
      res("R1", "8c", "12c", q(100, 0.01, 0.5)),
      dio("LED1", "12h", "11h", "led-rojo"),
    ],
    jumpers: [
      { id: "J1", a: "RT+:8", b: "8a", color: WIRE.red },
      { id: "J2", a: "12e", b: "12f", color: WIRE.green, arc: 1 },
      { id: "J3", a: "11j", b: "RB-:11", color: WIRE.black },
    ],
    tasks: [
      "Con la fuente apagada medí R1 con el óhmetro: es de ±1 %, pero conviene usar su valor real.",
      "Encendé la fuente. Dejá la punta roja en el ánodo (tira 12f–j) y alterná la negra: en el riel − leés la tensión del LED (Vd); en el riel + leés −V_R. Anotá las dos (Espacio).",
      "En «Curva I-V» (cuaderno) elegí Vd y V_R: la corriente sale de I = V_R / R. Agregá el punto.",
      "Repetí con la fuente en 0,5 · 1 · 1,5 · 1,7 · 1,8 · 2 · 2,5 · 3 · 4 · 5 V. Casi no hay corriente hasta ≈ 1,6 V y después sube de golpe: es el codo del diodo.",
      "Cambiá el LED por otro color o por el 1N4007 y compará dónde está el codo. También podés medir la corriente directo en serie, con la borna mA, quitando J1.",
    ],
  },
  {
    id: "rectificador",
    group: "Diodos y LED",
    name: "Rectificador de media onda con filtro",
    description:
      "El generador hace de transformador (senoidal de 50 Hz, ±10 V). El 1N4007 deja pasar solo los semiciclos positivos y el electrolítico de 47 µF los «rellena»: queda una continua con ripple.",
    vset: 5,
    iset: 0.1,
    parts: [
      res("R1", "12f", "18f", q(4700)),
      dio("D1", "12d", "12g", "1N4007"),
      cap("C1", "12i", "13i", 47e-6),
    ],
    gen: { pos: "12a", neg: "RB-:28", wave: "sine", freq: 50, vpp: 20, offset: 0 },
    scope: {
      ch1: "12b",
      ch2: "12h",
      gnd: "RB-:24",
      tdiv: 5e-3,
      hpos: 0,
      ch: [
        { vdiv: 5, pos: 0 },
        { vdiv: 5, pos: 0 },
      ],
      trig: { src: 0, level: 0 },
    },
    analysis: "rectifier",
    jumpers: [
      { id: "J1", a: "13j", b: "RB-:14", color: WIRE.black, arc: 1 },
      { id: "J2", a: "18j", b: "RB-:18", color: WIRE.black },
    ],
    tasks: [
      "Encendé la salida del generador (OUTPUT). En el osciloscopio, CH1 (amarillo) es la senoidal de entrada y CH2 (celeste) la salida sobre R1.",
      "Quitá el puente J1: el capacitor queda desconectado y ves la media onda pura. La salida llega a ≈ 0,7 V menos que el pico de entrada (la caída del diodo) y vale cero en los semiciclos negativos.",
      "Volvé a poner J1: el capacitor se carga en cada pico y se descarga por R1 el resto del ciclo. Medí el ripple: CH2 en acoplamiento AC y 0,2 V/div. Teoría: ΔV ≈ I / (f·C) = (≈ 8,7 V / 4,7 kΩ) / (50 Hz · 47 µF) ≈ 0,8 V.",
      "El ripple medido da ≈ 20 % menos: la fórmula supone que el capacitor se descarga durante el período entero, pero en realidad se vuelve a cargar un poco antes del pico. Es una cota, útil para elegir C.",
      "Cambiá C1 por 10 µF o por 470 µF en el panel y compará el ripple. Bajá R1 a 1 kΩ (más carga): el ripple crece.",
      "Con el multímetro en V⎓ sobre la salida leés el promedio; en V~, el valor eficaz del ripple. Probá dar vuelta el electrolítico (botón del panel): al revés conduce como un diodo, el filtro deja de funcionar y se calienta. Con una fuente que entregue más corriente se inflaría: no lo hagas con uno de verdad.",
      "Mirá CH1 con y sin el capacitor: con el capacitor, la senoidal se aplana en los picos. Son los pulsos de corriente de carga cayendo en los 50 Ω de salida del generador.",
    ],
  },
  {
    id: "rc",
    group: "Capacitores y señales",
    name: "Carga y descarga RC",
    description:
      "Una cuadrada de 0 a 5 V carga y descarga un capacitor de 100 nF a través de 10 kΩ. La constante de tiempo τ = R·C = 1 ms es lo que tarda en llegar al 63,2 % del salto.",
    vset: 5,
    iset: 0.1,
    parts: [
      res("R1", "8d", "14d", q(10000)),
      cap("C1", "14e", "14f", 100e-9),
    ],
    gen: { pos: "8b", neg: "RB-:28", wave: "square", freq: 100, vpp: 5, offset: 2.5 },
    scope: {
      ch1: "8a",
      ch2: "14a",
      gnd: "RB-:20",
      tdiv: 1e-3,
      hpos: 4e-3,
      ch: [
        { vdiv: 1, pos: -2.5 },
        { vdiv: 1, pos: -2.5 },
      ],
      trig: { src: 0, level: 2.5 },
    },
    analysis: "rc",
    jumpers: [{ id: "J1", a: "14j", b: "RB-:14", color: WIRE.black }],
    tasks: [
      "Encendé la salida del generador (OUTPUT). CH1 (amarillo) es la cuadrada de entrada y CH2 (celeste) la tensión del capacitor: sube y baja como una exponencial.",
      "Activá los cursores de tiempo (CURSOR): poné el A en el flanco de subida y mové el B hasta que CH2 marque 3,16 V (el 63,2 % de 5 V). El ΔT es la constante de tiempo: ≈ 1 ms.",
      "Verificá que a los 5τ (5 ms) el capacitor está prácticamente cargado (99,3 %). Por eso con 100 Hz (5 ms por semiciclo) llega justo.",
      "Cambiá R1 o C1 en el panel y volvé a medir τ. Subí la frecuencia a 1 kHz: ya no le da el tiempo de cargarse y la salida se vuelve un triángulo chiquito alrededor de 2,5 V.",
      "Con el multímetro en V⎓ sobre el capacitor leés el promedio (≈ 2,5 V): el instrumento integra durante ≈ 0,3 s y no ve las subidas y bajadas.",
    ],
  },
  {
    id: "pasabajos",
    group: "Capacitores y señales",
    name: "Filtro RC pasabajos",
    description:
      "R = 1 kΩ y C = 100 nF: deja pasar las frecuencias bajas y atenúa las altas. En la frecuencia de corte fc = 1/(2πRC) ≈ 1,59 kHz la salida cae al 70,7 % y atrasa 45°.",
    vset: 5,
    iset: 0.1,
    parts: [
      res("R1", "8d", "14d", q(1000)),
      cap("C1", "14e", "14f", 100e-9),
    ],
    gen: { pos: "8b", neg: "RB-:28", wave: "sine", freq: 200, vpp: 4, offset: 0 },
    scope: {
      ch1: "8a",
      ch2: "14a",
      gnd: "RB-:20",
      tdiv: 1e-3,
      hpos: 0,
      ch: [
        { vdiv: 1, pos: 0 },
        { vdiv: 1, pos: 0 },
      ],
      trig: { src: 0, level: 0 },
    },
    analysis: "lowpass",
    jumpers: [{ id: "J1", a: "14j", b: "RB-:14", color: WIRE.black }],
    tasks: [
      "Encendé la salida del generador. A 200 Hz la salida (CH2) es casi igual a la entrada (CH1): estamos en la banda de paso.",
      "Subí la frecuencia hasta ≈ 1,5 kHz (perilla del generador o el panel) y usá AUTOSET. Buscá la frecuencia en la que Vpp de CH2 es el 70,7 % de la de CH1: es la frecuencia de corte.",
      "Mirá el desfasaje que mide el osciloscopio (Fase): en fc es de −45°. También lo podés medir con cursores: Δt entre los cruces por cero × f × 360°.",
      "Seguí subiendo: a 10 × fc la salida es ≈ 1/10 de la entrada (−20 dB por década) y atrasa casi 90°.",
      "Armá el diagrama de Bode en el cuaderno: a cada frecuencia (de 100 Hz a 20 kHz, dos o tres por década) apretá AUTOSET, «Tomar del osciloscopio» y «Agregar punto». La columna Pendiente dice cuántos dB por década cae cada tramo: se acerca a −20 recién bien arriba de fc. Con «Ver valores teóricos» aparece la curva del filtro con los valores nominales.",
      "Comparando CH2 con CH1, los 50 Ω de salida del generador no cuentan: CH1 mide la entrada real del filtro, después de esa caída. Si en cambio comparás con la amplitud que programa el generador, la fc da menor, porque sus 50 Ω quedan en serie con R1: 1/(2π·1050 Ω·100 nF) ≈ 1,52 kHz.",
      "Probá con una cuadrada de 200 Hz y después de 5 kHz: el filtro redondea los flancos (se come los armónicos altos) y a 5 kHz queda casi un triángulo.",
    ],
  },
  // ---------------------------------------------------------------- transistores, zener y pote (0.5.0)
  // Van al final: los links de ejercicio y el circuito por defecto dependen del orden de los de arriba.
  // Los TO-92 van con la primera pata del pinout en la columna más chica (la cara plana mira al alumno)
  // y los potenciómetros ocupan los 3 × 3 agujeros detrás de sus patas.
  {
    id: "llave",
    group: "Transistores",
    name: "Transistor como llave de un LED",
    description:
      "Un BC547B prende y apaga un LED. Con corriente de base el transistor satura y entre colector y emisor queda como una llave cerrada; sin ella, se corta.",
    vset: 5,
    iset: 0.1,
    parts: [
      res("RC", "12d", "12g", q(330)),
      dio("LED1", "12i", "13i", "led-rojo"),
      bjt("Q1", "13f", "14f", "15f", "BC547B"),
      res("RB", "18d", "18g", q(10000)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:12", b: "12a", color: WIRE.red },
      { id: "J2", a: "15j", b: "RB-:15", color: WIRE.black },
      { id: "J3", a: "RT+:18", b: "18a", color: WIRE.orange },
      { id: "J4", a: "14h", b: "18h", color: WIRE.yellow, arc: 2.5 },
    ],
    tasks: [
      "Encendé la fuente: por J3 y RB entra corriente a la base y el LED prende. El BC547B tiene las patas C-B-E de izquierda a derecha mirando la cara plana: colector en la tira 13, base en la 14 y emisor en la 15.",
      "Medí Vce (roja en el colector, tira 13f–j; negra en el emisor, 15f–j): ≈ 0,06 V. El transistor está saturado: entre colector y emisor se comporta como una llave cerrada.",
      "Medí Ic quitando J1 y Ib quitando J3 (borna mA, en serie): ≈ 9,5 mA y ≈ 0,44 mA. Ic/Ib da ≈ 22, mucho menos que el β del BC547B (200 a 450): en saturación la corriente la fija lo que hay en el colector (RC y el LED), no el transistor.",
      "Quitá J3: sin corriente de base el transistor se corta y el LED se apaga. Medí Vce: ahora casi toda la tensión de la fuente queda entre colector y emisor.",
      "Volvé a poner J3 y probá RB de 220 kΩ y de 470 kΩ: con poca corriente de base el transistor sale de saturación, Vce sube y el LED brilla menos. Regla práctica para una llave: Ib de por lo menos Ic/10.",
      "Cambiá el transistor por un 2N2222A en el panel. Queda en los mismos agujeros y con la cara plana para el mismo lado, pero su pinout es E-B-C: el colector quedó en la tira 15 y el emisor en la 13. El LED brilla mucho menos (≈ 2,7 mA): el transistor trabaja en activa inversa, con un β de ≈ 6. Dalo vuelta (botón «Dar vuelta»): con la cara plana para atrás, el colector vuelve a la tira 13 y el LED prende como antes.",
    ],
  },
  {
    id: "emisor",
    group: "Transistores",
    name: "Amplificador emisor común",
    description:
      "Un BC547B polarizado con un divisor amplifica la senoidal del generador. La ganancia la fijan RC y RE (≈ RC/(RE + re) ≈ 4,5, invertida); con una señal grande, la salida se recorta.",
    vset: 12,
    iset: 0.1,
    parts: [
      res("RC", "14d", "14g", q(4700)),
      res("R1", "20d", "20g", q(47000)),
      res("R2", "20i", "RB-:20", q(10000)),
      res("RE", "16i", "RB-:16", q(1000)),
      cap("C1", "20h", "21h", 470e-9),
      bjt("Q1", "14h", "15h", "16h", "BC547B"),
    ],
    gen: { pos: "21j", neg: "RB-:28", wave: "sine", freq: 1000, vpp: 0.5, offset: 0 },
    scope: {
      ch1: "21f",
      ch2: "14j",
      gnd: "RB-:26",
      tdiv: 0.5e-3,
      hpos: 0,
      ch: [
        { vdiv: 0.2, pos: 0 },
        { vdiv: 1, pos: 0, coupling: "AC" },
      ],
      trig: { src: 0, level: 0 },
    },
    jumpers: [
      { id: "J1", a: "RT+:14", b: "14a", color: WIRE.red },
      { id: "J2", a: "RT+:20", b: "20a", color: WIRE.red },
      { id: "J3", a: "15f", b: "20f", color: WIRE.yellow, arc: 2 },
    ],
    tasks: [
      "Encendé la fuente (12 V) y medí el punto de reposo, sin señal: la base queda a ≈ 2,1 V por el divisor R1-R2 (J3 la une a la tira 20), el emisor ≈ 0,65 V más abajo (≈ 1,45 V: IE ≈ 1,45 mA por RE) y el colector a 12 V − 1,45 mA · 4,7 kΩ ≈ 5,2 V.",
      "Encendé el generador (senoidal de 0,5 Vpp a 1 kHz). CH1 (amarillo) es la entrada y CH2 (celeste) el colector, en acoplamiento AC: la salida es ≈ 4,5 veces más grande e invertida (cuando la entrada sube, la salida baja).",
      "La ganancia es ≈ RC / (RE + re), con re = 25 mV / IE ≈ 18 Ω: 4,7 kΩ / 1018 Ω ≈ 4,6, y un poco menos con los valores reales. Casi no depende de β: por eso da lo mismo con cualquier BC547B, o con un 2N2222A, si después de cambiarlo lo das vuelta para que el colector siga en la tira 14.",
      "Subí la amplitud de a poco: arriba de ≈ 1,3 Vpp se achata la parte de abajo de la salida (el transistor satura: Vce no baja de ≈ 0,2 V); arriba de ≈ 2,5 Vpp se recorta también arriba (corte: el colector no pasa de 12 V).",
      "C1 deja pasar la señal pero no la continua: sin él, el generador (50 Ω a masa) le sacaría la polarización a la base. Bajá la frecuencia a 20 Hz: la ganancia cae a menos de la mitad porque C1 ya no es un corto (fc ≈ 1/(2π · 8 kΩ · 470 nF) ≈ 40 Hz).",
    ],
  },
  {
    id: "salida",
    group: "Transistores",
    name: "Curvas de salida del transistor",
    description:
      "Ic en función de Vce para distintas corrientes de base. P1 ajusta Ib y P2 la resistencia de colector, y con ella Vce. Los puntos se arman en el cuaderno.",
    vset: 10,
    iset: 0.1,
    parts: [
      res("RC", "12d", "12f", q(100, 0.01)),
      res("RB", "20d", "20f", q(220000)),
      bjt("Q1", "16h", "17h", "18h", "BC547B"),
      pot("P2", "5j", "7j", "9j", 5000, 0),
      pot("P1", "24j", "26j", "28j", 1e6, 0.25),
    ],
    analysis: "curves",
    // los potes van en las puntas, con el eje hacia el frente: sus carcasas tapan las tiras de las patas, y los puentes
    // J4, J5, J6 y JB las sacan a la parte del protoboard que se ve
    jumpers: [
      { id: "J1", a: "RT+:12", b: "12a", color: WIRE.red },
      { id: "J2", a: "18j", b: "RB-:18", color: WIRE.black },
      { id: "J3", a: "RT+:20", b: "20a", color: WIRE.red },
      { id: "JC", a: "14f", b: "16f", color: WIRE.yellow, arc: 2 },
      { id: "JB", a: "26f", b: "17f", color: WIRE.green, arc: 6 },
      { id: "J4", a: "12g", b: "5g", color: WIRE.orange },
      { id: "J5", a: "7h", b: "14h", color: WIRE.orange },
      { id: "J6", a: "20g", b: "24g", color: WIRE.green },
    ],
    tasks: [
      "P1 ajusta la corriente de base: Ib = (10 V − Vbe) / (RB + la parte de P1 en uso). P2 es una resistencia variable en el colector: cuanto más la girás, más tensión cae en ella y menos queda entre colector y emisor (Vce). Los dos potes van en las puntas del protoboard, y los puentes llevan sus patas al circuito.",
      "Ib es de microamperes: medila como la tensión sobre RB (entre las tiras 20a–e y 20f) dividida por RB (220 kΩ: medila con el óhmetro). Con P1 como viene da ≈ 20 µA.",
      "Ic: la tensión sobre RC (100 Ω ±1 %, entre 12a–e y 12f) dividida por 100 Ω, o directo con la borna mA quitando JC. Vce: roja en el colector (tira 16) y negra en el emisor (tira 18).",
      "En el cuaderno, «Curvas de salida»: elegí Vce, Ic e Ib y agregá el punto. Girá P2 de punta a punta: mientras Vce está por arriba de ≈ 0,5 V, Ic casi no cambia (región activa: el transistor es una fuente de corriente controlada por Ib); por debajo, Ic cae (saturación).",
      "Repetí con Ib ≈ 10 µA y ≈ 30 µA (girando P1): las curvas se separan en proporción a Ib, Ic ≈ β·Ib. La leve subida de Ic con Vce en la región activa es el efecto Early.",
      "Ojo con la temperatura: con 10 mA y 8 V el transistor disipa 80 mW y se calienta ≈ 20 °C en unos 15 s. β sube con la temperatura y la curva se mueve mientras medís: anotá rápido, o esperá a que se estabilice.",
    ],
  },
  {
    id: "zener",
    group: "Diodos y LED",
    name: "Regulador con zener",
    description:
      "Un zener de 5,1 V en inversa con R1 en serie: aunque cambie la fuente, la salida se queda cerca de su tensión de ruptura. R1 se lleva la diferencia.",
    vset: 9,
    iset: 0.1,
    parts: [
      res("R1", "12d", "12g", q(470)),
      dio("DZ1", "16i", "12i", "BZX79-C5V1"),
      res("RL", "20i", "RB-:20", q(2200)),
    ],
    jumpers: [
      { id: "J1", a: "RT+:12", b: "12a", color: WIRE.red },
      { id: "J2", a: "16j", b: "RB-:16", color: WIRE.black },
      { id: "JL", a: "12h", b: "20h", color: WIRE.yellow, arc: 2.5, present: false },
    ],
    tasks: [
      "Encendé la fuente (9 V) y medí la salida, sobre el zener (tira 12f–j y riel −): ≈ 5,3 V. El zener está en inversa (la banda del cátodo del lado de R1) y conduce en la ruptura.",
      "Medí la corriente del zener quitando J2 (borna mA): (9 V − 5,3 V) / 470 Ω ≈ 8 mA.",
      "Variá la fuente de 7 a 12 V: la entrada cambia 5 V y la salida apenas unas décimas; la diferencia queda en R1. Es la regulación de línea.",
      "La hoja de datos da Vz con 5 mA (de 4,8 a 5,4 V para el C5V1): ajustá la fuente hasta que el amperímetro marque 5,00 mA y medí Vz. Cada zener da distinto, dentro de ese rango.",
      "Poné JL: conecta una carga de 2,2 kΩ. La salida baja muy poco, porque la corriente de la carga sale de la que antes iba al zener. Si la carga pide más de lo que entrega R1, el zener deja de conducir y la salida cae: probá RL de 470 Ω.",
      "Potencia: con 12 V y sin carga, el zener disipa ≈ 5,5 V · 14 mA ≈ 75 mW, lejos de los 500 mW del BZX79. Lo que lo protege es R1.",
    ],
  },
  {
    id: "pote",
    group: "Resistores",
    name: "Divisor con potenciómetro",
    description: "Un potenciómetro de 10 kΩ entre + y −: el cursor toma una parte de la tensión, de 0 a 5 V según cuánto lo gires.",
    vset: 5,
    iset: 0.1,
    parts: [pot("P1", "24j", "26j", "28j", 10000), res("RL", "16i", "RB-:16", q(10000))],
    // el pote va en la punta, con el eje hacia el frente: su carcasa tapa las tiras de las patas, y J3, J4 y JW las
    // sacan a la parte del protoboard que se ve
    jumpers: [
      { id: "J1", a: "RT+:14", b: "14a", color: WIRE.red },
      { id: "J2", a: "14e", b: "14f", color: WIRE.red, arc: 1 },
      { id: "J3", a: "14h", b: "24h", color: WIRE.red },
      { id: "J4", a: "28g", b: "22g", color: WIRE.black },
      { id: "JL", a: "20g", b: "16g", color: WIRE.yellow, arc: 2.5, present: false },
      { id: "J5", a: "22j", b: "RB-:22", color: WIRE.black },
      { id: "JW", a: "26f", b: "20f", color: WIRE.orange },
    ],
    tasks: [
      "Encendé la fuente y medí la tensión del cursor respecto del riel −: el puente JW la saca a la tira 20f–j. Girá el eje (con la rueda del mouse o arrastrando sobre el pote): va de 0 a 5 V.",
      "Con el cursor al medio da 2,5 V: las dos partes de la pista son iguales. En general, Vsal = 5 V · R(cursor–b) / R(total). El panel muestra dónde está el cursor.",
      "Apagá la fuente, quitá J2 y J5 para aislarlo y medí con el óhmetro entre los extremos (tiras 14 y 22, que J3 y J4 unen a las patas): es el valor real de la pista, que en un potenciómetro de carbón puede estar hasta ±20 % lejos de los 10 kΩ. Del cursor (tira 20) a cada extremo, las dos partes suman el total.",
      "Volvé a armarlo, dejá el cursor al medio y poné el puente JL, que conecta RL = 10 kΩ a la salida: la tensión cae de 2,5 a ≈ 2 V, porque RL queda en paralelo con la mitad de abajo de la pista. Un divisor da la tensión calculada solo si lo que se le conecta toma mucha menos corriente que la que circula por él.",
      "Medí la corriente que entrega la fuente (quitá J1) con el cursor en distintas posiciones: sin carga es siempre la misma, 5 V sobre el valor real de la pista (≈ 0,5 mA); con la carga, cambia con la posición.",
    ],
  },
];
