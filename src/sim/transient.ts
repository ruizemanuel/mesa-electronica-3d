import { GMIN, Nonlinear, pnjlim, type Netlist, type NlDevice, type NodeId } from "./mna";

// Modelos de compañía, Euler después de un salto y superposición: docs/simulacion.md.

export type Method = "trap" | "be";

export interface CapState {
  v: number;
  i: number;
}

interface CapInfo {
  id: string;
  a: number;
  b: number;
  c: number;
  geq: number;
  input: number;
}

export function luFactor(A: Float64Array, N: number, piv: Int32Array): boolean {
  for (let i = 0; i < N; i++) piv[i] = i;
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
    if (max < 1e-300) return false;
    if (p !== k) {
      for (let j = 0; j < N; j++) {
        const t = A[k * N + j];
        A[k * N + j] = A[p * N + j];
        A[p * N + j] = t;
      }
      const t = piv[k];
      piv[k] = piv[p];
      piv[p] = t;
    }
    const d = A[k * N + k];
    for (let i = k + 1; i < N; i++) {
      const f = (A[i * N + k] /= d);
      if (f === 0) continue;
      for (let j = k + 1; j < N; j++) A[i * N + j] -= f * A[k * N + j];
    }
  }
  return true;
}

export function luSolve(LU: Float64Array, N: number, piv: Int32Array, b: Float64Array, out: Float64Array): void {
  for (let i = 0; i < N; i++) {
    let s = b[piv[i]];
    for (let j = 0; j < i; j++) s -= LU[i * N + j] * out[j];
    out[i] = s;
  }
  for (let i = N - 1; i >= 0; i--) {
    let s = out[i];
    for (let j = i + 1; j < N; j++) s -= LU[i * N + j] * out[j];
    out[i] = s / LU[i * N + i];
  }
}

export class Transient {
  readonly N: number;
  readonly h: number;
  readonly x: Float64Array;
  failures = 0;
  private readonly nodeIndex = new Map<NodeId, number>();
  private readonly vRow = new Map<string, number>();
  private readonly inputOf = new Map<string, number>();
  private readonly resistors = new Map<string, { a: number; b: number; ohms: number }>();
  private readonly capIdx = new Map<string, number>();
  private readonly caps: CapInfo[] = [];
  private readonly nl = new Nonlinear();
  private readonly X: Float64Array;
  private readonly u: Float64Array;
  private readonly m: number;
  private readonly c0: number;
  private readonly d0: number;
  private readonly Gc: Float64Array;
  private readonly Gd: Float64Array;
  private readonly capV: Float64Array;
  private readonly capI: Float64Array;
  private readonly capVn: Float64Array;
  private readonly capIn: Float64Array;
  private readonly vj: Float64Array;
  private readonly vjn: Float64Array;
  private readonly ib: Float64Array;
  private readonly nrJ: Float64Array;
  private readonly nrR: Float64Array;
  private readonly nrF: Float64Array;
  private readonly nrG: Float64Array;
  private readonly nrPiv: Int32Array;
  private readonly nrD: Float64Array;
  private readonly nrX: Float64Array;

