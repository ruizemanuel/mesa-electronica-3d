import { acSolve, argDeg, cdiv, mag, type Phasor } from "./ac";
import { Bench, EARTH, GROUND, LEAD_PROBE, type ProbeTarget, type PsuPost } from "./bench";
import { CIRCUITS, legHoles, netOfHole, partsOf, type CircuitDef } from "./circuits";
import { DIODE_MODELS, type DiodeType } from "./diode";
import { NODE, RANGES, accuracyOf, autoRanges, type Range } from "./dmm";
import { GEN_F_MAX, formatFreq, type Wave } from "./fgen";
import { solve } from "./mna";
import { AMBIENT_C, E12, eSeriesValues, formatSI } from "./resistor";
import { Rng, hashSeed } from "./rng";
import { ADC_PER_DIV, HDIVS, POINTS, TDIVS, VDIVS, nextUp } from "./scope";
import { Transient } from "./transient";

/**
 * Ejercicios con corrección automática sobre los circuitos guía.
 *
 * Un ejercicio es solo datos (circuito, semilla, valores elegidos y consignas), así se puede guardar en
 * un link. Los valores nominales salen de la semilla y quedan ocultos; las muestras reales de los
 * componentes también salen de la semilla, así el mismo link arma exactamente el mismo circuito.
 *
 * La respuesta de referencia no sale de la fórmula del libro sino de simular la medición en un banco
 * gemelo (las mismas muestras de componentes, sanas y como se armaron): con el voltímetro cargando el
 * circuito, el amperímetro en serie con su shunt, los 50 Ω del generador y las puntas de 10 MΩ del
 * osciloscopio. Las lecturas válidas forman un intervalo (por ejemplo, de frío a caliente, porque los
 * resistores cambian con la temperatura) y la banda aceptada le suma la exactitud del instrumento:
 * - Multímetro: ±(% + dígitos) del rango que elige el autorango para ese valor.
 * - Osciloscopio: los niveles del conversor (25 por división) y la separación entre puntos de la
 *   pantalla (los cursores), con escalas razonables (la señal ocupa hasta 5 divisiones; la base de
 *   tiempo muestra el fenómeno entero).
 * La tolerancia no depende de cómo dejó el alumno los instrumentos: si no, un rango grueso "compraría"
 * tolerancia.
 *
 * Si la respuesta está fuera, se buscan los errores típicos: el prefijo, el signo, la magnitud de otro
 * componente, la tensión de la fuente, el 50 % en vez del 63,2 %, ω en vez de f, olvidarse los 50 Ω
 * del generador, el valor eficaz en vez del pico a pico, otra tensión de la fuente…
 */

// ------------------------------------------------------------------ tipos

export type Unit = "V" | "A" | "Ω" | "W" | "s" | "Hz" | "°" | "dB" | "dB/déc" | "F";

/** Una medición con el multímetro: qué función y dónde se apoyan las puntas. */
export type DmmMeas =
  /** V⎓ entre dos agujeros o bornes ("psu+", "psu-"). */
  | { m: "V"; red: string; black: string }
  /** mA⎓ en serie: se quita el puente `via` y las puntas van en sus dos agujeros. */
  | { m: "I"; via: string }
  /** Ω sobre el componente aislado, con la fuente apagada. */
  | { m: "R"; element: string };

export type TaskSpec =
  | { kind: "dmm"; meas: DmmMeas }
  /** Cuenta con dos mediciones: P = V·I, R = V/I. `element`: el componente (para aceptar también V²/R e I²·R). */
  | { kind: "calc"; op: "mul" | "div"; a: DmmMeas; b: DmmMeas; element?: string; what: "P" | "Pin" | "Req" }
  /** Constante de tiempo de la carga de un capacitor, con los cursores (CH2 en `probe`). */
  | { kind: "tau"; cap: string; probe: string }
  /** Capacidad a partir de τ y de la resistencia `r` por la que se carga. */
  | { kind: "capFromTau"; cap: string; probe: string; r: string }
  /** Frecuencia de corte: donde CH2/CH1 = 0,707 (o la fase es −45°). */
  | { kind: "fc"; input: string; output: string }
  /** Atraso de la salida respecto de la entrada a una frecuencia (grados). */
  | { kind: "phase"; input: string; output: string; freq: number }
  /** Atenuación a una frecuencia (dB). */
  | { kind: "atten"; input: string; output: string; freq: number }
  /** Cuántos dB por década cae la salida entre f1 y f2 (con las atenuaciones medidas en las dos). */
  | { kind: "slope"; input: string; output: string; f1: number; f2: number }
  /** Ripple pico a pico de una salida, con el osciloscopio. */
  | { kind: "ripple"; probe: string }
  /** Tensión media con el multímetro en V⎓ (señal que varía). */
  | { kind: "avg"; red: string; black: string };

export interface Task {
  prompt: string;
  unit: Unit;
  spec: TaskSpec;
  /** Tensión de la fuente para esta consigna (si no se indica, la del ejercicio). */
  vset?: number;
  /** Cómo se mide (se muestra si la respuesta queda lejos y al ver la solución). */
  how: string;
}

export interface GenSetup {
  wave: Wave;
  freq: number;
  vpp: number;
  offset: number;
}

export interface ExerciseSetup {
  /** Valores nominales (ocultos) por id. */
  resistors: Record<string, number>;
  caps: Record<string, number>;
  diodes: Record<string, DiodeType>;
  vset: number;
  iset: number;
  gen?: GenSetup;
  /** Ajustes con los que arranca el osciloscopio (como lo dejaría un ayudante). */
  scope?: { tdiv: number; hpos: number; vdiv: [number, number]; pos: [number, number]; trigLevel: number };
}

export interface Exercise {
  circuit: string;
  seed: number;
  setup: ExerciseSetup;
  tasks: Task[];
}

/** Intervalo de respuestas aceptadas. */
export interface Band {
  lo: number;
  hi: number;
}
/** Error típico: si la respuesta cae en [lo, hi], se explica `why`. */
export interface Mistake extends Band {
  why: string;
}

export interface Reference {
  /** Valor central (el que se muestra como solución). */
  value: number;
  /** Lecturas ideales posibles (sin el error del instrumento): de frío a caliente, según el método… */
  lo: number;
  hi: number;
  /** Bandas aceptadas: la principal (con la exactitud del instrumento) y las de otros métodos válidos. */
  bands: Band[];
  /** Explicación de la tolerancia. */
  tol: string;
  mistakes: Mistake[];
}

export type VerdictKind = "ok" | "prefix" | "sign" | "mistake" | "close" | "far";
export interface Verdict {
  ok: boolean;
  kind: VerdictKind;
  message: string;
}

// ------------------------------------------------------------------ formato y lectura de respuestas

const comma = (x: number, d: number) => x.toFixed(d).replace(".", ",");

/** Valor con su unidad, en el formato de la app (coma decimal). */
export function formatValue(x: number, unit: Unit, digits = 4): string {
  if (unit === "°") return `${comma(x, 1)}°`;
  if (unit === "dB") return `${comma(x, 1)} dB`;
  if (unit === "dB/déc") return `${comma(x, 1)} dB/década`;
  if (unit === "Hz") return formatFreq(x);
  return formatSI(x, unit, digits);
}

/** Prefijos que ofrece la respuesta de cada unidad. */
export const UNIT_PREFIXES: Record<Unit, { label: string; mult: number }[]> = {
  V: [
    { label: "mV", mult: 1e-3 },
    { label: "V", mult: 1 },
  ],
  A: [
    { label: "µA", mult: 1e-6 },
    { label: "mA", mult: 1e-3 },
    { label: "A", mult: 1 },
  ],
  Ω: [
    { label: "Ω", mult: 1 },
    { label: "kΩ", mult: 1e3 },
    { label: "MΩ", mult: 1e6 },
  ],
  W: [
    { label: "µW", mult: 1e-6 },
    { label: "mW", mult: 1e-3 },
    { label: "W", mult: 1 },
  ],
  s: [
    { label: "µs", mult: 1e-6 },
    { label: "ms", mult: 1e-3 },
    { label: "s", mult: 1 },
  ],
  Hz: [
    { label: "Hz", mult: 1 },
    { label: "kHz", mult: 1e3 },
  ],
  "°": [{ label: "°", mult: 1 }],
  dB: [{ label: "dB", mult: 1 }],
  "dB/déc": [{ label: "dB/década", mult: 1 }],
  F: [
    { label: "nF", mult: 1e-9 },
    { label: "µF", mult: 1e-6 },
  ],
};

/** Prefijo natural para una magnitud (el mayor que no la hace menor que 1). */
export function naturalPrefix(unit: Unit, x: number): number {
  const list = UNIT_PREFIXES[unit];
  const a = Math.abs(x);
  let best = list[0].mult;
  for (const p of list) if (a >= p.mult * 0.9995) best = p.mult;
  return best;
}

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6 };
const UNIT_WORDS: Record<Unit, string[]> = {
  V: ["V"],
  A: ["A"],
  Ω: ["Ω", "ohm", "ohms", "Ohm"],
  W: ["W"],
  s: ["s", "seg"],
  Hz: ["Hz", "hz", "HZ"],
  "°": ["°", "º", "grados"],
  dB: ["dB", "db", "DB"],
  "dB/déc": ["dB/década", "dB/decada", "dB/déc", "dB/dec", "db/dec", "dB/déc.", "dB/dec.", "dB", "db"],
  F: ["F"],
};

/**
 * Lee lo que escribió el alumno: "4,7", "4.7", "−45", "1,59 k", "4,7 mA", "2e-3". Un prefijo escrito
 * (k, m, µ…) manda sobre el elegido en la lista; la unidad, si se escribe, tiene que ser la pedida.
 */
