import { formatFreq, type Wave } from "../fgen";
import type { DiodeType } from "../diode";
import { formatSI } from "../resistor";

/** "×" es un número sin unidad: β, o una ganancia en veces. */
export type Unit = "V" | "A" | "Ω" | "W" | "s" | "Hz" | "°" | "dB" | "dB/déc" | "F" | "×";

// Qué se mide en cada consigna y cómo: docs/simulacion.md.
export type DmmMeas =
  | { m: "V"; red: string; black: string }
  | { m: "I"; via: string }
  | { m: "R"; element: string };

export type TaskSpec =
  | { kind: "dmm"; meas: DmmMeas }
  /** Con `element` también valen V²/R e I²·R. */
  | { kind: "calc"; op: "mul" | "div"; a: DmmMeas; b: DmmMeas; element?: string; what: "P" | "Pin" | "Req" }
  | { kind: "tau"; cap: string; probe: string }
  | { kind: "capFromTau"; cap: string; probe: string; r: string }
  | { kind: "fc"; input: string; output: string }
  | { kind: "phase"; input: string; output: string; freq: number }
  | { kind: "atten"; input: string; output: string; freq: number }
  | { kind: "slope"; input: string; output: string; f1: number; f2: number }
  | { kind: "ripple"; probe: string }
  | { kind: "avg"; red: string; black: string }
  | { kind: "gain"; input: string; output: string; freq: number }
  /** Ib también se mide como la tensión sobre RB: unas decenas de µA no se leen bien en el rango de mA. */
  | { kind: "beta"; ic: DmmMeas; ib?: DmmMeas; vb?: DmmMeas; rb?: string }
  | { kind: "atCurrent"; via: string; target: number; meas: Extract<DmmMeas, { m: "V" }> | "psu" };

export interface Task {
  prompt: string;
  unit: Unit;
  spec: TaskSpec;
  /** Si falta, la del ejercicio. */
  vset?: number;
  how: string;
}

export interface GenSetup {
  wave: Wave;
  freq: number;
  vpp: number;
  offset: number;
}

export interface ExerciseSetup {
  resistors: Record<string, number>;
  caps: Record<string, number>;
  diodes: Record<string, DiodeType>;
  pots?: Record<string, number>;
  vset: number;
  iset: number;
  gen?: GenSetup;
  scope?: { tdiv: number; hpos: number; vdiv: [number, number]; pos: [number, number]; trigLevel: number };
}

export interface Exercise {
  circuit: string;
  seed: number;
  setup: ExerciseSetup;
  tasks: Task[];
}

export interface Band {
  lo: number;
  hi: number;
}
export interface Mistake extends Band {
  why: string;
}

export interface Reference {
  value: number;
  /** Sin el error del instrumento: de frío a caliente, o según el método. */
  lo: number;
  hi: number;
  /** La primera es la principal; las otras, de métodos que también valen. */
  bands: Band[];
  tol: string;
  mistakes: Mistake[];
}

export type VerdictKind = "ok" | "prefix" | "sign" | "mistake" | "close" | "far";
export interface Verdict {
  ok: boolean;
  kind: VerdictKind;
  message: string;
}

export const comma = (x: number, d: number) => x.toFixed(d).replace(".", ",");

export function formatValue(x: number, unit: Unit, digits = 4): string {
  if (unit === "°") return `${comma(x, 1)}°`;
  if (unit === "dB") return `${comma(x, 1)} dB`;
  if (unit === "dB/déc") return `${comma(x, 1)} dB/década`;
  if (unit === "Hz") return formatFreq(x);
  if (unit === "×") return comma(x, Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2);
  return formatSI(x, unit, digits);
}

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

/** Un prefijo escrito (k, m, µ…) manda sobre `mult`, el que se eligió en la lista. */
export function parseAnswer(text: string, unit: Unit, mult = 1): { value: number } | { error: string } {
  let t = text.trim().replace(/[−–]/g, "-").replace(/\s+/g, "");
  if (!t) return { error: "Escribí un número." };
  const words = [...UNIT_WORDS[unit]].sort((a, b) => b.length - a.length);
  const w = words.find((u) => t.endsWith(u));
  // Solo la unidad pedida: al sacarle la "s" a "ms" o "µs" queda el prefijo, que se lee después.
  if (w) t = t.slice(0, -w.length);
  const m = /^([+-]?)(\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE]([+-]?\d+))?([pnuµμmkKM])?$/.exec(t);
  if (!m) {
    const other = Object.entries(UNIT_WORDS).find(([u, ws]) => u !== unit && ws.some((x) => t.endsWith(x)));
    if (other && unit === "×") return { error: "La respuesta es un número, sin unidad." };
    return { error: other ? `La respuesta va en ${unit === "Ω" ? "Ω" : unit}.` : "No entiendo el número: escribilo como 4,7 o 4.7." };
  }
  const num = Number(`${m[1]}${m[2].replace(",", ".")}${m[3] ? `e${m[3]}` : ""}`);
  if (!isFinite(num)) return { error: "No entiendo el número." };
  // En grados y dB no hay prefijos: una "m" suelta no significa nada.
  if (m[4] && unit === "×") return { error: "La respuesta es un número, sin prefijo ni unidad." };
  if (m[4] && (unit === "°" || unit === "dB" || unit === "dB/déc")) return { error: `La respuesta va en ${unit === "dB/déc" ? "dB/década" : unit}, sin prefijo.` };
  const k = m[4] ? PREFIX[m[4]] : mult;
  return { value: num * k };
}

export const fmtDiv = (x: number, u: string) => `${formatSI(x, u, 3)}/div`;