  constructor(net: Netlist, ground: NodeId, h: number, gmin = GMIN) {
    if (!(h > 0)) throw new Error(`Paso inválido: ${h}`);
    this.h = h;
    const gnd = net.node(ground);
    const idx = (name: NodeId): number => {
      const n = net.node(name);
      if (n === gnd) return -1;
      let k = this.nodeIndex.get(n);
      if (k === undefined) {
        k = this.nodeIndex.size;
        this.nodeIndex.set(n, k);
      }
      return k;
    };
    const vsrc: { id: string; p: number; q: number; volts: number }[] = [];
    const isrc: { id: string; f: number; t: number; amps: number }[] = [];
    for (const el of net.elements) {
      if (el.kind === "R") {
        this.resistors.set(el.id, { a: idx(el.a), b: idx(el.b), ohms: el.ohms });
      } else if (el.kind === "V") {
        vsrc.push({ id: el.id, p: idx(el.pos), q: idx(el.neg), volts: el.volts });
      } else if (el.kind === "I") {
        isrc.push({ id: el.id, f: idx(el.from), t: idx(el.to), amps: el.amps });
      } else if (el.kind === "C") {
        this.capIdx.set(el.id, this.caps.length);
        this.caps.push({ id: el.id, a: idx(el.a), b: idx(el.b), c: el.farads, geq: (2 * el.farads) / h, input: 0 });
      } else {
        const s0 = this.nl.series.length;
        this.nl.add(el, idx);
        for (const s of this.nl.series.slice(s0)) this.resistors.set(s.id, { a: s.a, b: s.b, ohms: s.ohms });
      }
    }
    const n = this.nodeIndex.size;
    net.indexWired(this.nodeIndex);
    const N = n + vsrc.length;
    this.N = N;
    const A = new Float64Array(N * N);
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
    for (const r of this.resistors.values()) stampG(r.a, r.b, 1 / r.ohms);
    for (const j of this.nl.junctions) stampG(j.p, j.q, gmin); // gmin en paralelo con cada juntura, como SPICE.
    for (const c of this.caps) stampG(c.a, c.b, c.geq);
    vsrc.forEach((v, j) => {
      const row = n + j;
      this.vRow.set(v.id, row);
      add(v.p, row, 1);
      add(v.q, row, -1);
      add(row, v.p, 1);
      add(row, v.q, -1);
    });

    const nl = this.nl;
    const m = vsrc.length + isrc.length + this.caps.length + nl.branches.length;
    this.m = m;
    this.c0 = vsrc.length + isrc.length;
    this.d0 = this.c0 + this.caps.length;
    this.u = new Float64Array(m);
    const E = new Float64Array(m * N);
    let j = 0;
    for (const v of vsrc) {
      E[j * N + this.vRow.get(v.id)!] = 1;
      this.u[j] = v.volts;
      this.inputOf.set(v.id, j++);
    }
    for (const s of isrc) {
      if (s.f >= 0) E[j * N + s.f] -= 1;
      if (s.t >= 0) E[j * N + s.t] += 1;
      this.u[j] = s.amps;
      this.inputOf.set(s.id, j++);
    }
    for (const c of this.caps) {
      c.input = j;
      if (c.a >= 0) E[j * N + c.a] += 1; // Ieq entra por a.
      if (c.b >= 0) E[j * N + c.b] -= 1;
      j++;
    }
    for (const b of nl.branches) {
      if (b.from >= 0) E[j * N + b.from] -= 1; // La rama saca la corriente de `from` y la entrega en `to`.
      if (b.to >= 0) E[j * N + b.to] += 1;
      j++;
    }

    const piv = new Int32Array(N);
    if (!luFactor(A, N, piv)) throw new Error("Matriz singular: revisá fuentes de tensión en lazo o en paralelo");
    this.X = new Float64Array(m * N);
    const col = new Float64Array(N);
    for (let k = 0; k < m; k++) {
      luSolve(A, N, piv, E.subarray(k * N, (k + 1) * N), col);
      this.X.set(col, k * N);
    }
    const vdiff = (k: number, a: number, b: number) => (a >= 0 ? this.X[k * N + a] : 0) - (b >= 0 ? this.X[k * N + b] : 0);
    this.Gc = new Float64Array(this.caps.length * m);
    this.caps.forEach((c, i) => {
      for (let k = 0; k < m; k++) this.Gc[i * m + k] = vdiff(k, c.a, c.b);
    });
    const kd = nl.junctions.length;
    const nb = nl.branches.length;
    this.Gd = new Float64Array(kd * m);
    nl.junctions.forEach((d, i) => {
      for (let k = 0; k < m; k++) this.Gd[i * m + k] = vdiff(k, d.p, d.q);
    });

    this.x = new Float64Array(N);
    const nc = this.caps.length;
    this.capV = new Float64Array(nc);
    this.capI = new Float64Array(nc);
    this.capVn = new Float64Array(nc);
    this.capIn = new Float64Array(nc);
    this.vj = new Float64Array(kd);
    this.vjn = new Float64Array(kd);
    this.ib = new Float64Array(nb);
    this.nrJ = new Float64Array(kd * kd);
    this.nrR = new Float64Array(kd);
    this.nrF = new Float64Array(nb);
    this.nrG = new Float64Array(nb * kd);
    this.nrPiv = new Int32Array(kd);
    this.nrD = new Float64Array(kd);
    this.nrX = new Float64Array(kd);
  }