export function parseAnswer(text: string, unit: Unit, mult = 1): { value: number } | { error: string } {
  let t = text.trim().replace(/[−–]/g, "-").replace(/\s+/g, "");
  if (!t) return { error: "Escribí un número." };
  const words = [...UNIT_WORDS[unit]].sort((a, b) => b.length - a.length);
  const w = words.find((u) => t.endsWith(u));
  // "s" solo también es el final de "ms" / "µs" (bien) pero no de "mA": por eso se busca la unidad pedida
  if (w) t = t.slice(0, -w.length);
  const m = /^([+-]?)(\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE]([+-]?\d+))?([pnuµμmkKM])?$/.exec(t);
  if (!m) {
    const other = Object.entries(UNIT_WORDS).find(([u, ws]) => u !== unit && ws.some((x) => t.endsWith(x)));
    return { error: other ? `La respuesta va en ${unit === "Ω" ? "Ω" : unit}.` : "No entiendo el número: escribilo como 4,7 o 4.7." };
  }
  const num = Number(`${m[1]}${m[2].replace(",", ".")}${m[3] ? `e${m[3]}` : ""}`);
  if (!isFinite(num)) return { error: "No entiendo el número." };
  // en grados y dB no hay prefijos: una "m" suelta no significa nada
  if (m[4] && (unit === "°" || unit === "dB" || unit === "dB/déc")) return { error: `La respuesta va en ${unit === "dB/déc" ? "dB/década" : unit}, sin prefijo.` };
  const k = m[4] ? PREFIX[m[4]] : mult;
  return { value: num * k };
}

// ------------------------------------------------------------------ generación

/** Circuitos que tienen modo ejercicio (todos los guía). */
export const EXERCISE_CIRCUITS = CIRCUITS.map((c) => c.id);

const pick = <T,>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng.next() * list.length) % list.length];
const e12 = (min: number, max: number) => eSeriesValues(min, max, E12);
/** Frecuencia redondeada a 2 cifras: 2347 → 2300 Hz. */
const niceFreq = (f: number) => {
  const p = 10 ** (Math.floor(Math.log10(f)) - 1);
  return Math.round(f / p) * p;
};
const CERAMICS = [10e-9, 22e-9, 47e-9, 100e-9, 220e-9, 470e-9];

/** Agujeros de las dos patas de un componente de dos terminales (en el orden de sus pines). */
function holesOf(def: CircuitDef, id: string): [string, string] {
  const p = def.parts.find((x) => x.id === id);
  if (!p) throw new Error(`Componente ${id} desconocido`);
  const h = legHoles(p);
  if (h.length !== 2) throw new Error(`${id} tiene ${h.length} patas: hay que decir entre cuáles medir`);
  return [h[0], h[1]];
}
const isResistor = (def: CircuitDef, id: string) => def.parts.some((p) => p.id === id && p.kind === "resistor");
const RAILS_V: Extract<DmmMeas, { m: "V" }> = { m: "V", red: "RT+:3", black: "RB-:3" };
const vMeas = (def: CircuitDef, id: string): DmmMeas => {
  const [red, black] = holesOf(def, id);
  return { m: "V", red, black };
};

function vTask(def: CircuitDef, id: string, label = id, prompt?: string): Task {
  const [a, b] = holesOf(def, id);
  return {
    prompt: prompt ?? `Medí la tensión sobre ${label}.`,
    unit: "V",
    spec: { kind: "dmm", meas: vMeas(def, id) },
    how: `Multímetro en V⎓ y las puntas en las patas de ${label} (agujeros ${a} y ${b}, o cualquiera de sus tiras).`,
  };
}
function iTask(def: CircuitDef, via: string, label: string, prompt?: string): Task {
  const j = def.jumpers.find((x) => x.id === via)!;
  return {
    prompt: prompt ?? `Medí la corriente por ${label}.`,
    unit: "A",
    spec: { kind: "dmm", meas: { m: "I", via } },
    how: `Quitá el puente ${via}, pasá la punta roja a la borna mA, llave en mA⎓ y apoyá las puntas en los dos agujeros que quedaron libres (${j.a} y ${j.b}): así el multímetro queda en serie.`,
  };
}
function pTask(def: CircuitDef, id: string, via: string, label = id): Task {
  return {
    prompt: `¿Cuánta potencia disipa ${label}?`,
    unit: "W",
    spec: { kind: "calc", op: "mul", a: vMeas(def, id), b: { m: "I", via }, element: isResistor(def, id) ? id : undefined, what: "P" },
    how: `Medí la tensión sobre ${label} y la corriente que lo atraviesa (quitando ${via}) y multiplicá: P = V·I. Con un resistor también vale V²/R o I²·R, con R medida.`,
  };
}
function rTask(def: CircuitDef, id: string): Task {
  const [a, b] = holesOf(def, id);
  return {
    prompt: `Medí la resistencia de ${id}.`,
    unit: "Ω",
    spec: { kind: "dmm", meas: { m: "R", element: id } },
    how: `Apagá la fuente, llave en Ω y las puntas en las patas de ${id} (${a} y ${b}). Si entre esas patas hay otros caminos, quitá un puente para aislarlo.`,
  };
}
const reqTask = (): Task => ({
  prompt: "¿Cuál es la resistencia equivalente que ve la fuente?",
  unit: "Ω",
  spec: { kind: "calc", op: "div", a: RAILS_V, b: { m: "I", via: "J1" }, what: "Req" },
  how: "Medí la tensión entre los rieles + y − y la corriente total (quitando J1, que es por donde entra toda la corriente), y dividí: R = V / I.",
});
const pinTask = (): Task => ({
  prompt: "¿Qué potencia entrega la fuente?",
  unit: "W",
  spec: { kind: "calc", op: "mul", a: RAILS_V, b: { m: "I", via: "J1" }, what: "Pin" },
  how: "Medí la tensión entre los rieles + y − y la corriente total (quitando J1) con el multímetro, y multiplicá: P = V·I. Tiene que dar la suma de las potencias de los resistores.",
});

/** ¿El circuito de continua es razonable? (fuente en CV, corrientes medibles, resistores frescos) */
function dcOk(b: Bench, o: { iMin: number; iMax: number; branchMin?: number; vMin?: number; ledMin?: number; ledMax?: number }): boolean {
  b.psu.output = true;
  const t = b.truth();
  b.psu.output = false;
  if (t.mode !== "CV" || t.itotal < o.iMin || t.itotal > o.iMax) return false;
  for (const p of t.parts) {
    const part = b.parts.get(p.id)!;
    if (p.p > 0.32 * part.spec.power) return false; // a ¼ W, hasta 80 mW: tibio, sin humo
    if (o.branchMin !== undefined && p.i < o.branchMin) return false;
    if (o.vMin !== undefined && p.v < o.vMin) return false;
  }
  for (const d of t.diodes) {
    if (o.ledMin !== undefined && d.i < o.ledMin) return false;
    if (o.ledMax !== undefined && d.i > o.ledMax) return false;
  }
  return true;
}

interface Template {
  setup(rng: Rng, def: CircuitDef): ExerciseSetup;
  valid(b: Bench, s: ExerciseSetup): boolean;
  tasks(def: CircuitDef, s: ExerciseSetup, rng: Rng): Task[];
}

const dc = (vset: number, iset: number, resistors: Record<string, number>, extra: Partial<ExerciseSetup> = {}): ExerciseSetup => ({
  resistors,
  caps: {},
  diodes: {},
  vset,
  iset,
  ...extra,
});
const LEDS: DiodeType[] = ["led-rojo", "led-verde", "led-azul", "led-blanco"];

