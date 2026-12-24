import { GMIN, Nonlinear, solveDense, type NodeId, type Netlist } from "./mna";

// Admitancias, híbrido-π y sistema real equivalente de 2N × 2N: docs/simulacion.md.

export interface Phasor {
  re: number;
  im: number;
}

export const mag = (p: Phasor): number => Math.hypot(p.re, p.im);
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
  /** Sin punto de trabajo se toman 0 V: los dispositivos quedan apagados. */
  junctions?: ReadonlyMap<string, number>;
  gmin?: number;
}

export function acSolve(net: Netlist, ground: NodeId, freq: number, source: string, opts: AcOptions = {}): AcSolution {
  const gmin = opts.gmin ?? GMIN;
  const nodeIndex = new Map<NodeId, number>();
  const gnd = net.node(ground);
  const idx = (name: NodeId): number => {
    const n = net.node(name);
    if (n === gnd) return -1;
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
  net.indexWired(nodeIndex);
  const N = n + nv;
  const M = 2 * N;
  const A = new Float64Array(M * M);
  const b = new Float64Array(M);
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
    // Las fuentes de corriente quedan abiertas.
  }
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
