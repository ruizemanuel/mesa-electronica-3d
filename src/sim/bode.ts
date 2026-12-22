import { acSolve, argDeg, cdiv, mag } from "./ac";
import { EARTH, GROUND, type Bench } from "./bench";
import { netOfHole } from "./circuits";

export interface BodePoint {
  f: number;
  db: number;
  /** Negativa si la salida atrasa. */
  deg: number | null;
}

export function bodePoint(f: number, vpp1: number, vpp2: number, deg: number | null): BodePoint {
  return { f, db: 20 * Math.log10(vpp2 / vpp1), deg };
}

export function bodeSlope(a: BodePoint, b: BodePoint): number | null {
  const dec = Math.log10(b.f / a.f);
  if (!isFinite(dec) || Math.abs(dec) < 1e-9) return null;
  return (b.db - a.db) / dec;
}

export function logSpace(lo: number, hi: number, n: number): number[] {
  const a = Math.log10(lo);
  const b = Math.log10(hi);
  return Array.from({ length: n }, (_, k) => 10 ** (a + ((b - a) * k) / (n - 1)));
}

/**
 * La curva del libro: valores nominales, sin puntas y con la fuente como masa de señal. CH2 / CH1 no depende
 * de los 50 Ω del generador, porque CH1 mide después de ellos.
 */
export function bodeTheory(bench: Bench, freqs: readonly number[]): BodePoint[] {
  const p1 = bench.probes.ch1;
  const p2 = bench.probes.ch2;
  if (!bench.circuit.gen || p1?.kind !== "hole" || p2?.kind !== "hole") return [];
  const tw = bench.twin();
  tw.gen.setOutput(true);
  // En CV la fuente es un corto en AC. Apagada, psu+ y RT+ quedan unidos solo por un cable ideal de 1 µΩ y la
  // matriz se vuelve singular.
  const net = tw.build(-1, "CV", { withDmm: false, ideal: true });
  const nin = netOfHole(p1.hole);
  const nout = netOfHole(p2.hole);
  return freqs.map((f) => {
    const s = acSolve(net, GROUND, f, "gen:V");
    const h = cdiv(s.vab(nout, EARTH), s.vab(nin, EARTH));
    return { f, db: 20 * Math.log10(mag(h)), deg: argDeg(h) };
  });
}