const TEMPLATES: Record<string, Template> = {
  ohm: {
    setup: (rng) => dc(pick(rng, [3, 4.5, 5, 6, 7.5, 9, 10, 12]), 0.1, { R1: pick(rng, e12(220, 4700)) }),
    valid: (b) => dcOk(b, { iMin: 2e-3, iMax: 0.05 }),
    tasks: (def) => [vTask(def, "R1"), iTask(def, "J1", "R1"), pTask(def, "R1", "J1"), rTask(def, "R1")],
  },
  serie: {
    setup: (rng) => dc(pick(rng, [5, 6, 9, 10, 12, 15]), 0.1, { R1: pick(rng, e12(330, 4700)), R2: pick(rng, e12(330, 4700)), R3: pick(rng, e12(330, 4700)) }),
    valid: (b) => dcOk(b, { iMin: 1e-3, iMax: 0.03, vMin: 0.5 }),
    tasks: (def) => [vTask(def, "R2"), iTask(def, "J1", "el circuito", "Medí la corriente del circuito."), pTask(def, "R2", "J1"), rTask(def, "R3")],
  },
  paralelo: {
    setup: (rng) => dc(pick(rng, [3, 5, 6, 9]), 0.2, { R1: pick(rng, e12(1000, 10000)), R2: pick(rng, e12(1000, 10000)), R3: pick(rng, e12(1000, 10000)) }),
    valid: (b) => dcOk(b, { iMin: 1e-3, iMax: 0.04, branchMin: 0.3e-3 }),
    tasks: (def) => [iTask(def, "J3", "R2"), iTask(def, "J1", "", "Medí la corriente total que entrega la fuente."), reqTask(), rTask(def, "R2")],
  },
  mixto: {
    setup: (rng) => dc(pick(rng, [5, 6, 9, 12]), 0.1, { R1: pick(rng, e12(330, 4700)), R2: pick(rng, e12(1000, 10000)), R3: pick(rng, e12(1000, 10000)) }),
    valid: (b) => dcOk(b, { iMin: 1e-3, iMax: 0.03, branchMin: 0.3e-3, vMin: 0.5 }),
    tasks: (def) => [vTask(def, "R2", "R2", "Medí la tensión sobre el paralelo R2‖R3."), iTask(def, "J3", "R3"), pinTask()],
  },
  carga: {
    setup: (rng) => {
      const mohm = [1e6, 1.5e6, 2.2e6, 3.3e6, 4.7e6, 6.8e6, 10e6];
      return dc(pick(rng, [6, 9, 10, 12, 15]), 0.01, { R1: pick(rng, mohm), R2: pick(rng, mohm) });
    },
    valid: (b) => dcOk(b, { iMin: 0, iMax: 0.01 }),
    tasks: (def) => [vTask(def, "R2", "R2", "Medí la tensión sobre R2 (el punto medio del divisor respecto del riel −)."), vTask(def, "R1"), rTask(def, "R2")],
  },
  led: {
    setup: (rng) => dc(pick(rng, [5, 6, 9, 12]), 0.5, { R1: pick(rng, e12(150, 1500)) }, { diodes: { LED1: pick(rng, LEDS) } }),
    valid: (b) => dcOk(b, { iMin: 5e-3, iMax: 0.022, ledMin: 5e-3, ledMax: 0.022 }),
    tasks: (def) => [vTask(def, "LED1", "el LED", "Medí la tensión sobre el LED (Vf)."), iTask(def, "J1", "el LED", "Medí la corriente del LED."), pTask(def, "LED1", "J1", "el LED")],
  },
  diodo: {
    setup: (rng) => dc(pick(rng, [3, 5, 6, 9, 12]), 0.1, { R1: pick(rng, e12(470, 4700)) }),
    valid: (b) => dcOk(b, { iMin: 1e-3, iMax: 0.02 }),
    tasks: (def) => [vTask(def, "D1", "D1", "Medí la caída en el diodo D1."), iTask(def, "J1", "el diodo", "Medí la corriente del diodo."), vTask(def, "R1")],
  },
  curva: {
    setup: (rng) => {
      const led = pick(rng, LEDS);
      const r = pick(rng, [100, 150, 220]);
      const blue = DIODE_MODELS[led].vf > 2.5;
      const pts = blue ? [3.5, 4, 4.5, 5, 5.5, 6] : [2, 2.5, 3, 3.5, 4, 4.5, 5];
      const a = pick(rng, pts);
      let b = pick(rng, pts);
      if (b === a) b = pts[(pts.indexOf(a) + 2) % pts.length];
      return { resistors: { R1: r }, caps: {}, diodes: { LED1: led }, vset: 1, iset: 0.05, curve: [a, b] } as ExerciseSetup & { curve: number[] };
    },
    valid: (b, s) => {
      const [x, y] = (s as ExerciseSetup & { curve: number[] }).curve;
      for (const v of [x, y]) {
        b.psu.vset = v;
        if (!dcOk(b, { iMin: 1e-3, iMax: 0.025, ledMin: 1e-3, ledMax: 0.025 })) return false;
      }
      b.psu.vset = s.vset;
      return true;
    },
    tasks: (def, s) => {
      const [x, y] = (s as ExerciseSetup & { curve: number[] }).curve;
      const v = (n: number) => `${comma(n, n % 1 ? 1 : 0)} V`;
      return [
        { ...iTask(def, "J1", "el LED", `Con la fuente en ${v(x)}, medí la corriente del LED.`), vset: x },
        { ...vTask(def, "LED1", "el LED", `Con la fuente en ${v(y)}, medí la tensión del LED.`), vset: y },
        rTask(def, "R1"),
      ];
    },
  },
  rectificador: {
    setup: (rng) => ({
      resistors: { R1: pick(rng, [2200, 3300, 4700, 6800, 10000]) },
      caps: { C1: pick(rng, [22e-6, 47e-6, 100e-6]) },
      diodes: {},
      vset: 5,
      iset: 0.1,
      gen: { wave: "sine", freq: 50, vpp: pick(rng, [14, 16, 18, 20]), offset: 0 },
    }),
    valid: (_b, s) => {
      const rip = (s.gen!.vpp / 2 - 0.7) / s.resistors.R1 / (50 * s.caps.C1);
      return rip > 0.15 && rip < 2.5;
    },
    tasks: () => [
      {
        prompt: "Medí el ripple (pico a pico) de la tensión de salida.",
        unit: "V",
        spec: { kind: "ripple", probe: "12h" },
        how: "Encendé el generador. CH2 está en la salida: pasalo a acoplamiento AC y bajá la escala (VOLTS/DIV) hasta que el ripple ocupe varias divisiones; leé Vpp en las mediciones o con los cursores de tensión.",
      },
      {
        prompt: "Medí la tensión media de la salida con el multímetro.",
        unit: "V",
        spec: { kind: "avg", red: "12h", black: "RB-:16" },
        how: "Multímetro en V⎓ con la roja en la salida (tira 12f–j) y la negra en el riel −: con una señal que varía, muestra el promedio.",
      },
    ],
  },
  rc: {
    setup: (rng) => {
      for (;;) {
        // desde 220 Ω: con R1 chica, los 50 Ω del generador pesan en τ (y en C = τ/R)
        const R = pick(rng, e12(220, 47000));
        const C = pick(rng, CERAMICS);
        const tau = R * C;
        if (tau < 50e-6 || tau > 5e-3) continue;
        // la frecuencia más alta que deja cargar al capacitor: medio período de por lo menos 7τ
        const f = [2000, 1000, 500, 200, 100, 50, 20, 10, 5].find((x) => 0.5 / x >= 7 * tau * 1.15)!;
        const vpp = pick(rng, [3, 4, 5, 6]);
        const tdiv = nextUp(TDIVS, 1 / f / HDIVS);
        return {
          resistors: { R1: R },
          caps: { C1: C },
          diodes: {},
          vset: 5,
          iset: 0.1,
          gen: { wave: "square", freq: f, vpp, offset: vpp / 2 },
          scope: { tdiv, hpos: 4 * tdiv, vdiv: [1, 1], pos: [-vpp / 2, -vpp / 2], trigLevel: vpp / 2 },
        };
      }
    },
    valid: () => true,
    tasks: () => [
      {
        prompt: "Medí la constante de tiempo τ de la carga de C1.",
        unit: "s",
        spec: { kind: "tau", cap: "C1", probe: "14a" },
        how: "Encendé el generador. Con los cursores de tiempo, poné el A en el flanco de subida y mové el B hasta que CH2 llegue al 63,2 % del salto: ΔT es τ. Conviene una base de tiempo en la que la carga ocupe casi toda la pantalla.",
      },
      {
        prompt: "¿Cuánto vale C1? (sale de τ y de la resistencia por la que se carga)",
        unit: "F",
        spec: { kind: "capFromTau", cap: "C1", probe: "14a", r: "R1" },
        how: "C = τ / R, donde R es todo lo que hay en serie con el capacitor: R1 (medila con el óhmetro) más los 50 Ω de salida del generador.",
      },
    ],
  },
  pasabajos: {
    setup: (rng) => {
      for (;;) {
        const R = pick(rng, e12(330, 4700));
        const C = pick(rng, CERAMICS);
        const fc = 1 / (2 * Math.PI * R * C);
        if (fc < 300 || fc > 4000) continue;
        return {
          resistors: { R1: R },
          caps: { C1: C },
          diodes: {},
          vset: 5,
          iset: 0.1,
          gen: { wave: "sine", freq: 100, vpp: 4, offset: 0 },
          scope: { tdiv: 2e-3, hpos: 0, vdiv: [1, 1], pos: [0, 0], trigLevel: 0 },
          // tope en el máximo del generador (el sorteo se consume igual: los demás links no cambian)
          freqs: [niceFreq(fc * pick(rng, [1.5, 2, 2.5, 3])), Math.min(GEN_F_MAX, niceFreq(fc * pick(rng, [4, 5, 6, 8])))],
        } as ExerciseSetup & { freqs: number[] };
      }
    },
    valid: () => true,
    tasks: (_def, s) => {
      const [f1, f2] = (s as ExerciseSetup & { freqs: number[] }).freqs;
      // pendiente: desde 2·fc (nominal) hasta una década más arriba, o hasta donde llega el generador
      const fa = niceFreq(2 / (2 * Math.PI * s.resistors.R1 * s.caps.C1));
      const fb = Math.min(GEN_F_MAX, 10 * fa);
      const dec = Math.log10(fb / fa);
      return [
        {
          prompt: "Encontrá la frecuencia de corte fc del filtro.",
          unit: "Hz",
          spec: { kind: "fc", input: "8a", output: "14a" },
          how: "Encendé el generador y subí la frecuencia hasta que el Vpp de CH2 (salida) sea el 70,7 % del de CH1 (entrada); también es donde la fase llega a −45°. CH1 es la entrada del filtro: ya incluye la caída en los 50 Ω del generador.",
        },
        {
          prompt: `¿Cuántos grados atrasa la salida respecto de la entrada a ${formatSI(f1, "Hz", 3)}?`,
          unit: "°",
          spec: { kind: "phase", input: "8a", output: "14a", freq: f1 },
          how: "Poné el generador en esa frecuencia y leé la fase en las mediciones del osciloscopio (o con cursores: Δt entre los cruces por cero × f × 360°).",
        },
        {
          prompt: `¿Cuántos dB atenúa el filtro a ${formatSI(f2, "Hz", 3)}?`,
          unit: "dB",
          spec: { kind: "atten", input: "8a", output: "14a", freq: f2 },
          how: "A esa frecuencia, medí el Vpp de CH1 y de CH2 (bajá VOLTS/DIV de CH2 para leerlo bien): atenuación = 20·log₁₀(Vent / Vsal).",
        },
        {
          prompt: `Medí la atenuación a ${formatSI(fa, "Hz", 3)} y a ${formatSI(fb, "Hz", 3)}: ¿cuántos dB por década cae la salida entre esas dos frecuencias?`,
          unit: "dB/déc",
          spec: { kind: "slope", input: "8a", output: "14a", f1: fa, f2: fb },
          how: `A cada frecuencia medí el Vpp de CH1 y de CH2 y calculá la atenuación, 20·log₁₀(Vent / Vsal). La pendiente es la diferencia entre las dos atenuaciones dividida por las décadas que hay entre las frecuencias: log₁₀(${formatSI(fb, "Hz", 3)} / ${formatSI(fa, "Hz", 3)}) = ${comma(dec, 2)}. En el cuaderno, la tarjeta «Diagrama de Bode» calcula la pendiente entre dos puntos.`,
        },
      ];
    },
  },
};

