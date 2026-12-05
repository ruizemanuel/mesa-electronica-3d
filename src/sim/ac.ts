import { GMIN, Nonlinear, solveDense, type NodeId, type Netlist } from "./mna";

/**
 * Análisis AC de pequeña señal sobre el mismo netlist: cada elemento se reemplaza por su admitancia
 * compleja a la frecuencia f y se resuelve el MNA con números complejos.
 * - R: G = 1/R.   C: Y = jωC.
 * - Fuente de tensión: la que se elige como entrada vale 1∠0 V; las demás valen 0 (un corto).
 * - Fuente de corriente: 0 (abierta).
 * - Diodo: su conductancia de pequeña señal en el punto de trabajo, gd = Is/(nVt)·e^(Vj/nVt), en serie
 *   con Rs. Sin punto de trabajo se toma Vj = 0 (apagado).
 * - Transistor: el modelo híbrido-π en el punto de trabajo, que sale del jacobiano de Gummel-Poon: la
 *   transconductancia gm = ∂Ic/∂Vbe, rπ = 1/(∂Ib/∂Vbe) y ro = 1/(∂Ic/∂Vce) (Early), con rb, rc y re.
 *   Sin las capacidades de juntura: a las frecuencias de la mesa (hasta 20 kHz) no pesan.
 * El sistema complejo (G + jB)·x = b se resuelve como el real equivalente de 2N × 2N:
 *   [G −B] [xr]   [br]
 *   [B  G] [xi] = [bi]
 * Sirve para la frecuencia de corte, la fase y la ganancia de un filtro (y para un diagrama de Bode).
 */
export interface Phasor {
  re: number;
  im: number;
}

export const mag = (p: Phasor): number => Math.hypot(p.re, p.im);
/** Fase en grados (−180, 180]. */
export const argDeg = (p: Phasor): number => (Math.atan2(p.im, p.re) * 180) / Math.PI;
export const cdiv = (a: Phasor, b: Phasor): Phasor => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};

export class AcSolution {
  constructor(
    private readonly nodeIndex: Map<NodeId, number>,
    private readonly x: Float64Array,
    private readonly n2: number,
  ) {}
  /** Fasor de la tensión del nodo respecto de masa (0 para masa o nodos desconocidos). */
  v(node: NodeId): Phasor {
    const k = this.nodeIndex.get(node);
    return k === undefined ? { re: 0, im: 0 } : { re: this.x[k], im: this.x[this.n2 + k] };
  }
  vab(a: NodeId, b: NodeId): Phasor {
    const pa = this.v(a);
    const pb = this.v(b);
    return { re: pa.re - pb.re, im: pa.im - pb.im };
  }
}

export interface AcOptions {
  /** Tensión de juntura de cada diodo en el punto de trabajo (de la solución de continua). */
  junctions?: ReadonlyMap<string, number>;
  gmin?: number;
}

/** Resuelve el circuito a la frecuencia `freq` (Hz) con la fuente de tensión `source` como entrada de 1 V. */
export function acSolve(net: Netlist, ground: NodeId, freq: number, source: string, opts: AcOptions = {}): AcSolution {
  const gmin = opts.gmin ?? GMIN;
  const nodeIndex = new Map<NodeId, number>();
  const idx = (n: NodeId): number => {
    if (n === ground) return -1;
    let k = nodeIndex.get(n);
    if (k === undefined) {
      k = nodeIndex.size;
      nodeIndex.set(n, k);
    }
    return k;
  };
  const nl = new Nonlinear();
  let nv = 0;
  for (const el of net.elements) {
    if (el.kind === "R" || el.kind === "C") {
      idx(el.a);
      idx(el.b);
    } else if (el.kind === "V") {
      idx(el.pos);
      idx(el.neg);
      nv++;
    } else if (el.kind === "I") {
      idx(el.from);
      idx(el.to);
    } else {
      nl.add(el, idx);
    }
  }
  if (!net.elements.some((e) => e.kind === "V" && e.id === source)) throw new Error(`Fuente ${source} inexistente`);
  const n = nodeIndex.size;
  const N = n + nv;
  const M = 2 * N;
  const A = new Float64Array(M * M);
  const b = new Float64Array(M);
  // G va en los bloques diagonales y B (la parte imaginaria) en los cruzados
  const addY = (r: number, c: number, g: number, bb: number) => {
    if (r < 0 || c < 0) return;
    A[r * M + c] += g;
    A[(N + r) * M + (N + c)] += g;
    A[r * M + (N + c)] -= bb;
    A[(N + r) * M + c] += bb;
  };
  const stampY = (a: number, c: number, g: number, bb: number) => {
    addY(a, a, g, bb);
    addY(c, c, g, bb);
    addY(a, c, -g, -bb);
    addY(c, a, -g, -bb);
  };
  for (let k = 0; k < n; k++) addY(k, k, gmin, 0);
  const w = 2 * Math.PI * freq;
  let row = n;
  for (const el of net.elements) {
    if (el.kind === "R") stampY(idx(el.a), idx(el.b), 1 / el.ohms, 0);
    else if (el.kind === "C") stampY(idx(el.a), idx(el.b), 0, w * el.farads);
    else if (el.kind === "V") {
      const p = idx(el.pos);
      const q = idx(el.neg);
      addY(p, row, 1, 0);
      addY(q, row, -1, 0);
      addY(row, p, 1, 0);
      addY(row, q, -1, 0);
      if (el.id === source) b[row] = 1;
      row++;
    }
    // las fuentes de corriente quedan abiertas
  }
  // diodos y transistores: cada rama es una transconductancia controlada por las junturas de su dispositivo
  for (const s of nl.series) stampY(s.a, s.b, 1 / s.ohms, 0);
  const NJ = nl.junctions.length;
  if (NJ > 0) {
    const v0 = new Float64Array(NJ);
    nl.junctions.forEach((j, i) => {
      v0[i] = opts.junctions?.get(j.key) ?? 0;
      stampY(j.p, j.q, gmin, 0);
    });
    const f = new Float64Array(nl.branches.length);
    const G = new Float64Array(nl.branches.length * NJ);
    nl.eval(v0, f, G);
    nl.branches.forEach((br, b) => {
      const d = nl.devices[br.dev];
      for (let e = d.j0; e < d.j0 + d.nj; e++) {
        const g = G[b * NJ + e];
        if (g === 0) continue;
        const { p, q } = nl.junctions[e];
        addY(br.from, p, g, 0);
        addY(br.from, q, -g, 0);
        addY(br.to, p, -g, 0);
        addY(br.to, q, g, 0);
      }
    });
  }
  const x = solveDense(A, b, M);
  if (!x) throw new Error("Matriz singular en el análisis AC");
  return new AcSolution(nodeIndex, x, N);
}
