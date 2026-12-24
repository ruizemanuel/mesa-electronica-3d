// Convenciones de signo, gmin y modelos de los dispositivos: docs/simulacion.md.

export type NodeId = string;

export interface ResistorEl {
  kind: "R";
  id: string;
  a: NodeId;
  b: NodeId;
  ohms: number;
}
export interface VSourceEl {
  kind: "V";
  id: string;
  pos: NodeId;
  neg: NodeId;
  volts: number;
}
export interface ISourceEl {
  kind: "I";
  id: string;
  from: NodeId;
  to: NodeId;
  amps: number;
}
export interface DiodeParams {
  is: number;
  n: number;
  rs: number;
  vt?: number;
}
export interface DiodeEl extends DiodeParams {
  kind: "D";
  id: string;
  a: NodeId;
  k: NodeId;
}
export interface CapacitorEl {
  kind: "C";
  id: string;
  a: NodeId;
  b: NodeId;
  farads: number;
}
export interface BjtParams {
  pnp?: boolean;
  is: number;
  bf: number;
  br: number;
  nf?: number;
  nr?: number;
  ise?: number;
  ne?: number;
  isc?: number;
  nc?: number;
  vaf?: number;
  vaRev?: number;
  ikf?: number;
  ikr?: number;
  rb?: number;
  rc?: number;
  re?: number;
  vt?: number;
}
export interface BjtEl extends BjtParams {
  kind: "Q";
  id: string;
  c: NodeId;
  b: NodeId;
  e: NodeId;
}
export type Element = ResistorEl | VSourceEl | ISourceEl | DiodeEl | CapacitorEl | BjtEl;

export const VT_25 = (1.380649e-23 * 298.15) / 1.602176634e-19;

export class Netlist {
  readonly elements: Element[] = [];
  private readonly wired = new Map<NodeId, NodeId>();

  /**
   * Cable ideal: los dos nodos pasan a ser uno. Con 1 µΩ no alcanza: sumado a 1 MS, `gmin` se pierde en el
   * redondeo y un cable suelto deja singular la matriz.
   */
  wire(a: NodeId, b: NodeId): this {
    const from = this.node(a);
    const to = this.node(b);
    if (from === to) return this;
    for (const [n, r] of this.wired) if (r === from) this.wired.set(n, to);
    this.wired.set(from, to);
    return this;
  }
  node(n: NodeId): NodeId {
    return this.wired.get(n) ?? n;
  }
  indexWired(nodeIndex: Map<NodeId, number>): void {
    for (const [n, r] of this.wired) {
      const k = nodeIndex.get(r);
      if (k !== undefined) nodeIndex.set(n, k);
    }
  }

  r(id: string, a: NodeId, b: NodeId, ohms: number): this {
    if (!(ohms > 0)) throw new Error(`Resistencia ${id} inválida: ${ohms}`);
    this.elements.push({ kind: "R", id, a, b, ohms });
    return this;
  }
  v(id: string, pos: NodeId, neg: NodeId, volts: number): this {
    this.elements.push({ kind: "V", id, pos, neg, volts });
    return this;
  }
  i(id: string, from: NodeId, to: NodeId, amps: number): this {
    this.elements.push({ kind: "I", id, from, to, amps });
    return this;
  }
  d(id: string, a: NodeId, k: NodeId, p: DiodeParams): this {
    if (!(p.is > 0) || !(p.n > 0) || !(p.rs >= 0)) throw new Error(`Diodo ${id} inválido`);
    this.elements.push({ kind: "D", id, a, k, is: p.is, n: p.n, rs: p.rs, vt: p.vt });
    return this;
  }
  q(id: string, c: NodeId, b: NodeId, e: NodeId, p: BjtParams): this {
    if (!(p.is > 0) || !(p.bf > 0) || !(p.br > 0)) throw new Error(`Transistor ${id} inválido`);
    this.elements.push({ ...p, kind: "Q", id, c, b, e });
    return this;
  }
  c(id: string, a: NodeId, b: NodeId, farads: number): this {
    if (!(farads > 0)) throw new Error(`Capacitor ${id} inválido: ${farads}`);
    this.elements.push({ kind: "C", id, a, b, farads });
    return this;
  }
}

/** Su tensión va de `p` a `q`. */
export interface NlJunction {
  key: string;
  p: number;
  q: number;
  nvt: number;
  vcrit: number;
}
/** La corriente sale del nodo `from` y entra en `to`. */
export interface NlBranch {
  from: number;
  to: number;
  dev: number;
}
export interface NlDevice {
  el: DiodeEl | BjtEl;
  j0: number;
  nj: number;
  b0: number;
  nb: number;
  nodes: number[];
}