/** Arma el ejercicio de un circuito guía para una semilla (siempre el mismo para la misma semilla). */
export function generateExercise(circuit: string, seed: number): Exercise {
  const tpl = TEMPLATES[circuit];
  const def = CIRCUITS.find((c) => c.id === circuit);
  if (!tpl || !def) throw new Error(`No hay ejercicio para ${circuit}`);
  const rng = new Rng(hashSeed(`ejercicio:${circuit}`, seed >>> 0));
  for (let k = 0; k < 300; k++) {
    const setup = tpl.setup(rng, def);
    const ex: Exercise = { circuit, seed, setup, tasks: [] };
    const b = new Bench();
    applyExercise(b, ex);
    if (!tpl.valid(b, setup)) continue;
    ex.tasks = tpl.tasks(def, setup, rng);
    return ex;
  }
  throw new Error(`No encontré valores válidos para ${circuit}`);
}

/**
 * Arma el ejercicio en el banco: el circuito con los valores elegidos (muestras reales sorteadas con
 * la semilla del ejercicio), la fuente y el generador apagados con sus ajustes, y el osciloscopio.
 */
export function applyExercise(b: Bench, ex: Exercise): void {
  const def = CIRCUITS.find((c) => c.id === ex.circuit)!;
  b.reseedParts(hashSeed(`partes:${ex.circuit}`, ex.seed >>> 0));
  b.loadCircuit(def);
  const s = ex.setup;
  for (const r of partsOf(def, "resistor")) b.setResistor(r.id, { ...r.spec, nominal: s.resistors[r.id] ?? r.spec.nominal });
  for (const [id, t] of Object.entries(s.diodes)) b.setDiode(id, t);
  for (const [id, f] of Object.entries(s.caps)) b.setCapacitor(id, f);
  b.psu.vset = s.vset;
  b.psu.iset = s.iset;
  if (s.gen) setGen(b, s.gen);
  if (s.scope) {
    const sc = b.scope;
    sc.setTdiv(s.scope.tdiv);
    sc.hpos = s.scope.hpos;
    sc.ch.forEach((c, i) => Object.assign(c, { vdiv: s.scope!.vdiv[i], pos: s.scope!.pos[i] }));
    sc.trig.level = s.scope.trigLevel;
    sc.clear();
  }
}

function setGen(b: Bench, g: GenSetup): void {
  b.gen.setWave(g.wave);
  b.gen.offset = 0;
  b.gen.setVpp(g.vpp);
  b.gen.setOffset(g.offset);
  b.gen.setFreq(g.freq);
}

/** Lo que el alumno ve del ejercicio (fuente, generador): sin valores de componentes. */
export function setupText(ex: Exercise): string {
  const s = ex.setup;
  const g = s.gen;
  if (g) {
    const wave = g.wave === "sine" ? "senoidal" : g.wave === "square" ? "cuadrada" : "triangular";
    const lo = g.offset - g.vpp / 2;
    const range = g.offset === 0 ? `${comma(g.vpp, 0)} Vpp` : `de ${comma(lo, lo % 1 ? 1 : 0)} a ${comma(g.offset + g.vpp / 2, (g.offset + g.vpp / 2) % 1 ? 1 : 0)} V`;
    return `Generador: ${wave} ${range}, ${formatSI(g.freq, "Hz", 3)}.`;
  }
  if (ex.circuit === "curva") return `Fuente con límite de ${formatSI(s.iset, "A")}: la tensión la pide cada consigna.`;
  return `Fuente: ${comma(s.vset, s.vset % 1 ? 1 : 0)} V, límite ${formatSI(s.iset, "A")}.`;
}

// ------------------------------------------------------------------ referencias: multímetro

const target = (h: string): ProbeTarget => (h === "psu+" || h === "psu-" || h === "psuGnd" ? { kind: "post", post: h as PsuPost } : { kind: "hole", hole: h });
const netOfTarget = (h: string): string => (h === "psu+" || h === "psu-" ? h : h === "psuGnd" ? "psu:gnd" : netOfHole(h));

/** Circuito como se armó, la fuente a `vset` (encendida o no), el multímetro apagado y sus puntas guardadas. */
function asBuilt(tw: Bench, vset: number, on: boolean): void {
  for (const j of tw.circuit.jumpers) tw.jumperPresent.set(j.id, j.present ?? true);
  tw.psu.vset = vset;
  tw.psu.output = on;
  tw.gen.setOutput(false);
  tw.dmm.setDial("OFF");
  tw.dmm.red = "VOhm";
  tw.probes.red = null;
  tw.probes.black = null;
}
function cool(tw: Bench): void {
  for (const p of tw.parts.values()) p.tempC = AMBIENT_C;
  for (const d of tw.diodes.values()) d.tempC = AMBIENT_C;
}
/** Régimen térmico: la temperatura de cada resistor y diodo con la potencia que disipa así conectado. */
function settle(tw: Bench): void {
  for (let k = 0; k < 30; k++) {
    const { sol } = tw.solveAt(tw.dmm.ohmRangeForStep());
    let change = 0;
    for (const p of tw.parts.values()) {
      const t = AMBIENT_C + sol.pR(p.id) * p.rth;
      change = Math.max(change, Math.abs(t - p.tempC));
      p.tempC = t;
    }
    for (const d of tw.diodes.values()) {
      const t = AMBIENT_C + Math.max(0, sol.pD(d.id)) * d.model.rth;
      change = Math.max(change, Math.abs(t - d.tempC));
      d.tempC = t;
    }
    if (change < 1e-3) break;
  }
}

function configure(tw: Bench, meas: Exclude<DmmMeas, { m: "R" }>, vset: number): void {
  asBuilt(tw, vset, true);
  if (meas.m === "V") {
    tw.dmm.setDial("VDC");
    tw.probes.red = target(meas.red);
    tw.probes.black = target(meas.black);
  } else {
    const j = tw.circuit.jumpers.find((x) => x.id === meas.via)!;
    tw.jumperPresent.set(j.id, false);
    tw.dmm.setDial("mA");
    tw.dmm.red = "mA";
    tw.probes.red = target(j.a);
    tw.probes.black = target(j.b);
  }
}
/** Valor verdadero en las bornas del multímetro (V o A). */
function readDmm(tw: Bench): number {
  const { sol } = tw.solveAt(-1);
  return Math.abs(tw.dmm.dial === "mA" ? sol.iR("dmm:shMa") : sol.vab(NODE.VOhm, NODE.COM));
}

interface Reading {
  cold: number;
  hot: number;
  /** Lecturas ideales posibles (de frío a caliente; en Ω, con y sin REL). */
  lo: number;
  hi: number;
}
/** Lectura ideal de una medición, recién conectada (fría) y en régimen térmico (caliente). */
function dmmRead(tw: Bench, meas: DmmMeas, vset: number): Reading {
  if (meas.m === "R") {
    // aislado: el resistor más las dos puntas (0,1 Ω, lo que anula REL); caliente si se mide recién apagada la fuente
    const part = tw.parts.get(meas.element)!;
    cool(tw);
    const cold = part.ohms + 2 * LEAD_PROBE;
    asBuilt(tw, vset, true);
    settle(tw);
    const hot = part.ohms + 2 * LEAD_PROBE;
    cool(tw);
    const all = [cold, hot, cold - 2 * LEAD_PROBE, hot - 2 * LEAD_PROBE];
    return { cold, hot, lo: Math.min(...all), hi: Math.max(...all) };
  }
  configure(tw, meas, vset);
  cool(tw);
  const cold = readDmm(tw);
  settle(tw);
  const hot = readDmm(tw);
  cool(tw);
  return { cold, hot, lo: Math.min(cold, hot), hi: Math.max(cold, hot) };
}

const DIAL_OF: Record<DmmMeas["m"], "VDC" | "mA" | "OHM"> = { V: "VDC", I: "mA", R: "OHM" };
const UNIT_OF: Record<DmmMeas["m"], Unit> = { V: "V", I: "A", R: "Ω" };

/** Exactitud del multímetro para un valor: la del rango más grueso en el que lo puede mostrar el autorango. */
function dmmTol(m: DmmMeas["m"], x: number): { tol: number; range: Range; text: string } {
  const rs = autoRanges(DIAL_OF[m], x);
  const r = rs[rs.length - 1];
  const tol = accuracyOf(r, x);
  const fs = (q: Range) => formatSI(q.fs, UNIT_OF[m] === "Ω" ? "Ω" : UNIT_OF[m], 3);
  const where = rs.length > 1 ? `${fs(rs[0])} o ${fs(r)} (según de dónde venga el autorango)` : fs(r);
  return { tol, range: r, text: `±(${comma(r.pct, 1)} % + ${r.dgt} díg.) en el rango de ${where}` };
}

/** Banda relativa ±rel alrededor de un valor (para los errores típicos). */
const around = (x: number, rel: number): Band => ({ lo: Math.abs(x) * (1 - rel), hi: Math.abs(x) * (1 + rel) });