  setSource(id: string, value: number): void {
    const k = this.inputOf.get(id);
    if (k === undefined) throw new Error(`Fuente ${id} inexistente`);
    this.u[k] = value;
  }
  hasSource(id: string): boolean {
    return this.inputOf.has(id);
  }

  loadState(caps?: ReadonlyMap<string, CapState>, junctions?: ReadonlyMap<string, number>): void {
    this.caps.forEach((c, i) => {
      const s = caps?.get(c.id);
      this.capV[i] = s?.v ?? 0;
      this.capI[i] = s?.i ?? 0;
    });
    this.nl.junctions.forEach((d, i) => (this.vj[i] = junctions?.get(d.key) ?? 0));
  }
  /** Copia por posición: `o` tiene que tener los mismos capacitores, diodos y transistores, en el mismo orden. */
  copyStateFrom(o: Transient): void {
    this.capV.set(o.capV);
    this.capI.set(o.capI);
    this.vj.set(o.vj);
  }
  saveState(caps: Map<string, CapState>, junctions: Map<string, number>): void {
    this.caps.forEach((c, i) => caps.set(c.id, { v: this.capV[i], i: this.capI[i] }));
    this.nl.junctions.forEach((d, i) => junctions.set(d.key, this.vj[i]));
  }

  /**
   * Queda pendiente hasta `commit()`. Con "be" son dos medios pasos de Euler: tienen la misma Geq y la
   * matriz no cambia.
   */
  step(method: Method = "trap"): boolean {
    const { caps, m, N } = this;
    this.capVn.set(this.capV);
    this.capIn.set(this.capI);
    this.vjn.set(this.vj);
    let ok = true;
    const subs = method === "be" ? 2 : 1;
    for (let s = 0; s < subs; s++) {
      for (let i = 0; i < caps.length; i++) {
        const c = caps[i];
        this.u[c.input] = c.geq * this.capVn[i] + (method === "trap" ? this.capIn[i] : 0);
      }
      ok = this.solveDiodes() && ok;
      for (let i = 0; i < caps.length; i++) {
        const c = caps[i];
        let v = 0;
        const row = i * m;
        for (let k = 0; k < m; k++) v += this.Gc[row + k] * this.u[k];
        const dv = v - this.capVn[i];
        this.capIn[i] = method === "trap" ? c.geq * dv - this.capIn[i] : c.geq * dv;
        this.capVn[i] = v;
      }
    }
    const x = this.x;
    x.fill(0);
    for (let k = 0; k < m; k++) {
      const uk = this.u[k];
      if (uk === 0) continue;
      const off = k * N;
      for (let r = 0; r < N; r++) x[r] += uk * this.X[off + r];
    }
    if (!ok) this.failures++;
    return ok;
  }

  commit(): void {
    this.capV.set(this.capVn);
    this.capI.set(this.capIn);
    this.vj.set(this.vjn);
  }

  /** Newton-Raphson en las junturas, con la respuesta de cada una a cada rama: docs/simulacion.md. */
  private solveDiodes(): boolean {
    const nl = this.nl;
    const kd = nl.junctions.length;
    if (kd === 0) return true;
    const nb = nl.branches.length;
    const { m, d0, Gd, u, nrF: F, nrG: G, nrJ: J } = this;
    const base = this.nrD;
    for (let i = 0; i < kd; i++) {
      let s = 0;
      const row = i * m;
      for (let k = 0; k < d0; k++) s += Gd[row + k] * u[k];
      base[i] = s;
    }
    const v = this.vjn;
    let converged = false;
    for (let it = 0; it < 200; it++) {
      nl.eval(v, F, G);
      J.fill(0);
      for (let i = 0; i < kd; i++) {
        let s = v[i] - base[i];
        const row = i * m + d0;
        for (let b = 0; b < nb; b++) s -= Gd[row + b] * F[b];
        this.nrR[i] = -s;
        J[i * kd + i] = 1;
      }
      for (let b = 0; b < nb; b++) {
        const d = nl.devices[nl.branches[b].dev];
        for (let e = d.j0; e < d.j0 + d.nj; e++) {
          const g = G[b * kd + e];
          if (g === 0) continue;
          for (let i = 0; i < kd; i++) J[i * kd + e] -= Gd[i * m + d0 + b] * g;
        }
      }
      let dx: Float64Array;
      if (kd === 1) {
        this.nrR[0] /= J[0];
        dx = this.nrR;
      } else {
        if (!luFactor(J, kd, this.nrPiv)) break;
        luSolve(J, kd, this.nrPiv, this.nrR, this.nrX);
        dx = this.nrX;
      }
      let done = true;
      for (let i = 0; i < kd; i++) {
        const d = nl.junctions[i];
        const vnew = v[i] + dx[i];
        const lim = pnjlim(vnew, v[i], d.nvt, d.vcrit);
        if (lim !== vnew || Math.abs(dx[i]) > 1e-9 + 1e-7 * Math.abs(vnew)) done = false;
        v[i] = lim;
      }
      if (done) {
        converged = true;
        break;
      }
    }
    nl.eval(v, F, G);
    for (let b = 0; b < nb; b++) {
      this.ib[b] = F[b];
      u[d0 + b] = F[b];
    }
    return converged;
  }