const vcritOf = (is: number, nvt: number) => nvt * Math.log(nvt / (Math.SQRT2 * is));
const inv = (x: number | undefined) => (x === undefined || !isFinite(x) ? 0 : 1 / x);

/** En un PNP las junturas y las ramas van al revés y las ecuaciones son las mismas (docs/simulacion.md). */
export class Nonlinear {
  readonly junctions: NlJunction[] = [];
  readonly branches: NlBranch[] = [];
  readonly devices: NlDevice[] = [];
  readonly series: { id: string; a: number; b: number; ohms: number }[] = [];
  private readonly byId = new Map<string, number>();

  get size(): number {
    return this.devices.length;
  }
  device(id: string): NlDevice | undefined {
    const k = this.byId.get(id);
    return k === undefined ? undefined : this.devices[k];
  }

  add(el: DiodeEl | BjtEl, idx: (n: NodeId) => number): void {
    const dev = this.devices.length;
    const j0 = this.junctions.length;
    const b0 = this.branches.length;
    const inner = (ext: number, ohms: number | undefined, tag: string): number => {
      if (!(ohms && ohms > 0)) return ext;
      const k = idx(`${el.id}#${tag}`);
      this.series.push({ id: `${el.id}#${tag === "j" ? "rs" : `r${tag}`}`, a: ext, b: k, ohms });
      return k;
    };
    if (el.kind === "D") {
      const a = idx(el.a);
      const k = idx(el.k);
      const p = inner(a, el.rs, "j");
      const nvt = el.n * (el.vt ?? VT_25);
      this.junctions.push({ key: el.id, p, q: k, nvt, vcrit: vcritOf(el.is, nvt) });
      this.branches.push({ from: p, to: k, dev });
      this.devices.push({ el, j0, nj: 1, b0, nb: 1, nodes: [a, k] });
    } else {
      const c = idx(el.c);
      const b = idx(el.b);
      const e = idx(el.e);
      const ci = inner(c, el.rc, "c");
      const bi = inner(b, el.rb, "b");
      const ei = inner(e, el.re, "e");
      const vt = el.vt ?? VT_25;
      const nvtF = (el.nf ?? 1) * vt;
      const nvtR = (el.nr ?? 1) * vt;
      const [be, bc] = el.pnp ? [[ei, bi], [ci, bi]] : [[bi, ei], [bi, ci]];
      this.junctions.push({ key: `${el.id}:be`, p: be[0], q: be[1], nvt: nvtF, vcrit: vcritOf(el.is, nvtF) });
      this.junctions.push({ key: `${el.id}:bc`, p: bc[0], q: bc[1], nvt: nvtR, vcrit: vcritOf(el.is, nvtR) });
      this.branches.push(el.pnp ? { from: ei, to: ci, dev } : { from: ci, to: ei, dev });
      this.branches.push({ from: be[0], to: be[1], dev });
      this.branches.push({ from: bc[0], to: bc[1], dev });
      this.devices.push({ el, j0, nj: 2, b0, nb: 3, nodes: [c, b, e] });
    }
    this.byId.set(el.id, dev);
  }