function mk(x: number, rel: number, why: string): Mistake | null {
  if (!isFinite(x) || x === 0) return null;
  return { ...around(x, rel), why };
}

function elementLabel(id: string): string {
  return id.startsWith("LED") ? "el LED" : id;
}

/** Tensiones y corrientes de cada componente sin el multímetro (para los errores típicos). */
function plainSolution(tw: Bench, vset: number) {
  asBuilt(tw, vset, true);
  cool(tw);
  const { sol } = tw.solveAt(-1, { withDmm: false });
  const def = tw.circuit;
  const elems = [...partsOf(def, "resistor"), ...partsOf(def, "diode")].map((p) => p.id);
  return {
    sol,
    elems: elems.map((id) => {
      const [a, b] = holesOf(def, id);
      const isR = isResistor(def, id);
      return { id, holes: [a, b] as [string, string], v: Math.abs(sol.vab(netOfHole(a), netOfHole(b))), i: Math.abs(isR ? sol.iR(id) : sol.iD(id)) };
    }),
    supplyV: Math.abs(sol.vab("RT+", "RB-")),
    supplyI: Math.abs(sol.iV("psu:V")),
  };
}

function dmmReference(tw: Bench, meas: DmmMeas, vset: number): Reference {
  const r = dmmRead(tw, meas, vset);
  const { lo, hi } = r;
  const tLo = dmmTol(meas.m, lo);
  const tHi = dmmTol(meas.m, hi);
  const band = { lo: lo - tLo.tol, hi: hi + tHi.tol };
  const unit = UNIT_OF[meas.m];
  let tol = `${tHi.text} → ±${formatValue(tHi.tol, unit, 2)}`;
  if (hi - lo > 0.3 * tHi.tol) {
    tol += meas.m === "R" ? `. Recién apagada la fuente, el resistor todavía caliente marca ${formatValue(Math.abs(r.hot - r.cold), unit, 2)} distinto` : `. La lectura va de ${formatValue(r.cold, unit)} a ${formatValue(r.hot, unit)} mientras se calientan los componentes`;
  }
  if (meas.m === "R") tol += ". Incluye los 0,1 Ω de las puntas (o no, si usaste REL)";
  const rel = (band.hi - band.lo) / 2 / ((lo + hi) / 2);
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  const def = tw.circuit;
  if (meas.m === "V") {
    const p = plainSolution(tw, vset);
    const here = [netOfTarget(meas.red), netOfTarget(meas.black)].sort().join();
    const same = (h: [string, string]) => [netOfHole(h[0]), netOfHole(h[1])].sort().join() === here;
    for (const e of p.elems) if (!same(e.holes)) add(e.v, `Esa es la tensión sobre ${elementLabel(e.id)}. Las puntas van en las patas del componente que pide la consigna.`);
    if (!(meas.red === RAILS_V.red && meas.black === RAILS_V.black)) add(p.supplyV, "Esa es la tensión de la fuente: se reparte entre los componentes del circuito.");
    const unloaded = Math.abs(p.sol.vab(netOfTarget(meas.red), netOfTarget(meas.black)));
    if (Math.abs(unloaded - lo) > tLo.tol)
      add(unloaded, "Ese sería el valor sin el multímetro conectado. Con sus 10 MΩ de entrada, el voltímetro queda en paralelo y carga el circuito: la consigna pide lo que marca el instrumento.");
  } else if (meas.m === "I") {
    const p = plainSolution(tw, vset);
    for (const e of p.elems) add(e.i, `Esa es la corriente de ${elementLabel(e.id)}. El amperímetro tiene que quedar en serie con lo que pide la consigna (quitando ${meas.via}).`);
    add(p.supplyI, "Esa es la corriente total, la que entrega la fuente.");
  } else {
    // medido en el circuito: con los otros caminos en paralelo, o con la fuente encendida
    const holes = holesOf(def, meas.element);
    for (const on of [false, true]) {
      asBuilt(tw, vset, on);
      cool(tw);
      tw.dmm.setDial("OHM");
      tw.probes.red = target(holes[0]);
      tw.probes.black = target(holes[1]);
      const x = ohmmeter(tw);
      if (x !== null && x > 0)
        add(
          x,
          on
            ? "Mediste con la fuente encendida: el óhmetro inyecta su propia corriente y con el circuito alimentado la lectura no vale. Apagá la salida."
            : `Así marca ${meas.element} medido en el circuito: los otros componentes quedan en paralelo. Quitá un puente para aislarlo.`,
        );
    }
    asBuilt(tw, vset, false);
  }
  return { value: (lo + hi) / 2, lo, hi, bands: [band], tol, mistakes };
}

/** Lectura del óhmetro (autorango, ratiométrico) en el gemelo tal como está; null si da OL. */
function ohmmeter(tw: Bench): number | null {
  const ranges = RANGES.OHM;
  for (let i = 0; i < ranges.length; i++) {
    const { sol } = tw.solveAt(i);
    const vx = sol.vab(NODE.VOhm, NODE.COM);
    const den = tw.dmm.ohmVs - vx;
    const r = den <= 1e-12 ? Infinity : (tw.dmm.rref(i) * vx) / den;
    if (isFinite(r) && Math.abs(r) / ranges[i].res <= ranges[i].maxCounts) return r;
  }
  return null;
}

function calcReference(tw: Bench, spec: Extract<TaskSpec, { kind: "calc" }>, vset: number): Reference {
  const A = dmmRead(tw, spec.a, vset);
  const B = dmmRead(tw, spec.b, vset);
  const f = (a: number, b: number) => (spec.op === "mul" ? a * b : a / b);
  const ta = dmmTol(spec.a.m, A.cold);
  const tb = dmmTol(spec.b.m, B.cold);
  const rel = ta.tol / A.cold + tb.tol / B.cold;
  const vals = [f(A.cold, B.cold), f(A.hot, B.hot)];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const bands: Band[] = [{ lo: lo * (1 - rel), hi: hi * (1 + rel) }];
  const unit: Unit = spec.what === "Req" ? "Ω" : "W";
  const name = (m: DmmMeas["m"]) => (m === "V" ? "voltímetro" : m === "I" ? "amperímetro" : "óhmetro");
  const tol = `${comma((ta.tol / A.cold) * 100, 2)} % del ${name(spec.a.m)} + ${comma((tb.tol / B.cold) * 100, 2)} % del ${name(spec.b.m)} = ±${comma(rel * 100, 1)} % (en una cuenta, las exactitudes relativas se suman) → ±${formatValue(rel * hi, unit, 2)}`;
  // P = V²/R e I²·R, con R medida aparte: también valen
  if (spec.element && spec.what === "P") {
    const R = dmmRead(tw, { m: "R", element: spec.element }, vset);
    const tr = dmmTol("R", R.cold).tol / R.cold;
    const tv = ta.tol / A.cold;
    const ti = tb.tol / B.cold;
    const v2r = [(A.cold * A.cold) / R.cold, (A.hot * A.hot) / R.hot, (A.hot * A.hot) / R.cold];
    const i2r = [B.cold * B.cold * R.cold, B.hot * B.hot * R.hot, B.hot * B.hot * R.cold];
    bands.push({ lo: Math.min(...v2r) * (1 - 2 * tv - tr), hi: Math.max(...v2r) * (1 + 2 * tv + tr) });
    bands.push({ lo: Math.min(...i2r) * (1 - 2 * ti - tr), hi: Math.max(...i2r) * (1 + 2 * ti + tr) });
  }
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), bands)) mistakes.push(m);
  };
  const p = plainSolution(tw, vset);
  if (spec.what === "P") {
    const label = spec.element ? elementLabel(spec.element) : "el componente";
    add(p.supplyV * B.cold, `Usaste la tensión de la fuente: la potencia de ${label} sale de la tensión sobre ${label} (y la corriente que lo atraviesa).`);
    for (const e of p.elems) if (e.id !== spec.element) add(e.v * B.cold, `Usaste la tensión sobre ${elementLabel(e.id)}, no la de ${label}.`);
    for (const e of p.elems) if (e.id !== spec.element) add(e.v * e.i, `Esa es la potencia de ${elementLabel(e.id)}.`);
  } else if (spec.what === "Pin") {
    for (const e of p.elems) add(e.v * e.i, `Esa es la potencia de ${elementLabel(e.id)} sola: la fuente entrega la suma de todas.`);
  } else {
    const sum = [...tw.parts.values()].reduce((s, p) => s + p.r25, 0);
    add(sum, "Sumaste las resistencias como si estuvieran en serie.");
    for (const e of p.elems) if (e.i > 0) add(p.supplyV / e.i, `Usaste la corriente de una sola rama (la de ${elementLabel(e.id)}): la equivalente se calcula con la corriente total.`);
  }
  return { value: (lo + hi) / 2, lo, hi, bands, tol, mistakes };
}

// ------------------------------------------------------------------ referencias: osciloscopio

/** Escala vertical razonable: la más fina en la que la señal ocupa hasta 5 divisiones. */
const vdivFor = (vpp: number) => nextUp(VDIVS, vpp / 5);
const lsbFor = (vpp: number) => vdivFor(vpp) / ADC_PER_DIV;
const fmtDiv = (x: number, u: string) => `${formatSI(x, u, 3)}/div`;

/** Gemelo listo para medir señales: el generador encendido, la fuente apagada, CH2 en `probe`. */
function asSignal(tw: Bench, ex: Exercise, probe?: string): void {
  for (const j of tw.circuit.jumpers) tw.jumperPresent.set(j.id, j.present ?? true);
  tw.psu.output = false;
  tw.dmm.setDial("OFF");
  tw.probes.red = null;
  tw.probes.black = null;
  if (ex.setup.gen) setGen(tw, ex.setup.gen);
  tw.gen.setOutput(true);
  if (probe) tw.probes.ch2 = target(probe);
  cool(tw);
}

