import { formatFreq, type Wave } from "../fgen";
import type { DiodeType } from "../diode";
import { formatSI } from "../resistor";

// ------------------------------------------------------------------ tipos

/** "×": un número sin unidad (β, una ganancia en veces). */
export type Unit = "V" | "A" | "Ω" | "W" | "s" | "Hz" | "°" | "dB" | "dB/déc" | "F" | "×";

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
  | { kind: "avg"; red: string; black: string }
  /** Ganancia de tensión con el osciloscopio: Vpp de `output` (CH2) sobre el de `input` (CH1), a `freq`. */
  | { kind: "gain"; input: string; output: string; freq: number }
  /**
   * Ic / Ib con el multímetro. Ib medida en serie (`ib`) o como la tensión sobre la resistencia de base
   * dividida por su valor medido (`vb`, `rb`): unas decenas de µA no se leen bien en el rango de mA.
   */
  | { kind: "beta"; ic: DmmMeas; ib?: DmmMeas; vb?: DmmMeas; rb?: string }
  /**
   * Una condición de ensayo: se ajusta la fuente hasta que el amperímetro (en lugar del puente `via`)
   * marque `target`, y después se mide `meas` con el voltímetro o se lee la tensión de la fuente ("psu").
   */
  | { kind: "atCurrent"; via: string; target: number; meas: Extract<DmmMeas, { m: "V" }> | "psu" };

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
  /** Posición del cursor de cada potenciómetro (0 a 1). */
  pots?: Record<string, number>;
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

export const comma = (x: number, d: number) => x.toFixed(d).replace(".", ",");

/** Valor con su unidad, en el formato de la app (coma decimal). */
export function formatValue(x: number, unit: Unit, digits = 4): string {
  if (unit === "°") return `${comma(x, 1)}°`;
  if (unit === "dB") return `${comma(x, 1)} dB`;
  if (unit === "dB/déc") return `${comma(x, 1)} dB/década`;
  if (unit === "Hz") return formatFreq(x);
  if (unit === "×") return comma(x, Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2);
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
  "×": [{ label: "", mult: 1 }],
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
  "×": ["veces", "×", "x"],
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
    if (other && unit === "×") return { error: "La respuesta es un número, sin unidad." };
    return { error: other ? `La respuesta va en ${unit === "Ω" ? "Ω" : unit}.` : "No entiendo el número: escribilo como 4,7 o 4.7." };
  }
  const num = Number(`${m[1]}${m[2].replace(",", ".")}${m[3] ? `e${m[3]}` : ""}`);
  if (!isFinite(num)) return { error: "No entiendo el número." };
  // en grados y dB no hay prefijos: una "m" suelta no significa nada
  if (m[4] && unit === "×") return { error: "La respuesta es un número, sin prefijo ni unidad." };
  if (m[4] && (unit === "°" || unit === "dB" || unit === "dB/déc")) return { error: `La respuesta va en ${unit === "dB/déc" ? "dB/década" : unit}, sin prefijo.` };
  const k = m[4] ? PREFIX[m[4]] : mult;
  return { value: num * k };
}

export const fmtDiv = (x: number, u: string) => `${formatSI(x, u, 3)}/div`;