  /** Solo escribe los bloques de cada dispositivo: el resto de `G` tiene que estar en cero. */
  eval(v: ArrayLike<number>, f: Float64Array, G: Float64Array): void {
    const nj = this.junctions.length;
    for (const d of this.devices) {
      const el = d.el;
      if (el.kind === "D") {
        const x = junction(v[d.j0], el.is, this.junctions[d.j0].nvt);
        f[d.b0] = x.i;
        G[d.b0 * nj + d.j0] = x.g;
        continue;
      }
      const jbe = d.j0;
      const jbc = d.j0 + 1;
      const vbe = v[jbe];
      const vbc = v[jbc];
      const vt = el.vt ?? VT_25;
      const F = junction(vbe, el.is, this.junctions[jbe].nvt);
      const R = junction(vbc, el.is, this.junctions[jbc].nvt);
      let cben = 0;
      let gben = 0;
      let cbcn = 0;
      let gbcn = 0;
      if (el.ise) {
        const L = junction(vbe, el.ise, (el.ne ?? 1.5) * vt);
        cben = L.i;
        gben = L.g;
      }
      if (el.isc) {
        const L = junction(vbc, el.isc, (el.nc ?? 2) * vt);
        cbcn = L.i;
        gbcn = L.g;
      }
      // Carga de base como en SPICE: Early (q1) y alta inyección.
      const ivaf = inv(el.vaf);
      const ivar = inv(el.vaRev);
      const oik = inv(el.ikf);
      const oikr = inv(el.ikr);
      const q1 = 1 / Math.max(1e-2, 1 - vbc * ivaf - vbe * ivar);
      let qb = q1;
      let dqbdve = q1 * qb * ivar;
      let dqbdvc = q1 * qb * ivaf;
      if (oik || oikr) {
        const arg = Math.max(0, 1 + 4 * (oik * F.i + oikr * R.i));
        const sq = arg > 0 ? Math.sqrt(arg) : 1;
        qb = (q1 * (1 + sq)) / 2;
        dqbdve = q1 * (qb * ivar + (oik * F.g) / sq);
        dqbdvc = q1 * (qb * ivaf + (oikr * R.g) / sq);
      }
      const ict = (F.i - R.i) / qb;
      const b0 = d.b0;
      f[b0] = ict;
      G[b0 * nj + jbe] = (F.g - ict * dqbdve) / qb;
      G[b0 * nj + jbc] = (-R.g - ict * dqbdvc) / qb;
      f[b0 + 1] = F.i / el.bf + cben;
      G[(b0 + 1) * nj + jbe] = F.g / el.bf + gben;
      f[b0 + 2] = R.i / el.br + cbcn;
      G[(b0 + 2) * nj + jbc] = R.g / el.br + gbcn;
    }
  }

  /**
   * Positiva cuando entra al transistor, igual que la de base (en un PNP en activa son negativas).
   * Dos funciones escalares y no un objeto: se leen en cada paso del transitorio.
   */
  collectorCurrent(d: NlDevice, f: ArrayLike<number>): number {
    return ((d.el as BjtEl).pnp ? -1 : 1) * (f[d.b0] - f[d.b0 + 2]);
  }
  baseCurrent(d: NlDevice, f: ArrayLike<number>): number {
    return ((d.el as BjtEl).pnp ? -1 : 1) * (f[d.b0 + 1] + f[d.b0 + 2]);
  }
  /** En bornes: incluye las resistencias serie. */
  power(d: NlDevice, f: ArrayLike<number>, vn: (k: number) => number): number {
    if (d.el.kind === "D") return f[d.b0] * (vn(d.nodes[0]) - vn(d.nodes[1]));
    const ve = vn(d.nodes[2]);
    return this.collectorCurrent(d, f) * (vn(d.nodes[0]) - ve) + this.baseCurrent(d, f) * (vn(d.nodes[1]) - ve);
  }
}

export class Solution {
  constructor(
    private readonly nodeIndex: Map<NodeId, number>,
    private readonly x: Float64Array,
    private readonly vIndex: Map<string, number>,
    private readonly resistors: Map<string, ResistorEl>,
    private readonly nl: Nonlinear = new Nonlinear(),
    private readonly ib: Float64Array = new Float64Array(0),
    private readonly vj: Float64Array = new Float64Array(0),
    readonly iterations = 1,
    readonly converged = true,
  ) {}

  v(node: NodeId): number {
    const k = this.nodeIndex.get(node);
    return k === undefined ? 0 : this.x[k];
  }
  vab(a: NodeId, b: NodeId): number {
    return this.v(a) - this.v(b);
  }
  /** De pos a neg por dentro de la fuente: negativa si entrega potencia. */
  iV(id: string): number {
    const k = this.vIndex.get(id);
    if (k === undefined) throw new Error(`Fuente ${id} inexistente`);
    return this.x[k];
  }
  iR(id: string): number {
    const r = this.resistors.get(id);
    if (!r) return 0;
    return (this.v(r.a) - this.v(r.b)) / r.ohms;
  }
  hasResistor(id: string): boolean {
    return this.resistors.has(id);
  }
  pR(id: string): number {
    const r = this.resistors.get(id);
    if (!r) return 0;
    const dv = this.v(r.a) - this.v(r.b);
    return (dv * dv) / r.ohms;
  }
  private dev(id: string, kind: "D" | "Q"): NlDevice | null {
    const d = this.nl.device(id);
    return d && d.el.kind === kind ? d : null;
  }
  private readonly vk = (k: number): number => (k >= 0 ? this.x[k] : 0);
  hasDiode(id: string): boolean {
    return this.dev(id, "D") !== null;
  }
  /** De ánodo a cátodo. */
  iD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.ib[d.b0] : 0;
  }
  /** Sin la caída en la resistencia serie. */
  vD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.vj[d.j0] : 0;
  }
  pD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.nl.power(d, this.ib, this.vk) : 0;
  }
  hasBjt(id: string): boolean {
    return this.dev(id, "Q") !== null;
  }
  /** Positiva cuando entra al transistor, igual que `ibQ`. */
  icQ(id: string): number {
    const d = this.dev(id, "Q");
    return d ? this.nl.collectorCurrent(d, this.ib) : 0;
  }
  ibQ(id: string): number {
    const d = this.dev(id, "Q");
    return d ? this.nl.baseCurrent(d, this.ib) : 0;
  }
  pQ(id: string): number {
    const d = this.dev(id, "Q");
    return d ? this.nl.power(d, this.ib, this.vk) : 0;
  }
  junctionVoltages(): Map<string, number> {
    return new Map(this.nl.junctions.map((j, i) => [j.key, this.vj[i]]));
  }
}