/** Búsqueda en escala logarítmica de la frecuencia donde fn cruza `target` (fn decreciente). */
function findFreq(fn: (f: number) => number, targetVal: number, lo = 1, hi = 1e6): number {
  let a = Math.log(lo);
  let b = Math.log(hi);
  for (let k = 0; k < 70; k++) {
    const m = (a + b) / 2;
    if (fn(Math.exp(m)) > targetVal) a = m;
    else b = m;
  }
  return Math.exp((a + b) / 2);
}

interface AcPoint {
  h: Phasor;
  vin: Phasor;
  vout: Phasor;
}
function acProbe(tw: Bench, input: string, output: string): (f: number) => AcPoint {
  const net = tw.build(-1, "OFF", { withDmm: false });
  const nin = netOfHole(input);
  const nout = netOfHole(output);
  return (f) => {
    const s = acSolve(net, GROUND, f, "gen:V");
    const vin = s.vab(nin, EARTH);
    const vout = s.vab(nout, EARTH);
    return { h: cdiv(vout, vin), vin, vout };
  };
}

/** Error de fase (grados) de un cruce por cero leído con ±1,5 niveles del conversor en cada canal. */
const phaseErr = (lsb1: number, a1: number, lsb2: number, a2: number) => (180 / Math.PI) * 1.5 * (lsb1 / a1 + lsb2 / a2);

function fcReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "fc" }>): Reference {
  asSignal(tw, ex, spec.output);
  const at = acProbe(tw, spec.input, spec.output);
  const fc = findFreq((f) => mag(at(f).h), Math.SQRT1_2);
  const amp = ex.setup.gen!.vpp / 2;
  const p = at(fc);
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const l1 = lsbFor(2 * a1);
  const l2 = lsbFor(2 * a2);
  // método de la relación: Vpp de cada canal con ±2 niveles
  const dr = Math.SQRT1_2 * ((2 * l1) / (2 * a1) + (2 * l2) / (2 * a2));
  const k = 1.01;
  const dH = Math.abs(mag(at(fc * k).h) - mag(at(fc / k).h)) / (fc * (k - 1 / k));
  const dfRatio = dr / dH;
  // método de la fase (−45°)
  const dPh = Math.abs(argDeg(at(fc * k).h) - argDeg(at(fc / k).h)) / (fc * (k - 1 / k));
  const dfPhase = phaseErr(l1, a1, l2, a2) / dPh;
  const tolF = Math.max(dfRatio, dfPhase);
  const band = { lo: fc - tolF, hi: fc + tolF };
  const rel = tolF / fc;
  const tol = `buscando dónde CH2/CH1 = 0,707 con CH1 a ${fmtDiv(vdivFor(2 * a1), "V")} y CH2 a ${fmtDiv(vdivFor(2 * a2), "V")}: la relación se lee con ±${comma(dr * 100, 1)} % → ±${formatFreq(tolF)}`;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  const fGen = findFreq((f) => mag(at(f).vout), Math.SQRT1_2);
  add(fGen, "Comparaste la salida con la amplitud que programa el generador: sus 50 Ω de salida bajan la tensión en la entrada del filtro. Compará CH2 con CH1, que mide la entrada real.");
  add(findFreq((f) => mag(at(f).h), 0.5), "Ahí la salida es la mitad de la entrada (−6 dB). La frecuencia de corte es donde cae al 70,7 % (−3 dB).");
  add(2 * Math.PI * fc, "Eso es ω = 2π·fc, en rad/s. La consigna pide la frecuencia en Hz.");
  add(fc / (2 * Math.PI), "Dividiste por 2π de más: fc ya está en Hz.");
  return { value: fc, lo: fc, hi: fc, bands: [band], tol, mistakes };
}

function phaseReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "phase" }>): Reference {
  asSignal(tw, ex, spec.output);
  const p = acProbe(tw, spec.input, spec.output)(spec.freq);
  const phi = -argDeg(p.h);
  const amp = ex.setup.gen!.vpp / 2;
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const tdiv = nextUp(TDIVS, 2.5 / (spec.freq * HDIVS));
  const dt = (HDIVS * tdiv) / POINTS;
  const dMeas = phaseErr(lsbFor(2 * a1), a1, lsbFor(2 * a2), a2);
  const dCur = 360 * spec.freq * 2 * dt;
  const tolP = dMeas + dCur;
  const band = { lo: phi - tolP, hi: phi + tolP };
  const tol = `con ${fmtDiv(tdiv, "s")} los cursores tienen ±2 puntos de ${formatSI(dt, "s", 2)} (${comma(dCur, 1)}°) y cada cruce por cero se lee con ±1,5 niveles del conversor (${comma(dMeas, 1)}°) → ±${comma(tolP, 1)}°`;
  const rel = tolP / phi;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(90 - phi, "Ese es el complemento (90° − φ). La fase es el corrimiento entre los cruces por cero de la entrada y la salida.");
  add((phi * Math.PI) / 180, "Eso está en radianes: la consigna pide grados.");
  const p2 = acProbe(tw, spec.input, spec.output)(ex.setup.gen!.freq);
  add(-argDeg(p2.h), `Esa es la fase a ${formatSI(ex.setup.gen!.freq, "Hz", 3)}: poné el generador en la frecuencia que pide la consigna.`);
  return { value: phi, lo: phi, hi: phi, bands: [band], tol, mistakes };
}

function attenReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "atten" }>): Reference {
  asSignal(tw, ex, spec.output);
  const p = acProbe(tw, spec.input, spec.output)(spec.freq);
  const g = mag(p.h);
  const att = -20 * Math.log10(g);
  const amp = ex.setup.gen!.vpp / 2;
  const a1 = amp * mag(p.vin);
  const a2 = amp * mag(p.vout);
  const l1 = lsbFor(2 * a1);
  const l2 = lsbFor(2 * a2);
  const tolDb = (20 / Math.LN10) * ((2 * l1) / (2 * a1) + (2 * l2) / (2 * a2));
  const band = { lo: att - tolDb, hi: att + tolDb };
  const tol = `Vpp de CH1 a ${fmtDiv(vdivFor(2 * a1), "V")} y de CH2 a ${fmtDiv(vdivFor(2 * a2), "V")}, cada uno con ±2 niveles del conversor → ±${comma(tolDb, 2)} dB`;
  const rel = tolDb / att;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(g, "Eso es la relación Vsal/Vent. En decibeles: 20·log₁₀(Vent/Vsal).");
  add(1 / g, "Eso es la relación Vent/Vsal. En decibeles: 20·log₁₀(Vent/Vsal).");
  add(att / 2, "Usaste 10·log₁₀: ese es el de las potencias. Para tensiones es 20·log₁₀.");
  return { value: att, lo: att, hi: att, bands: [band], tol, mistakes };
}

/**
 * Pendiente de la caída entre f1 y f2 (dB por década, positiva si la salida cae): sale de dos
 * atenuaciones, cada una con la tolerancia de la consigna de atenuación (±2 niveles del conversor en el
 * Vpp de cada canal), y las dos se reparten en las décadas que hay entre las frecuencias.
 */
function slopeReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "slope" }>): Reference {
  asSignal(tw, ex, spec.output);
  const at = acProbe(tw, spec.input, spec.output);
  const amp = ex.setup.gen!.vpp / 2;
  const read = (f: number) => {
    const p = at(f);
    const a1 = amp * mag(p.vin);
    const a2 = amp * mag(p.vout);
    const tol = (20 / Math.LN10) * ((2 * lsbFor(2 * a1)) / (2 * a1) + (2 * lsbFor(2 * a2)) / (2 * a2));
    return { att: -20 * Math.log10(mag(p.h)), tol };
  };
  const A = read(spec.f1);
  const B = read(spec.f2);
  const dec = Math.log10(spec.f2 / spec.f1);
  const slope = (B.att - A.att) / dec;
  const tolS = (A.tol + B.tol) / dec;
  const band = { lo: slope - tolS, hi: slope + tolS };
  const tol = `atenuación a ${formatFreq(spec.f1)} con ±${comma(A.tol, 2)} dB y a ${formatFreq(spec.f2)} con ±${comma(B.tol, 2)} dB (Vpp de cada canal con ±2 niveles del conversor), repartidos en ${comma(dec, 2)} década${Math.abs(dec - 1) < 1e-9 ? "" : "s"} → ±${comma(tolS, 2)} dB/década`;
  const rel = tolS / slope;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const m = mk(x, rel, why);
    if (m && !inBands(Math.abs(x), [band])) mistakes.push(m);
  };
  add(20, "Ese es el valor del libro: la asíntota de −20 dB/década, a la que la curva se acerca muy por encima de fc. Entre estas dos frecuencias todavía no llegó: medí las dos atenuaciones y hacé la cuenta.");
  add(slope * Math.log10(2), "Eso es por octava (cada vez que la frecuencia se duplica). La consigna pide por década (cada vez que se multiplica por 10).");
  add(slope / 2, "Usaste 10·log₁₀: ese es el de las potencias. Para tensiones es 20·log₁₀.");
  add(slope / Math.LN10, "Contaste las décadas con el logaritmo natural: las décadas entre dos frecuencias son log₁₀(f2 / f1).");
  if (Math.abs(dec - 1) > 0.05) add(B.att - A.att, `Esa es la diferencia entre las dos atenuaciones: falta dividirla por las décadas que hay entre las frecuencias, log₁₀(f2 / f1) = ${comma(dec, 2)}.`);
  return { value: slope, lo: slope, hi: slope, bands: [band], tol, mistakes };
}

