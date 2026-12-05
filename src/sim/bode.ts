import { acSolve, argDeg, cdiv, mag } from "./ac";
import { EARTH, GROUND, type Bench } from "./bench";
import { netOfHole } from "./circuits";

/**
 * Diagrama de Bode de la salida (CH2) respecto de la entrada (CH1).
 * - Un punto medido sale de tres lecturas del osciloscopio: la frecuencia, el Vpp de cada canal y la fase.
 * - La curva teórica sale del análisis AC (ac.ts) del mismo circuito con los valores nominales, sin las
 *   puntas y con la fuente de laboratorio como masa de señal: es lo que dice el libro para ese filtro.
 *   La relación CH2/CH1 no depende de los 50 Ω del generador, porque CH1 ya mide la entrada del filtro,
 *   después de esa caída.
 */
export interface BodePoint {
  f: number;
  /** Ganancia en dB: 20·log₁₀(Vsal / Vent). */
  db: number;
  /** Fase de la salida respecto de la entrada (grados; negativa si atrasa), o null si no se midió. */
  deg: number | null;
}

export function bodePoint(f: number, vpp1: number, vpp2: number, deg: number | null): BodePoint {
  return { f, db: 20 * Math.log10(vpp2 / vpp1), deg };
}

/** Pendiente entre dos puntos en dB por década; null si están en la misma frecuencia. */
export function bodeSlope(a: BodePoint, b: BodePoint): number | null {
  const dec = Math.log10(b.f / a.f);
  if (!isFinite(dec) || Math.abs(dec) < 1e-9) return null;
  return (b.db - a.db) / dec;
}

/** n frecuencias de lo a hi repartidas en escala logarítmica (extremos incluidos). */
export function logSpace(lo: number, hi: number, n: number): number[] {
  const a = Math.log10(lo);
  const b = Math.log10(hi);
  return Array.from({ length: n }, (_, k) => 10 ** (a + ((b - a) * k) / (n - 1)));
}

/**
 * Curva teórica CH2/CH1 en las frecuencias dadas: valores nominales, sin puntas ni multímetro, con el
 * generador encendido en un banco gemelo (el del alumno no se toca). Vacía si el circuito no tiene
 * generador o falta alguna de las dos puntas.
 */
export function bodeTheory(bench: Bench, freqs: readonly number[]): BodePoint[] {
  const p1 = bench.probes.ch1;
  const p2 = bench.probes.ch2;
  if (!bench.circuit.gen || p1?.kind !== "hole" || p2?.kind !== "hole") return [];
  const tw = bench.twin();
  tw.gen.setOutput(true);
  // la fuente en CV (en AC es un corto, como la masa de señal de un amplificador): con la fuente
  // apagada, psu+ y RT+ quedan unidos solo por un cable ideal de 1 µΩ y la matriz se vuelve singular
  const net = tw.build(-1, "CV", { withDmm: false, ideal: true });
  const nin = netOfHole(p1.hole);
  const nout = netOfHole(p2.hole);
  return freqs.map((f) => {
    const s = acSolve(net, GROUND, f, "gen:V");
    const h = cdiv(s.vab(nout, EARTH), s.vab(nin, EARTH));
    return { f, db: 20 * Math.log10(mag(h)), deg: argDeg(h) };
  });
}