export const GMIN = 1e-12;

export interface SolveOptions {
  guess?: ReadonlyMap<string, number>;
  maxIter?: number;
}

/** Más allá de 80·nVt sigue por la recta tangente, para que la exponencial no desborde. */
export function junction(v: number, is: number, nvt: number): { i: number; g: number } {
  const u = v / nvt;
  if (u > 80) {
    const e = Math.exp(80);
    return { i: is * (e * (1 + u - 80) - 1), g: (is * e) / nvt };
  }
  const e = Math.exp(u);
  return { i: is * (e - 1), g: (is * e) / nvt };
}

/** pnjlim de SPICE 3: con la exponencial, Newton sin limitar el paso diverge. */
export function pnjlim(vnew: number, vold: number, nvt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / nvt;
      return arg > 0 ? vold + nvt * Math.log(arg) : vcrit;
    }
    return nvt * Math.log(vnew / nvt);
  }
  return vnew;
}

export function solve(net: Netlist, ground: NodeId, gmin = GMIN, opts: SolveOptions = {}): Solution {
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
  const resistors = new Map<string, ResistorEl>();
  const vsrc: VSourceEl[] = [];
  const nl = new Nonlinear();
  for (const el of net.elements) {
    if (el.kind === "R") {
      idx(el.a);
      idx(el.b);
      resistors.set(el.id, el);
    } else if (el.kind === "V") {
      idx(el.pos);
      idx(el.neg);
      vsrc.push(el);
    } else if (el.kind === "D" || el.kind === "Q") {
      nl.add(el, idx);
    } else if (el.kind === "C") {
      idx(el.a); // Abierto en continua: solo cuenta como nodo.
      idx(el.b);
    } else {
      idx(el.from);
      idx(el.to);
    }
  }
  const n = nodeIndex.size;
  net.indexWired(nodeIndex);
  const m = vsrc.length;
  const N = n + m;
  const A = new Float64Array(N * N);
  const z = new Float64Array(N);
  const add = (r: number, c: number, val: number) => {
    if (r >= 0 && c >= 0) A[r * N + c] += val;
  };
  const stampG = (a: number, b: number, g: number) => {
    add(a, a, g);
    add(b, b, g);
    add(a, b, -g);
    add(b, a, -g);
  };

  for (let k = 0; k < n; k++) add(k, k, gmin);

  for (const el of net.elements) {
    if (el.kind === "R") {
      stampG(idx(el.a), idx(el.b), 1 / el.ohms);
    } else if (el.kind === "I") {
      const f = idx(el.from);
      const t = idx(el.to);
      if (f >= 0) z[f] -= el.amps;
      if (t >= 0) z[t] += el.amps;
    }
  }
  for (const s of nl.series) stampG(s.a, s.b, 1 / s.ohms);
  for (const j of nl.junctions) stampG(j.p, j.q, gmin); // gmin en paralelo con cada juntura, como SPICE.
  const vIndex = new Map<string, number>();
  vsrc.forEach((el, j) => {
    const row = n + j;
    vIndex.set(el.id, row);
    const p = idx(el.pos);
    const q = idx(el.neg);
    add(p, row, 1);
    add(q, row, -1);
    add(row, p, 1);
    add(row, q, -1);
    z[row] = el.volts;
  });

  const singular = () => new Error("Matriz singular: revisá fuentes de tensión en lazo o en paralelo");
  if (nl.size === 0) {
    const x = solveDense(A, z, N);
    if (!x) throw singular();
    return new Solution(nodeIndex, x, vIndex, resistors);
  }

  const NJ = nl.junctions.length;
  const NB = nl.branches.length;
  const vj = new Float64Array(NJ);
  const next = new Float64Array(NJ);
  nl.junctions.forEach((j, i) => (vj[i] = opts.guess?.get(j.key) ?? 0));
  const f = new Float64Array(NB);
  const G = new Float64Array(NB * NJ);
  const ieq = new Float64Array(NB);
  const maxIter = opts.maxIter ?? 300;
  const Ai = new Float64Array(N * N);
  const zi = new Float64Array(N);
  const nodeV = (k: number, sol: Float64Array) => (k >= 0 ? sol[k] : 0);
  const addI = (r: number, c: number, val: number) => {
    if (r >= 0 && c >= 0) Ai[r * N + c] += val;
  };
  let x: Float64Array | null = null;
  let iter = 0;
  let converged = false;
  while (iter < maxIter) {
    iter++;
    Ai.set(A);
    zi.set(z);
    nl.eval(vj, f, G);
    for (let b = 0; b < NB; b++) {
      const br = nl.branches[b];
      const d = nl.devices[br.dev];
      let s = f[b];
      for (let j = d.j0; j < d.j0 + d.nj; j++) {
        const g = G[b * NJ + j];
        if (g === 0) continue;
        s -= g * vj[j];
        const { p, q } = nl.junctions[j];
        addI(br.from, p, g);
        addI(br.from, q, -g);
        addI(br.to, p, -g);
        addI(br.to, q, g);
      }
      ieq[b] = s;
      if (br.from >= 0) zi[br.from] -= s;
      if (br.to >= 0) zi[br.to] += s;
    }
    x = solveDense(Ai, zi, N);
    if (!x) throw singular();
    let done = true;
    for (let i = 0; i < NJ; i++) {
      const j = nl.junctions[i];
      const vnew = nodeV(j.p, x) - nodeV(j.q, x);
      next[i] = pnjlim(vnew, vj[i], j.nvt, j.vcrit);
      if (next[i] !== vnew || Math.abs(vnew - vj[i]) > 1e-6 * Math.max(Math.abs(vnew), Math.abs(vj[i])) + 1e-9) done = false;
    }
    if (done) {
      converged = true;
      break;
    }
    vj.set(next);
  }
  // Con el modelo linealizado de la última resolución, así cumple KCL.
  const vf = new Float64Array(NJ);
  nl.junctions.forEach((j, i) => (vf[i] = nodeV(j.p, x!) - nodeV(j.q, x!)));
  const ib = new Float64Array(NB);
  for (let b = 0; b < NB; b++) {
    const d = nl.devices[nl.branches[b].dev];
    let s = ieq[b];
    for (let j = d.j0; j < d.j0 + d.nj; j++) s += G[b * NJ + j] * vf[j];
    ib[b] = s;
  }
  return new Solution(nodeIndex, x!, vIndex, resistors, nl, ib, vf, iter, converged);
}

export function solveDense(Ain: Float64Array, bin: Float64Array, N: number): Float64Array | null {
  const A = Ain.slice();
  const b = bin.slice();
  for (let k = 0; k < N; k++) {
    let p = k;
    let max = Math.abs(A[k * N + k]);
    for (let i = k + 1; i < N; i++) {
      const v = Math.abs(A[i * N + k]);
      if (v > max) {
        max = v;
        p = i;
      }
    }
    if (max < 1e-300) return null;
    if (p !== k) {
      for (let j = 0; j < N; j++) {
        const t = A[k * N + j];
        A[k * N + j] = A[p * N + j];
        A[p * N + j] = t;
      }
      const t = b[k];
      b[k] = b[p];
      b[p] = t;
    }
    const piv = A[k * N + k];
    for (let i = k + 1; i < N; i++) {
      const f = A[i * N + k] / piv;
      if (f === 0) continue;
      A[i * N + k] = 0;
      for (let j = k + 1; j < N; j++) A[i * N + j] -= f * A[k * N + j];
      b[i] -= f * b[k];
    }
  }
  const x = new Float64Array(N);
  for (let i = N - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < N; j++) s -= A[i * N + j] * x[j];
    x[i] = s / A[i * N + i];
  }
  return x;
}