interface TauModel {
  tau: number;
  /** Tensión en CH2 al empezar la subida y al terminarla (régimen periódico). */
  v0: number;
  vEnd: number;
  /** Instante en que la subida cruza un nivel. */
  cross(level: number): number;
  lo: number;
  hi: number;
  tolT: number;
  tol: string;
}
/**
 * Carga del capacitor con la cuadrada en régimen periódico (circuito lineal de un solo capacitor):
 * τ = C·R_Thévenin y la subida v(t) = Vh + (v0 − Vh)·e^(−t/τ), con Vh la tensión de Thévenin con el
 * generador arriba. Lo que se mide con cursores es el tiempo hasta el 63,2 % del salto: del que programa
 * el generador o del que se ve en CH2 (si el semiperíodo no alcanza para cargarlo del todo, difieren).
 */
function tauModel(tw: Bench, ex: Exercise, spec: { cap: string; probe: string }): TauModel {
  asSignal(tw, ex, spec.probe);
  const g = ex.setup.gen!;
  const tau = new Transient(tw.build(-1, "OFF", { withDmm: false }), GROUND, 1e-5).capTau(spec.cap);
  const vAt = (u: number) => solve(tw.build(-1, "OFF", { withDmm: false, genValue: u }), GROUND).vab(netOfHole(spec.probe), EARTH);
  const uHi = g.offset + g.vpp / 2;
  const uLo = g.offset - g.vpp / 2;
  const vh = vAt(uHi);
  const vl = vAt(uLo);
  const e = Math.exp(-0.5 / g.freq / tau);
  const v0 = vl + ((vh - vl) * e) / (1 + e);
  const vEnd = vh + (v0 - vh) * e;
  const cross = (L: number) => -tau * Math.log((vh - L) / (vh - v0));
  const ta = cross(uLo + 0.632 * (uHi - uLo));
  const tb = cross(v0 + 0.632 * (vEnd - v0));
  const tdiv = nextUp(TDIVS, tau);
  const dtc = (HDIVS * tdiv) / POINTS;
  const swing = vEnd - v0;
  const vdiv = vdivFor(swing);
  const lsb = vdiv / ADC_PER_DIV;
  const slope = (vh - (v0 + 0.632 * swing)) / tau;
  const tolT = 2 * dtc + (1.5 * lsb) / slope;
  const tol = `cursores con ${fmtDiv(tdiv, "s")} (±2 puntos de ${formatSI(dtc, "s", 2)}) y CH2 a ${fmtDiv(vdiv, "V")} (±1,5 niveles del conversor en la pendiente) → ±${formatSI(tolT, "s", 2)}`;
  return { tau, v0, vEnd, cross, lo: Math.min(tau, ta, tb), hi: Math.max(tau, ta, tb), tolT, tol };
}

function tauReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "tau" }>): Reference {
  const m = tauModel(tw, ex, spec);
  const band = { lo: m.lo - m.tolT, hi: m.hi + m.tolT };
  const rel = m.tolT / m.tau;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  const sw = m.vEnd - m.v0;
  add(m.cross(m.v0 + 0.5 * sw), "Mediste hasta el 50 % del salto. τ es el tiempo hasta el 63,2 %.");
  add(m.cross(m.v0 + 0.368 * sw), "Usaste el 36,8 %: ese nivel vale para la descarga (cuando baja hasta el 36,8 %). En la subida, τ es el tiempo hasta el 63,2 %.");
  add(m.cross(m.v0 + 0.9 * sw) - m.cross(m.v0 + 0.1 * sw), "Ese es el tiempo de subida del 10 % al 90 % (≈ 2,2 τ).");
  add(5 * m.tau, "Eso es 5τ, lo que tarda en cargarse casi del todo (99,3 %).");
  add(0.5 / ex.setup.gen!.freq, "Ese es el semiperíodo de la cuadrada, no la constante de tiempo.");
  return { value: m.tau, lo: m.lo, hi: m.hi, bands: [band], tol: m.tol, mistakes };
}

function capReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "capFromTau" }>): Reference {
  const m = tauModel(tw, ex, spec);
  const R = dmmRead(tw, { m: "R", element: spec.r }, ex.setup.vset);
  const rg = tw.gen.rout;
  const relT = m.tolT / m.tau;
  const tR = dmmTol("R", R.cold);
  const relR = tR.tol / R.cold;
  const rel = relT + relR;
  const lo = m.lo / (R.hot + rg);
  const hi = m.hi / (R.cold + rg);
  const band = { lo: lo * (1 - rel), hi: hi * (1 + rel) };
  const tol = `τ con ±${comma(relT * 100, 1)} % (${m.tol}) y R1 con ±${comma(relR * 100, 2)} % (${tR.text}) → ±${comma(rel * 100, 1)} %`;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(m.tau / R.cold, `Te faltó la resistencia de salida del generador: el capacitor se carga a través de R1 y de sus ${rg} Ω en serie.`);
  add(m.tau * R.cold, "Multiplicaste: C = τ / R.");
  return { value: m.tau / (R.cold + rg), lo, hi, bands: [band], tol, mistakes };
}

type OutputStats = { max: number; min: number; ripple: number; rippleAc: number; mean: number; rmsAc: number };
/** La última simulación (el ripple y la media salen de la misma; la clave son los componentes reales). */
let simCache: { key: string; val: OutputStats } | null = null;

/**
 * Simula el gemelo con el generador encendido y devuelve la tensión de CH2 en régimen (y filtrada como
 * en AC). El capacitor se carga en los picos a través de los 50 Ω del generador: en pocos ciclos llega
 * al régimen, aunque la descarga por la carga sea lenta.
 */
function simulateOutput(tw: Bench, ex: Exercise, probe: string): OutputStats {
  const key = [ex.circuit, ex.seed, probe, [...tw.parts.values()].map((p) => p.r25).join(), [...tw.caps.values()].map((c) => c.farads).join(), [...tw.diodes.values()].map((d) => d.type + d.vfOffset).join()].join("|");
  if (simCache?.key === key) return simCache.val;
  const val = runOutput(tw, ex, probe);
  simCache = { key, val };
  return val;
}

function runOutput(tw: Bench, ex: Exercise, probe: string): OutputStats {
  asSignal(tw, ex, probe);
  const f = ex.setup.gen!.freq;
  tw.scope.setTdiv(nextUp(TDIVS, 2.5 / (f * HDIVS)));
  tw.scope.running = false; // el gemelo no necesita redibujar la pantalla
  for (let t = 0; t < 0.6 - 1e-9; t += 0.02) tw.step(0.02);
  const t0 = tw.time;
  const ts: number[] = [];
  const vs: number[] = [];
  tw.sampler = (t, _a, v) => {
    ts.push(t);
    vs.push(v);
  };
  const periods = 16;
  for (let t = 0; t < periods / f - 1e-9; t += 0.02) tw.step(0.02);
  tw.sampler = null;
  // acoplamiento AC del osciloscopio: pasaaltos de 1.er orden de ≈ 7 Hz (τ = 22,7 ms)
  const hp = new Float64Array(vs.length);
  for (let i = 1; i < vs.length; i++) {
    const a = 0.0227 / (0.0227 + (ts[i] - ts[i - 1]));
    hp[i] = a * (hp[i - 1] + vs[i] - vs[i - 1]);
  }
  // estadística de los últimos 8 períodos (el pasaaltos ya se asentó)
  const from = t0 + (periods - 8) / f;
  let max = -Infinity;
  let min = Infinity;
  let hmax = -Infinity;
  let hmin = Infinity;
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  for (let i = 0; i < vs.length; i++) {
    if (ts[i] < from) continue;
    max = Math.max(max, vs[i]);
    min = Math.min(min, vs[i]);
    hmax = Math.max(hmax, hp[i]);
    hmin = Math.min(hmin, hp[i]);
    sum += vs[i];
    sum2 += vs[i] * vs[i];
    n++;
  }
  const mean = sum / n;
  return { max, min, ripple: max - min, rippleAc: hmax - hmin, mean, rmsAc: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

function rippleReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "ripple" }>): Reference {
  const s = simulateOutput(tw, ex, spec.probe);
  const lo = Math.min(s.ripple, s.rippleAc);
  const hi = Math.max(s.ripple, s.rippleAc);
  const vdiv = vdivFor(hi);
  const tolV = 3 * (vdiv / ADC_PER_DIV);
  const band = { lo: lo - tolV, hi: hi + tolV };
  let tol = `CH2 en AC a ${fmtDiv(vdiv, "V")}: ±3 niveles del conversor (los dos extremos y el ruido) → ±${formatSI(tolV, "V", 2)}`;
  if (hi - lo > tolV / 2) tol += `. En acoplamiento AC el capacitor de entrada (≈ 7 Hz) inclina la forma de onda: el ripple se ve de ${formatSI(s.rippleAc, "V", 3)} en vez de ${formatSI(s.ripple, "V", 3)}`;
  const rel = tolV / s.ripple;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(s.rmsAc, "Ese es el valor eficaz del ripple (lo que marca el multímetro en V~). La consigna pide el pico a pico.");
  add(s.max, "Ese es el pico de la salida. El ripple es la diferencia entre el pico y el valle.");
  add(s.mean, "Ese es el promedio de la salida. El ripple es cuánto sube y baja alrededor de él.");
  add(ex.setup.gen!.vpp, "Esa es la amplitud de la entrada (CH1). El ripple se mide en la salida.");
  return { value: s.ripple, lo, hi, bands: [band], tol, mistakes };
}