  node(n: NodeId): number {
    return this.nodeIndex.get(n) ?? -1;
  }
  v(n: NodeId): number {
    const k = this.nodeIndex.get(n);
    return k === undefined ? 0 : this.x[k];
  }
  vab(a: NodeId, b: NodeId): number {
    return this.v(a) - this.v(b);
  }
  /** De pos a neg por dentro de la fuente: negativa si entrega potencia. */
  iV(id: string): number {
    const r = this.vRow.get(id);
    if (r === undefined) throw new Error(`Fuente ${id} inexistente`);
    return this.x[r];
  }
  hasResistor(id: string): boolean {
    return this.resistors.has(id);
  }
  iR(id: string): number {
    const r = this.resistors.get(id);
    if (!r) return 0;
    return ((r.a >= 0 ? this.x[r.a] : 0) - (r.b >= 0 ? this.x[r.b] : 0)) / r.ohms;
  }
  pR(id: string): number {
    const r = this.resistors.get(id);
    if (!r) return 0;
    const dv = (r.a >= 0 ? this.x[r.a] : 0) - (r.b >= 0 ? this.x[r.b] : 0);
    return (dv * dv) / r.ohms;
  }
  /** Para leer `x` en bucles sin buscar en mapas. */
  resistorNodes(id: string): { a: number; b: number; ohms: number } | null {
    return this.resistors.get(id) ?? null;
  }
  private dev(id: string, kind: "D" | "Q"): NlDevice | null {
    const d = this.nl.device(id);
    return d && d.el.kind === kind ? d : null;
  }
  private readonly xk = (k: number): number => (k >= 0 ? this.x[k] : 0);
  hasDiode(id: string): boolean {
    return this.dev(id, "D") !== null;
  }
  iD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.ib[d.b0] : 0;
  }
  vD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.vjn[d.j0] : 0;
  }
  pD(id: string): number {
    const d = this.dev(id, "D");
    return d ? this.nl.power(d, this.ib, this.xk) : 0;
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
    return d ? this.nl.power(d, this.ib, this.xk) : 0;
  }
  hasCap(id: string): boolean {
    return this.capIdx.has(id);
  }
  /** Del último paso calculado y de a hacia b, igual que `iC`. */
  vC(id: string): number {
    const k = this.capIdx.get(id);
    return k === undefined ? 0 : this.capVn[k];
  }
  iC(id: string): number {
    const k = this.capIdx.get(id);
    return k === undefined ? 0 : this.capIn[k];
  }
  get capIds(): string[] {
    return this.caps.map((c) => c.id);
  }
  get diodeIds(): string[] {
    return this.nl.devices.filter((d) => d.el.kind === "D").map((d) => d.el.id);
  }

  /**
   * Con los diodos apagados. Inyectando 1 A en el capacitor, v = 1/(Geq + 1/R_th): R_th sale de la respuesta
   * ya calculada.
   */
  capTau(id: string): number {
    const k = this.capIdx.get(id);
    if (k === undefined) return Infinity;
    const c = this.caps[k];
    const z = this.Gc[k * this.m + c.input];
    const gth = 1 / z - c.geq;
    return gth > 1e-15 ? c.c / gth : Infinity;
  }
}