function avgReference(tw: Bench, ex: Exercise, spec: Extract<TaskSpec, { kind: "avg" }>): Reference {
  const s = simulateOutput(tw, ex, spec.red);
  const t = dmmTol("V", s.mean);
  const band = { lo: s.mean - t.tol, hi: s.mean + t.tol };
  const rel = t.tol / s.mean;
  const mistakes: Mistake[] = [];
  const add = (x: number, why: string) => {
    const k = mk(x, rel, why);
    if (k && !inBands(Math.abs(x), [band])) mistakes.push(k);
  };
  add(s.max, "Ese es el pico de la salida (lo que se ve en el osciloscopio). En V⎓ el multímetro muestra el promedio.");
  add(s.rmsAc, "Ese es el valor eficaz del ripple (V~). La tensión media se mide en V⎓.");
  add(s.ripple, "Ese es el ripple pico a pico. La consigna pide el promedio, en V⎓.");
  return { value: s.mean, lo: s.mean, hi: s.mean, bands: [band], tol: `${t.text} → ±${formatSI(t.tol, "V", 2)}`, mistakes };
}

// ------------------------------------------------------------------ referencia y corrección

/** Respuesta de referencia de una consigna, calculada sobre los componentes reales del banco del alumno. */
export function referenceFor(ex: Exercise, task: Task, live: Bench): Reference {
  const tw = live.twin();
  tw.psu.iset = ex.setup.iset;
  const vset = task.vset ?? ex.setup.vset;
  tw.psu.vset = vset;
  if (ex.setup.gen) setGen(tw, ex.setup.gen);
  const s = task.spec;
  let ref: Reference;
  switch (s.kind) {
    case "dmm":
      ref = dmmReference(tw, s.meas, vset);
      break;
    case "calc":
      ref = calcReference(tw, s, vset);
      break;
    case "tau":
      ref = tauReference(tw, ex, s);
      break;
    case "capFromTau":
      ref = capReference(tw, ex, s);
      break;
    case "fc":
      ref = fcReference(tw, ex, s);
      break;
    case "phase":
      ref = phaseReference(tw, ex, s);
      break;
    case "atten":
      ref = attenReference(tw, ex, s);
      break;
    case "slope":
      ref = slopeReference(tw, ex, s);
      break;
    case "ripple":
      ref = rippleReference(tw, ex, s);
      break;
    case "avg":
      ref = avgReference(tw, ex, s);
      break;
  }
  // la fuente en otra tensión que la pedida: ¿la respuesta corresponde a esa?
  if ((s.kind === "dmm" || s.kind === "calc") && Math.abs(live.psu.vset - vset) > 0.005) {
    const other = s.kind === "dmm" ? dmmReference(live.twin(), s.meas, live.psu.vset) : calcReference(live.twin(), s, live.psu.vset);
    const b = other.bands[0];
    if (!inBands((b.lo + b.hi) / 2, ref.bands)) ref.mistakes.unshift({ ...b, why: `Esa medición corresponde a la fuente en ${comma(live.psu.vset, 2)} V; la consigna pide ${comma(vset, 2)} V.` });
  }
  return ref;
}

/** Problemas del banco del alumno que pueden explicar una medición rara. */
export function benchNotes(live: Bench): string[] {
  const out: string[] = [];
  for (const p of live.parts.values()) {
    if (p.state === "quemado") out.push(`${p.id} está quemado (abierto): reemplazalo y volvé a medir.`);
    else if (p.state === "humo" || p.drift > 1.001) out.push(`${p.id} se recalentó y cambió su valor: reemplazalo y volvé a medir.`);
  }
  for (const d of live.diodes.values()) {
    if (d.state === "quemado") out.push(`${d.id} está quemado: reemplazalo y volvé a medir.`);
    else if (d.reversed) out.push(`${d.id} está dado vuelta.`);
  }
  for (const c of live.caps.values()) {
    if (c.state === "inflado") out.push(`${c.id} está inflado (abierto): reemplazalo.`);
    else if (c.reversed) out.push(`${c.id} está al revés.`);
  }
  if (live.dmm.fuseMa.blown) out.push("El fusible de mA está quemado: el multímetro marca 0 en esa borna. Cambialo.");
  return out;
}

/** ¿El signo de la respuesta importa? En V e I depende de cómo se apoyen las puntas; fase y dB se piden como atraso y atenuación. */
const signless = (t: Task) => t.spec.kind === "dmm" || t.spec.kind === "calc" || t.spec.kind === "phase" || t.spec.kind === "atten" || t.spec.kind === "slope" || t.spec.kind === "avg";

const inBands = (x: number, bands: Band[]) => bands.some((b) => x >= b.lo && x <= b.hi);

/** Corrige una respuesta (en unidades base) contra la referencia. */
export function judge(task: Task, ref: Reference, answer: number): Verdict {
  const x = signless(task) ? Math.abs(answer) : answer;
  if (inBands(x, ref.bands)) return { ok: true, kind: "ok", message: "¡Bien! Está dentro de la exactitud de la medición." };
  for (const k of [3, -3, 6, -6, 9, -9]) {
    if (inBands(x * 10 ** k, ref.bands)) {
      const factor = Math.abs(k) === 3 ? "mil" : Math.abs(k) === 6 ? "un millón de" : "mil millones de";
      return { ok: false, kind: "prefix", message: `El número está bien, pero el prefijo no: ${formatValue(answer, task.unit)} es ${factor} veces ${k > 0 ? "menos" : "más"} que lo que da la medición. Revisá la unidad.` };
    }
  }
  if (!signless(task) && inBands(-x, ref.bands)) return { ok: false, kind: "sign", message: "El valor está bien, pero el signo no." };
  const m = ref.mistakes.find((k) => x >= k.lo && x <= k.hi);
  if (m) return { ok: false, kind: "mistake", message: m.why };
  const main = ref.bands[0];
  const half = (main.hi - main.lo) / 2;
  const center = (main.hi + main.lo) / 2;
  if (Math.abs(x - center) <= 3 * half) {
    const scope = !(task.spec.kind === "dmm" || task.spec.kind === "calc" || task.spec.kind === "avg");
    const tip = scope
      ? "Afiná la medición: una escala vertical en la que la señal ocupe varias divisiones, una base de tiempo que muestre el fenómeno entero y los cursores justo en los puntos."
      : task.spec.kind === "calc"
        ? "Revisá las dos lecturas que usaste en la cuenta y que sean de la misma consigna."
        : "Esperá a que la lectura se estabilice y fijate que las puntas estén bien apoyadas.";
    return { ok: false, kind: "close", message: `Estás cerca, pero fuera de la exactitud ${scope ? "del osciloscopio" : "del multímetro"}. ${tip}` };
  }
  return { ok: false, kind: "far", message: `No coincide con la medición. ${task.how}` };
}

// ------------------------------------------------------------------ sesión: intentos y puntaje

export const MAX_ATTEMPTS = 3;
/** Puntos según el intento en el que se acierta. */
export const TASK_POINTS = [10, 7, 4];

export interface Attempt {
  text: string;
  value: number;
  verdict: Verdict;
}
export interface TaskState {
  attempts: Attempt[];
  done: boolean;
  points: number;
  /** Se mostró la solución (por intentos agotados o porque se pidió). */
  revealed: boolean;
}

export class ExerciseSession {
  readonly states: TaskState[];
  constructor(readonly ex: Exercise) {
    this.states = ex.tasks.map(() => ({ attempts: [], done: false, points: 0, revealed: false }));
  }

  /** Registra un intento ya corregido. */
  record(i: number, text: string, value: number, verdict: Verdict): void {
    const st = this.states[i];
    if (st.done) return;
    st.attempts.push({ text, value, verdict });
    if (verdict.ok) {
      st.done = true;
      st.points = TASK_POINTS[st.attempts.length - 1] ?? 0;
    } else if (st.attempts.length >= MAX_ATTEMPTS) {
      st.done = true;
      st.revealed = true;
    }
  }
  /** Ver la solución sin acertar: la consigna queda en 0. */
  giveUp(i: number): void {
    const st = this.states[i];
    if (st.done) return;
    st.done = true;
    st.revealed = true;
    st.points = 0;
  }
  get score(): number {
    return this.states.reduce((s, x) => s + x.points, 0);
  }
  get max(): number {
    return this.states.length * TASK_POINTS[0];
  }
  get finished(): boolean {
    return this.states.every((s) => s.done);
  }
}

export const exerciseKey = (ex: Pick<Exercise, "circuit" | "seed">) => `${ex.circuit}-${ex.seed}`;
export function parseExerciseKey(key: string): { circuit: string; seed: number } | null {
  const m = /^([a-z]+)-(\d{1,10})$/.exec(key.trim());
  if (!m || !EXERCISE_CIRCUITS.includes(m[1])) return null;
  return { circuit: m[1], seed: Number(m[2]) >>> 0 };
}

const ORD = ["1.er", "2.º", "3.er"];
/** Resumen para compartir (texto plano, sin valores de referencia). */
export function summaryText(session: ExerciseSession, circuitName: string, url: string): string {
  const { ex, states } = session;
  const lines = [`Mesa de electrónica 3D · Ejercicio «${circuitName}» (#${ex.seed})`];
  ex.tasks.forEach((t, i) => {
    const st = states[i];
    const mark = !st.done ? "·" : st.points > 0 ? "✓" : "✗";
    const how = !st.done ? "sin responder" : st.points > 0 ? `${ORD[st.attempts.length - 1]} intento` : st.attempts.length ? "no salió" : "vi la solución";
    lines.push(`${mark} ${t.prompt} — ${how} · ${st.points}/${TASK_POINTS[0]}`);
  });
  const pct = Math.round((session.score / session.max) * 100);
  lines.push(`Puntaje: ${session.score}/${session.max} (${pct} %)`);
  lines.push(`Probá el mismo ejercicio: ${url}`);
  return lines.join("\n");
}
