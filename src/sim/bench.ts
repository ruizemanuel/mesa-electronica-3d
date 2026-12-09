import { BJT_MODELS, BjtPart, type BjtType } from "./bjt";
import { CapacitorPart, REVERSE_LEAK } from "./capacitor";
import { CIRCUITS, SAMPLE_ORDER, netOfHole, partsOf, type BjtDef, type CapacitorDef, type CircuitDef, type DiodeDef, type PartDef } from "./circuits";
import { DiodePart, diodeParams, zenerParams, type DiodeType } from "./diode";
import { Multimeter, NODE, type DmmWindow } from "./dmm";
import { FunctionGenerator } from "./fgen";
import { Netlist, solve, type Solution } from "./mna";
import { PotPart, potAW } from "./pot";
import { BenchSupply, type PsuMode } from "./psu";
import { ResistorPart, type ResistorSpec } from "./resistor";
import { Rng, hashSeed } from "./rng";
import { Oscilloscope, PROBE_R } from "./scope";
import { Transient, type CapState } from "./transient";

export type PsuPost = "psu+" | "psu-" | "psuGnd";
export type ProbeTarget = { kind: "hole"; hole: string } | { kind: "post"; post: PsuPost } | null;
/** Puntas del multímetro. */
export type ProbeColor = "red" | "black";
/** Todo lo que se puede apoyar en el circuito: puntas del multímetro, del osciloscopio y su pinza de masa. */
export type ProbeId = ProbeColor | "ch1" | "ch2" | "sgnd";
export const PROBE_IDS: ProbeId[] = ["red", "black", "ch1", "ch2", "sgnd"];

export const GROUND = "psu-";
/** Tierra del enchufe: la comparten la masa del osciloscopio, la del generador y el borne GND de la fuente. */
export const EARTH = "earth";
const LEAD_PSU = 0.03; // Ω, cable banana–cocodrilo + contacto
export const LEAD_PROBE = 0.05; // Ω por punta de prueba
const JUMPER = 0.015; // Ω, puente de protoboard
const LEAD_GEN = 0.05; // Ω, cable BNC–cocodrilo
const LEAD_SCOPE_GND = 0.1; // Ω, cablecito de masa de la punta del osciloscopio
/** Ancho de banda (−3 dB) del convertidor TRUE RMS del multímetro: −1 % a 1 kHz, −30 % a 8 kHz. */
export const DMM_AC_BW = 8000;
/** Pasos de Euler implícito después de una discontinuidad (alcanzan para apagar los modos rígidos). */
export const BE_STEPS = 3;

export interface ResistorReading {
  id: string;
  v: number;
  i: number;
  p: number;
}
/** Diodo: tensión y corriente de ánodo a cátodo (negativas en inversa). */
export interface DiodeReading {
  id: string;
  v: number;
  i: number;
  p: number;
}
/** Transistor: Vbe y Vce, corrientes que entran por colector y base, y potencia. */
export interface BjtReading {
  id: string;
  vbe: number;
  vce: number;
  ic: number;
  ib: number;
  p: number;
}
/** Potenciómetro: tensión y corriente en cada mitad de la pista (de a hacia el cursor y del cursor hacia b). */
export interface PotReading {
  id: string;
  vaw: number;
  vwb: number;
  iaw: number;
  iwb: number;
}

export type BenchEvent =
  | { kind: "fuse"; which: "mA" | "A" }
  | { kind: "burn"; id: string }
  | { kind: "smoke"; id: string }
  | { kind: "diodeBurn"; id: string; peak: number; led: boolean }
  | { kind: "bjtBurn"; id: string; peak: number }
  | { kind: "capBurst"; id: string }
  | { kind: "cc"; on: boolean };

/** Lecturas de diodos comunes a la continua y al transitorio. */
export interface DiodeReader {
  iD(id: string): number;
  pD(id: string): number;
}
/** Corriente de ánodo a cátodo de un diodo; en un zener, menos la de ruptura (que va al revés). */
export function diodeI(s: DiodeReader, d: DiodePart): number {
  return d.model.zener ? s.iD(d.id) - s.iD(d.bvId) : s.iD(d.id);
}
/** Potencia del diodo, con la de la ruptura si es zener. */
export function diodeP(s: DiodeReader, d: DiodePart): number {
  return d.model.zener ? s.pD(d.id) + s.pD(d.bvId) : s.pD(d.id);
}

/** Fila de los cálculos teóricos de un circuito con capacitores. */
export interface AnalysisRow {
  label: string;
  theory: string;
  real: string;
}

/** Cuántos pasos de simulación se permiten por cuadro (si no alcanzan, la simulación va en cámara lenta). */
export interface StepBudget {
  maxSteps: number;
  /** Tope de tiempo de CPU por cuadro (ms); sin tope si no se indica (tests, grabador). */
  maxMs?: number;
}

/** Acumuladores de un cuadro de análisis transitorio. */
interface FrameStats {
  t: number;
  iMa2: number;
  iA2: number;
  vout: number;
  iout: number;
}

const fmt = (x: number, unit: string, digits = 3) => {
  if (!isFinite(x)) return "—";
  const abs = Math.abs(x);
  const pre: [number, string][] = [
    [1e3, "k"],
    [1, ""],
    [1e-3, "m"],
    [1e-6, "µ"],
    [1e-9, "n"],
  ];
  const [s, p] = pre.find(([s]) => abs >= s * 0.9995) ?? pre[pre.length - 1];
  return `${Number((x / s).toPrecision(digits)).toString().replace(".", ",")} ${p}${unit}`;
};

/** Las piezas físicas que puede tener el banco. */
type Part = ResistorPart | DiodePart | CapacitorPart | BjtPart | PotPart;

/**
 * Identidad de una pieza para `editCircuit`: `clase|id|muestra|valor`. El valor es el nominal, la tolerancia y la
 * potencia en el resistor; el tipo en el diodo y el TO-92; el nominal en el capacitor y el pote. Donde están las
 * patas y la posición del cursor no cuentan: mover una pieza no la cambia. Dos piezas con la misma clave tienen los
 * mismos valores reales, porque salen del mismo sorteo (ver `pieceRng`).
 */
export function partKey(p: PartDef): string {
  let value: string;
  switch (p.kind) {
    case "resistor":
      value = `${p.spec.nominal}/${p.spec.tolerance}/${p.spec.power}`;
      break;
    case "diode":
    case "bjt":
      value = p.type;
      break;
    case "capacitor":
    case "pot":
      value = String(p.nominal);
      break;
  }
  return `${p.kind}|${p.id}|${p.sample ?? 0}|${value}`;
}

/**
 * Generador de los valores reales de una pieza de un circuito libre: sale de la semilla del circuito, el id y la
 * muestra, así que no depende de las otras piezas ni del orden de la lista. ES PARTE DEL FORMATO DE LOS LINKS: no
 * cambiar la cadena ni el orden en que cada pieza consume los sorteos (lo fija freebench.test.ts).
 */
const pieceRng = (p: PartDef, seed: number | undefined): Rng => new Rng(hashSeed(`${p.id}:${p.sample ?? 0}`, seed));

/** Cuántas piezas sueltas recuerda `editCircuit` para devolverlas si vuelven (las más viejas se olvidan primero). */
const RETIRED_MAX = 100;

export class Bench {
  readonly psu: BenchSupply;
  readonly dmm: Multimeter;
  readonly gen = new FunctionGenerator();
  readonly scope = new Oscilloscope();
  circuit: CircuitDef = CIRCUITS[0];
  readonly parts = new Map<string, ResistorPart>();
  readonly diodes = new Map<string, DiodePart>();
  readonly caps = new Map<string, CapacitorPart>();
  readonly bjts = new Map<string, BjtPart>();
  readonly pots = new Map<string, PotPart>();
  readonly jumperPresent = new Map<string, boolean>();
  readonly probes: Record<ProbeId, ProbeTarget> = { red: null, black: null, ch1: null, ch2: null, sgnd: null };
  time = 0;
  sol: Solution | null = null;
  /** Potencia media de cada resistor en el último cuadro (W). */
  readonly power = new Map<string, number>();
  /** Velocidad de la simulación respecto del tiempo real en el último cuadro (1 = tiempo real). */
  speed = 1;
  /** Paso de integración del último cuadro (s); 0 si el circuito se resolvió en continua. */
  lastH = 0;
  budget: StepBudget = { maxSteps: 20000 };
  /**
   * Recibe cada muestra que ve el osciloscopio (tensión de CH1 y CH2 respecto de tierra), antes de
   * su acoplamiento y su conversor. Para calcular referencias (ejercicios); null en la app.
   */
  sampler: ((t: number, ch1: number, ch2: number) => void) | null = null;
  private listeners: ((e: BenchEvent) => void)[] = [];
  private rngParts: Rng;
  private lastMode: PsuMode = "OFF";
  /** Tensiones de juntura de la última solución: arrancan Newton-Raphson cerca del resultado. */
  private guess = new Map<string, number>();
  /** Estado de los capacitores (tensión y corriente), que sobrevive entre cuadros. */
  private capState = new Map<string, CapState>();
  private lastSig = "";
  /** Clave (ver `partKey`) de la pieza que hay en el banco para cada id. */
  private readonly partKeys = new Map<string, string>();
  /** Piezas que salieron del circuito con `editCircuit`, por clave: si vuelven (mover, deshacer) se reusan con su estado. */
  private readonly retired = new Map<string, Part>();
  private lastGenRev = -1;
  private tCarry = 0;
  private lastTaus: number[] = [];
  /** Fase del generador como contador entero de pasos dentro del período (así los flancos caen justo en un paso). */
  private genStep = 0;
  private genSteps = 1;
  private dmmWin: DmmWindow & { y: number; sumV: number; sumY: number; sumY2: number; sumIma: number; sumIA: number } = this.emptyWindow();
  private dmmForce = false;

  constructor(readonly seed = 20261104) {
    this.psu = new BenchSupply(new Rng(hashSeed("psu", seed)));
    this.dmm = new Multimeter(new Rng(hashSeed("dmm", seed)), hashSeed("dmm-cal", seed));
    this.rngParts = new Rng(hashSeed("parts", seed));
    this.loadCircuit(CIRCUITS[0].id);
  }

  on(fn: (e: BenchEvent) => void): void {
    this.listeners.push(fn);
  }
  private emit(e: BenchEvent): void {
    for (const l of this.listeners) l(e);
  }

  /** Arma un circuito guía (por id) o uno dado por su definición. */
  loadCircuit(id: string | CircuitDef): void {
    const def = typeof id === "string" ? CIRCUITS.find((c) => c.id === id) : id;
    if (!def) throw new Error(`Circuito ${id} desconocido`);
    this.circuit = def;
    this.parts.clear();
    this.diodes.clear();
    this.caps.clear();
    this.bjts.clear();
    this.pots.clear();
    this.partKeys.clear();
    this.retired.clear();
    if (def.seed !== undefined) {
      // circuito libre: cada pieza se sortea por separado (ver `pieceRng`)
      for (const p of def.parts) this.samplePart(p, pieceRng(p, def.seed));
    } else {
      // circuitos guía y ejercicios: las muestras se sortean por tipo, no en el orden de la lista (ver SAMPLE_ORDER)
      for (const kind of SAMPLE_ORDER) for (const p of partsOf(def, kind)) this.samplePart(p, this.rngParts);
    }
    this.capState.clear();
    this.guess.clear();
    this.jumperPresent.clear();
    for (const j of def.jumpers) this.jumperPresent.set(j.id, j.present ?? true);
    this.psu.output = false;
    this.psu.vset = def.vset;
    this.psu.iset = def.iset;
    for (const p of PROBE_IDS) this.probes[p] = null;
    const g = def.gen;
    this.gen.setOutput(false);
    if (g) {
      this.gen.setWave(g.wave);
      this.gen.offset = 0;
      this.gen.setVpp(g.vpp);
      this.gen.setOffset(g.offset);
      this.gen.setFreq(g.freq);
      this.gen.param = "freq";
    }
    const s = def.scope;
    const sc = this.scope;
    if (s) {
      const hole = (h?: string): ProbeTarget => (h ? { kind: "hole", hole: h } : null);
      this.probes.ch1 = hole(s.ch1);
      this.probes.ch2 = hole(s.ch2);
      this.probes.sgnd = hole(s.gnd);
      sc.setTdiv(s.tdiv);
      sc.hpos = s.hpos ?? 0;
      s.ch.forEach((c, i) => Object.assign(sc.ch[i], { on: c.on ?? true, vdiv: c.vdiv, pos: c.pos, coupling: c.coupling ?? "DC" }));
      Object.assign(sc.trig, { src: s.trig.src, level: s.trig.level, slope: s.trig.slope ?? "rise", mode: "AUTO" });
    }
    sc.running = true;
    sc.cursor.mode = "off";
    sc.clear();
    this.sol = null;
    this.power.clear();
    this.tCarry = 0;
    this.lastSig = "";
    this.dmmWin = this.emptyWindow();
  }

  /** Saca del generador la muestra de una pieza (sus valores reales) y la pone en el banco. */
  private samplePart(p: PartDef, rng: Rng): void {
    switch (p.kind) {
      case "resistor":
        this.parts.set(p.id, new ResistorPart(p.id, { ...p.spec }, rng));
        break;
      case "diode":
        this.diodes.set(p.id, new DiodePart(p.id, p.type, rng));
        break;
      case "capacitor":
        this.caps.set(p.id, new CapacitorPart(p.id, p.nominal, rng));
        break;
      case "bjt":
        this.bjts.set(p.id, new BjtPart(p.id, p.type, rng));
        break;
      case "pot": {
        const pot = new PotPart(p.id, p.nominal, rng);
        pot.pos = p.pos ?? 0.5;
        this.pots.set(p.id, pot);
        break;
      }
    }
    this.partKeys.set(p.id, partKey(p));
  }

  /** Pone en el banco una pieza ya sorteada (la que volvió del caché de `retired`). */
  private restorePart(p: PartDef, part: Part): void {
    switch (p.kind) {
      case "resistor":
        this.parts.set(p.id, part as ResistorPart);
        break;
      case "diode":
        this.diodes.set(p.id, part as DiodePart);
        break;
      case "capacitor":
        this.caps.set(p.id, part as CapacitorPart);
        break;
      case "bjt":
        this.bjts.set(p.id, part as BjtPart);
        break;
      case "pot":
        this.pots.set(p.id, part as PotPart);
        break;
    }
    this.partKeys.set(p.id, partKey(p));
  }

  /** Saca una pieza del banco (por id) y la devuelve; los ids son únicos entre todas las clases. */
  private removePart(id: string): Part | undefined {
    const part = this.parts.get(id) ?? this.diodes.get(id) ?? this.caps.get(id) ?? this.bjts.get(id) ?? this.pots.get(id);
    this.parts.delete(id);
    this.diodes.delete(id);
    this.caps.delete(id);
    this.bjts.delete(id);
    this.pots.delete(id);
    this.partKeys.delete(id);
    this.power.delete(id);
    return part;
  }

  /**
   * Acepta un circuito libre editado SIN reiniciar la mesa (a diferencia de `loadCircuit`): la fuente, el generador,
   * el osciloscopio, el multímetro y las puntas quedan como estaban. Las piezas cuya `partKey` no cambió siguen siendo
   * los mismos objetos, con su temperatura y su estado; las que salen van a un caché (`retired`) y, si vuelven con la
   * misma clave (mover una pieza, deshacer), se reusan; las nuevas salen del sorteo por pieza, con su `guess` y su
   * `capState` en blanco. Se llama una vez por edición, no por cuadro.
   */
  editCircuit(def: CircuitDef): void {
    const wanted = new Map<string, string>();
    for (const p of def.parts) wanted.set(p.id, partKey(p));
    // las que salen o cambian de clave
    for (const [id, key] of this.partKeys) {
      if (wanted.get(id) === key) continue;
      const part = this.removePart(id);
      if (!part) continue;
      this.retired.delete(key); // si ya estaba, que quede como la más reciente
      this.retired.set(key, part);
      if (this.retired.size > RETIRED_MAX) this.retired.delete(this.retired.keys().next().value!);
    }
    // las que entran: del caché si vuelven, del sorteo si son nuevas
    for (const p of def.parts) {
      const key = wanted.get(p.id)!;
      if (this.partKeys.get(p.id) === key) continue;
      const back = this.retired.get(key);
      if (back) {
        this.retired.delete(key);
        this.restorePart(p, back);
      } else {
        this.samplePart(p, pieceRng(p, def.seed));
        this.capState.delete(p.id);
        for (const k of [p.id, `${p.id}:rev`, `${p.id}:bv`, `${p.id}:be`, `${p.id}:bc`]) this.guess.delete(k);
      }
    }
    // los puentes: los que ya estaban conservan si están puestos; los nuevos, lo que diga el circuito
    const jumpers = new Set<string>();
    for (const j of def.jumpers) jumpers.add(j.id);
    for (const id of this.jumperPresent.keys()) if (!jumpers.has(id)) this.jumperPresent.delete(id);
    for (const j of def.jumpers) if (!this.jumperPresent.has(j.id)) this.jumperPresent.set(j.id, j.present ?? true);
    this.circuit = def;
    this.sol = null;
    this.lastSig = "";
  }

  /** Reinicia el sorteo de las muestras de componentes (el mismo ejercicio da los mismos valores reales). */
  reseedParts(seed: number): void {
    this.rngParts = new Rng(seed);
  }

  /**
   * Banco gemelo para calcular referencias: el mismo circuito y las mismas muestras de componentes
   * (los valores reales), pero sanos, a temperatura ambiente y puestos como en el circuito original.
   * La fuente y el generador quedan con los mismos ajustes, apagados; las puntas del multímetro,
   * guardadas, y las del osciloscopio, donde las deja el circuito.
   */
  twin(): Bench {
    const b = new Bench(this.seed);
    b.loadCircuit(this.circuit);
    for (const [id, p] of this.parts) {
      const q = b.parts.get(id)!;
      q.spec = { ...p.spec };
      q.r25 = p.r25;
      q.tcr = p.tcr;
    }
    for (const [id, d] of this.diodes) {
      const q = b.diodes.get(id)!;
      q.type = d.type;
      q.vfOffset = d.vfOffset;
      q.vzOffset = d.vzOffset;
    }
    for (const [id, t] of this.bjts) {
      const q = b.bjts.get(id)!;
      q.type = t.type;
      q.betaScale = t.betaScale;
      q.vbeOffset = t.vbeOffset;
    }
    for (const [id, p] of this.pots) {
      const q = b.pots.get(id)!;
      q.nominal = p.nominal;
      q.r25 = p.r25;
      q.pos = p.pos;
    }
    for (const [id, c] of this.caps) {
      const q = b.caps.get(id)!;
      q.nominal = c.nominal;
      q.model = c.model;
      q.farads = c.farads;
    }
    b.psu.vset = this.psu.vset;
    b.psu.iset = this.psu.iset;
    const g = this.gen;
    b.gen.setWave(g.wave);
    b.gen.offset = 0;
    b.gen.setVpp(g.vpp);
    b.gen.setOffset(g.offset);
    b.gen.setFreq(g.freq);
    return b;
  }

  setResistor(id: string, spec: ResistorSpec): void {
    this.parts.get(id)?.renew(spec);
  }

  /** Coloca un diodo nuevo (del mismo tipo u otro) en el mismo lugar y orientación. */
  setDiode(id: string, type?: DiodeType): void {
    this.diodes.get(id)?.renew(type);
    this.guess.delete(id);
  }
  /** Saca el diodo y lo vuelve a poner al revés. */
  flipDiode(id: string): void {
    this.diodes.get(id)?.flip();
    this.guess.delete(id);
  }
  /** Coloca un capacitor nuevo (descargado), opcionalmente de otro valor. */
  setCapacitor(id: string, nominal?: number): void {
    this.caps.get(id)?.renew(nominal);
    this.capState.delete(id);
    this.guess.delete(`${id}:rev`);
  }
  /** Saca el electrolítico y lo vuelve a poner al revés (conserva la carga, con el signo cambiado). */
  flipCapacitor(id: string): void {
    const c = this.caps.get(id);
    if (!c?.polarized) return;
    c.flip();
    const s = this.capState.get(id);
    if (s) this.capState.set(id, { v: -s.v, i: 0 });
    this.guess.delete(`${id}:rev`);
  }
  /**
   * Coloca un transistor nuevo (otra muestra del lote), opcionalmente de otro tipo. Va en los mismos agujeros
   * y con la cara plana para el mismo lado: si el otro tipo tiene el pinout al revés (C-B-E ↔ E-B-C), el colector
   * y el emisor quedan cambiados de tira.
   */
  setBjt(id: string, type?: BjtType): void {
    const q = this.bjts.get(id);
    if (!q) return;
    if (type && BJT_MODELS[q.type].pinout[0] !== BJT_MODELS[type].pinout[0]) q.flip();
    q.renew(type);
    this.guess.delete(`${id}:be`);
    this.guess.delete(`${id}:bc`);
  }
  /** Saca el transistor y lo vuelve a poner dado vuelta (el colector y el emisor cambian de tira). */
  flipBjt(id: string): void {
    this.bjts.get(id)?.flip();
    this.guess.delete(`${id}:be`);
    this.guess.delete(`${id}:bc`);
  }
  /** Mueve el cursor del potenciómetro (0 = junto a la pata a, 1 = junto a la pata b). */
  setPot(id: string, pos: number): void {
    const p = this.pots.get(id);
    if (p) p.pos = Math.min(1, Math.max(0, pos));
  }
  /** Coloca un potenciómetro nuevo (otra muestra), opcionalmente de otro valor; el cursor queda donde estaba. */
  setPotNominal(id: string, nominal?: number): void {
    this.pots.get(id)?.renew(nominal);
  }
  /** Descarga el capacitor (un corto con la punta de un destornillador, como en el taller). */
  dischargeCapacitor(id: string): void {
    this.capState.set(id, { v: 0, i: 0 });
  }

  /** Agujeros donde quedaron el ánodo y el cátodo (según la orientación actual). */
  diodeHoles(def: DiodeDef): { a: string; k: string } {
    const part = this.diodes.get(def.id);
    const { a, k } = def.legs;
    return part?.reversed ? { a: k, k: a } : { a, k };
  }
  /** Agujeros donde quedaron el colector, la base y el emisor (según la orientación actual: dado vuelta, C y E se cambian). */
  bjtHoles(def: BjtDef): { c: string; b: string; e: string } {
    const part = this.bjts.get(def.id);
    const { c, b, e } = def.legs;
    return part?.reversed ? { c: e, b, e: c } : { c, b, e };
  }
  /** Agujeros de la pata + y de la pata − del capacitor (según la orientación actual). */
  capHoles(def: CapacitorDef): { p: string; n: string } {
    const part = this.caps.get(def.id);
    const { a, b } = def.legs;
    return part?.reversed ? { p: b, n: a } : { p: a, n: b };
  }

  /** ¿Los puentes están como en el circuito original? (ninguno quitado ni agregado) */
  jumpersAsBuilt(): boolean {
    return this.circuit.jumpers.every((j) => this.jumperPresent.get(j.id) === (j.present ?? true));
  }
  /** ¿Se quitó algún puente que venía puesto? (para medir corriente en serie) */
  jumperRemoved(): boolean {
    return this.circuit.jumpers.some((j) => (j.present ?? true) && !this.jumperPresent.get(j.id));
  }

  netOf(t: ProbeTarget, free: string): string {
    if (!t) return free;
    if (t.kind === "hole") return netOfHole(t.hole);
    return t.post === "psuGnd" ? "psu:gnd" : t.post;
  }

  /** ¿El circuito necesita análisis transitorio? (capacitores, o el generador encendido) */
  get transient(): boolean {
    return this.caps.size > 0 || (!!this.circuit.gen && this.gen.output);
  }

  /**
   * La masa del osciloscopio está apoyada en otro nodo que la masa del generador: como las dos van a
   * la tierra del enchufe, ese nodo queda en corto con la masa del generador (el clásico lazo de masa).
   */
  groundLoop(): boolean {
    const g = this.circuit.gen;
    if (!g?.neg || !this.probes.sgnd) return false;
    return this.netOf(this.probes.sgnd, "probe:sgnd") !== netOfHole(g.neg);
  }

  /** Netlist completo: protoboard + fuente + generador + osciloscopio + multímetro con sus puntas. */
  build(ohmRange: number, psuMode: PsuMode, opts: { withDmm?: boolean; ideal?: boolean; genValue?: number } = {}): Netlist {
    const withDmm = opts.withDmm ?? true;
    const ideal = opts.ideal ?? false;
    const net = new Netlist();
    const small = (r: number) => (ideal ? 1e-6 : r);
    net.r("lead:psu+", "psu+", "RT+", small(LEAD_PSU));
    net.r("lead:psu-", "psu-", "RB-", small(LEAD_PSU));
    for (const j of this.circuit.jumpers) {
      if (!this.jumperPresent.get(j.id)) continue;
      const a = netOfHole(j.a);
      const b = netOfHole(j.b);
      if (a !== b) net.r(`jumper:${j.id}`, a, b, small(JUMPER));
    }
    // por tipo y sin partsOf (que arma un arreglo): build() corre en cada cuadro
    const parts = this.circuit.parts;
    for (const r of parts) {
      if (r.kind !== "resistor") continue;
      const part = this.parts.get(r.id)!;
      net.r(r.id, netOfHole(r.legs.a), netOfHole(r.legs.b), ideal ? part.spec.nominal : part.ohms);
    }
    for (const d of parts) {
      if (d.kind !== "diode") continue;
      const part = this.diodes.get(d.id)!;
      if (!ideal && part.state === "quemado") continue; // abierto
      const h = this.diodeHoles(d);
      const a = netOfHole(h.a);
      const k = netOfHole(h.k);
      net.d(d.id, a, k, ideal ? diodeParams(part.model) : part.params());
      // zener: la ruptura es otra exponencial sobre la misma juntura, de cátodo a ánodo
      const z = part.model.zener;
      if (z) net.d(part.bvId, k, a, ideal ? zenerParams(z) : part.breakdownParams()!);
    }
    for (const c of parts) {
      if (c.kind !== "capacitor") continue;
      const part = this.caps.get(c.id)!;
      if (!ideal && part.state === "inflado") continue; // la válvula se abrió: queda abierto
      const h = this.capHoles(c);
      const p = netOfHole(h.p);
      const n = netOfHole(h.n);
      if (part.polarized && !ideal) {
        net.r(`${c.id}:esr`, p, `${c.id}#i`, part.model.esr);
        net.c(c.id, `${c.id}#i`, n, part.farads);
        net.d(`${c.id}:rev`, n, p, REVERSE_LEAK);
      } else net.c(c.id, p, n, ideal ? part.nominal : part.farads);
    }
    for (const q of parts) {
      if (q.kind !== "bjt") continue;
      const part = this.bjts.get(q.id)!;
      if (!ideal && part.state === "quemado") continue; // abierto
      const h = this.bjtHoles(q);
      net.q(q.id, netOfHole(h.c), netOfHole(h.b), netOfHole(h.e), ideal ? part.model.spice : part.params());
    }
    for (const p of parts) {
      if (p.kind !== "pot") continue;
      const part = this.pots.get(p.id)!;
      const r = ideal ? part.nominal : part.r25;
      const aw = potAW(r, part.pos);
      net.r(`${p.id}:aw`, netOfHole(p.legs.a), netOfHole(p.legs.w), aw);
      net.r(`${p.id}:wb`, netOfHole(p.legs.w), netOfHole(p.legs.b), r - aw);
    }
    if (ideal) {
      if (psuMode !== "OFF") net.v("psu:V", "psu+", "psu-", this.psu.vset);
    } else {
      this.psu.stamp(net, psuMode, "psu+", "psu-");
    }
    net.r("psu:gndEarth", "psu:gnd", EARTH, 0.01);
    // generador: salida de 50 Ω referida a tierra; con OUTPUT apagado el relé la desconecta
    const g = this.circuit.gen;
    if (g) {
      if (g.neg) net.r("lead:gen-", EARTH, netOfHole(g.neg), small(LEAD_GEN));
      if (this.gen.output) {
        net.v("gen:V", "gen:int", EARTH, opts.genValue ?? this.gen.valueAt(this.genStep / this.genSteps));
        net.r("gen:rout", "gen:int", "gen:out", ideal ? this.gen.rout : this.gen.rout);
        if (g.pos) net.r("lead:gen+", "gen:out", netOfHole(g.pos), small(LEAD_GEN));
      }
    }
    // osciloscopio: 10 MΩ de cada punta a tierra, y el cablecito de masa
    if (!ideal) {
      net.r("scope:r1", this.netOf(this.probes.ch1, "probe:ch1"), EARTH, PROBE_R);
      net.r("scope:r2", this.netOf(this.probes.ch2, "probe:ch2"), EARTH, PROBE_R);
      net.r("scope:gnd", this.netOf(this.probes.sgnd, "probe:sgnd"), EARTH, LEAD_SCOPE_GND);
    }
    if (withDmm) {
      net.r("lead:red", this.netOf(this.probes.red, "probe:red"), NODE[this.dmm.red], LEAD_PROBE);
      net.r("lead:black", this.netOf(this.probes.black, "probe:black"), NODE.COM, LEAD_PROBE);
      this.dmm.stamp(net, ohmRange);
    }
    return net;
  }

  /** Resuelve con la lógica CV/CC de la fuente. */
  solveAt(ohmRange: number, opts: { withDmm?: boolean } = {}): { sol: Solution; mode: PsuMode } {
    const so = { guess: this.guess };
    if (!this.psu.output) {
      return { sol: solve(this.build(ohmRange, "OFF", opts), GROUND, undefined, so), mode: "OFF" };
    }
    let sol = solve(this.build(ohmRange, "CV", opts), GROUND, undefined, so);
    const iout = -sol.iV("psu:V");
    if (iout > this.psu.iset) {
      sol = solve(this.build(ohmRange, "CC", opts), GROUND, undefined, so);
      return { sol, mode: "CC" };
    }
    return { sol, mode: "CV" };
  }

  /** Avanza la simulación dt segundos (circuito, térmica, fusibles, instrumentos). */
  step(dt: number): void {
    if (this.transient) {
      this.stepTransient(dt);
      return;
    }
    this.lastH = 0;
    this.speed = 1;
    const t0 = this.time;
    this.time += dt;
    const { sol, mode } = this.solveAt(this.dmm.ohmRangeForStep());
    this.sol = sol;
    for (const [id, v] of sol.junctionVoltages()) this.guess.set(id, v);
    const vout = sol.vab("psu+", "psu-");
    const iout = mode === "CV" ? -sol.iV("psu:V") : mode === "CC" ? this.psu.iset - vout / 1e7 : 0;
    this.psu.update(vout, iout, mode, dt);
    this.noteMode(mode);

    for (const r of this.parts.values()) {
      this.power.set(r.id, sol.pR(r.id));
      this.stepResistor(r.id, sol.pR(r.id), dt);
    }
    for (const part of this.diodes.values()) this.stepDiode(part, diodeI(sol, part), diodeP(sol, part), dt);
    for (const part of this.bjts.values()) this.stepBjt(part, sol.icQ(part.id), sol.ibQ(part.id), sol.pQ(part.id), dt);
    if (this.dmm.fuseMa.step(sol.iR("dmm:shMa"), dt)) this.emit({ kind: "fuse", which: "mA" });
    if (this.dmm.fuseA.step(sol.iR("dmm:shA"), dt)) this.emit({ kind: "fuse", which: "A" });

    // el osciloscopio ve una continua: dos muestras por cuadro (un cambio se ve como un escalón)
    const v1 = sol.vab(this.netOf(this.probes.ch1, "probe:ch1"), EARTH);
    const v2 = sol.vab(this.netOf(this.probes.ch2, "probe:ch2"), EARTH);
    this.scope.push(t0 + Math.min(this.scope.ts, dt / 2), v1, v2);
    this.scope.push(this.time, v1, v2);
    if (this.sampler) this.sampler(this.time, v1, v2);
    this.scope.update();

    this.dmm.update(dt, (r) => (r === this.dmm.ohmRangeForStep() ? sol : this.solveAt(r).sol));
  }

  private noteMode(mode: PsuMode): void {
    if ((mode === "CC") !== (this.lastMode === "CC")) this.emit({ kind: "cc", on: mode === "CC" });
    this.lastMode = mode;
  }
  private stepResistor(id: string, p: number, dt: number): void {
    const part = this.parts.get(id)!;
    const before = part.state;
    part.step(p, dt);
    if (part.state !== before) {
      if (part.state === "quemado") this.emit({ kind: "burn", id });
      else if (part.state === "humo") this.emit({ kind: "smoke", id });
    }
  }
  private stepDiode(part: DiodePart, i: number, p: number, dt: number): void {
    const before = part.state;
    part.step(i, p, dt);
    if (part.state === "quemado" && before !== "quemado") this.emit({ kind: "diodeBurn", id: part.id, peak: part.peak, led: part.model.led });
  }
  private stepBjt(part: BjtPart, ic: number, ib: number, p: number, dt: number): void {
    const before = part.state;
    part.step(ic, ib, p, dt);
    if (part.state === "quemado" && before !== "quemado") this.emit({ kind: "bjtBurn", id: part.id, peak: part.peak });
  }

  // ------------------------------------------------------------------ análisis transitorio

  /**
   * Paso de integración: lo bastante fino para la señal del generador (64 puntos por período), para la
   * base de tiempo del osciloscopio (250 puntos por pantalla) y para las constantes de tiempo del
   * circuito (16 puntos por τ: el trapezoidal es de 2.º orden, con eso el error queda en ≈ 0,1 %).
   * Con el generador, el período queda dividido en una cantidad entera de pasos (par, con la cuadrada)
   * para que los flancos caigan justo al principio de un paso.
   */
  private chooseH(): { h: number; steps: number } {
    let target = 1e-3;
    target = Math.min(target, this.scope.span / 250);
    for (const tau of this.lastTaus) target = Math.min(target, Math.max(tau, 16e-6) / 16);
    target = Math.max(target, 0.25e-6);
    if (this.circuit.gen && this.gen.output) {
      const T = 1 / this.gen.freq;
      target = Math.min(target, T / 64);
      let steps = Math.max(2, Math.ceil(T / target - 1e-9));
      if (this.gen.wave !== "sine" && steps % 2) steps++;
      return { h: T / steps, steps };
    }
    return { h: target, steps: this.genSteps };
  }

  private emptyWindow() {
    return { duration: 0, vMean: 0, vAcRms: 0, iMa: 0, iA: 0, y: NaN, sumV: 0, sumY: 0, sumY2: 0, sumIma: 0, sumIA: 0 };
  }

  private makeSys(mode: PsuMode, ohm: number, h: number): Transient {
    const sys = new Transient(this.build(ohm, mode), GROUND, h);
    sys.loadState(this.capState, this.guess);
    return sys;
  }

  private stepTransient(dt: number): void {
    const { h, steps } = this.chooseH();
    this.lastH = h;
    // remapear la fase del generador si cambió la cantidad de pasos por período
    if (steps !== this.genSteps) {
      this.genStep = Math.round((this.genStep / this.genSteps) * steps) % steps;
      this.genSteps = steps;
    }
    const ohm = this.dmm.ohmRangeForStep();
    let mode: PsuMode = !this.psu.output ? "OFF" : this.lastMode === "CC" ? "CC" : "CV";
    let sys = this.makeSys(mode, ohm, h);
    const systems = new Map<PsuMode, Transient>([[mode, sys]]);
    const getSys = (m: PsuMode) => {
      let s = systems.get(m);
      if (!s) {
        s = this.makeSys(m, ohm, h);
        systems.set(m, s);
      }
      return s;
    };
    // firma de la topología: si cambió algo (un puente, una punta, la llave), el primer paso va con Euler
    const net = this.build(ohm, mode);
    const sig = net.elements.map((e) => `${e.kind}${e.id}`).join("|") + `|${this.probesKey()}`;
    // después de una discontinuidad se dan BE_STEPS pasos de Euler implícito (ver transient.ts)
    let beLeft = sig !== this.lastSig || this.gen.revision !== this.lastGenRev ? BE_STEPS : 0;
    this.lastSig = sig;
    this.lastGenRev = this.gen.revision;

    const genOn = !!this.circuit.gen && this.gen.output && sys.hasSource("gen:V");
    const square = this.gen.wave === "square";
    const half = this.genSteps / 2;
    const st: FrameStats = {
      t: 0,
      iMa2: 0,
      iA2: 0,
      vout: 0,
      iout: 0,
    };
    const resIds = [...this.parts.keys()];
    const diodes = [...this.diodes.values()];
    const capIds = [...this.caps.keys()];
    const bjts = [...this.bjts.values()];
    const rE = new Float64Array(resIds.length);
    const dI = new Float64Array(diodes.length);
    const dP = new Float64Array(diodes.length);
    const qC = new Float64Array(bjts.length);
    const qB = new Float64Array(bjts.length);
    const qP = new Float64Array(bjts.length);
    const cP = new Float64Array(capIds.length);
    // índices de lectura, que dependen del sistema (CV y CC numeran distinto los nodos)
    const ch1 = this.netOf(this.probes.ch1, "probe:ch1");
    const ch2 = this.netOf(this.probes.ch2, "probe:ch2");
    let tap = this.taps(sys, ch1, ch2, resIds);
    const alpha = 1 - Math.exp(-h / (1 / (2 * Math.PI * DMM_AC_BW))); // ancho de banda de V~
    const w = this.dmmWin;

    const available = dt + this.tCarry;
    const want = Math.floor(available / h + 1e-9);
    const max = Math.min(want, this.budget.maxSteps);
    const t0 = typeof performance === "object" ? performance.now() : 0;
    let n = 0;
    for (; n < max; n++) {
      if (this.budget.maxMs !== undefined && (n & 63) === 63 && performance.now() - t0 > this.budget.maxMs) break;
      const prev = this.genStep;
      this.genStep = (this.genStep + 1) % this.genSteps;
      if (genOn && square && (prev === 0 || prev === half)) beLeft = BE_STEPS;
      const be = beLeft > 0;
      if (be) beLeft--;
      if (genOn) sys.setSource("gen:V", this.gen.valueAt(this.genStep / this.genSteps, true));
      sys.step(be ? "be" : "trap");
      // fuente de laboratorio: pasa a CC si se supera el límite y vuelve a CV cuando la tensión llega a Vset
      if (mode !== "OFF") {
        const vo = sys.vab("psu+", "psu-");
        const sw = mode === "CV" ? -sys.iV("psu:V") > this.psu.iset : vo > this.psu.vset;
        if (sw) {
          const other = getSys(mode === "CV" ? "CC" : "CV");
          other.copyStateFrom(sys);
          if (genOn) other.setSource("gen:V", this.gen.valueAt(this.genStep / this.genSteps, true));
          mode = mode === "CV" ? "CC" : "CV";
          sys = other;
          tap = this.taps(sys, ch1, ch2, resIds);
          beLeft = BE_STEPS - 1;
          sys.step("be");
        }
      }
      sys.commit();
      this.time += h;
      st.t += h;
      const x = sys.x;
      const xv = (k: number) => (k >= 0 ? x[k] : 0);
      // instrumentos
      const earth = xv(tap.earth);
      const s1 = xv(tap.ch1) - earth;
      const s2 = xv(tap.ch2) - earth;
      this.scope.push(this.time, s1, s2);
      if (this.sampler) this.sampler(this.time, s1, s2);
      const vx = xv(tap.vohm) - xv(tap.com);
      w.y = isNaN(w.y) ? vx : w.y + (vx - w.y) * alpha;
      w.sumV += vx * h;
      w.sumY += w.y * h;
      w.sumY2 += w.y * w.y * h;
      const ima = tap.shMa ? (xv(tap.shMa.a) - xv(tap.shMa.b)) / tap.shMa.ohms : 0;
      const ia = tap.shA ? (xv(tap.shA.a) - xv(tap.shA.b)) / tap.shA.ohms : 0;
      w.sumIma += ima * h;
      w.sumIA += ia * h;
      w.duration += h;
      st.iMa2 += ima * ima * h;
      st.iA2 += ia * ia * h;
      if (mode !== "OFF") {
        const vo = sys.vab("psu+", "psu-");
        st.vout += vo * h;
        st.iout += (mode === "CV" ? -sys.iV("psu:V") : this.psu.iset - vo / 1e7) * h;
      }
      for (let i = 0; i < resIds.length; i++) {
        const r = tap.res[i];
        if (!r) continue;
        const dv = xv(r.a) - xv(r.b);
        rE[i] += ((dv * dv) / r.ohms) * h;
      }
      for (let i = 0; i < diodes.length; i++) {
        dI[i] += diodeI(sys, diodes[i]) * h;
        dP[i] += diodeP(sys, diodes[i]) * h;
      }
      for (let i = 0; i < bjts.length; i++) {
        const id = bjts[i].id;
        qC[i] += sys.icQ(id) * h;
        qB[i] += sys.ibQ(id) * h;
        qP[i] += sys.pQ(id) * h;
      }
      for (let i = 0; i < capIds.length; i++) {
        const id = capIds[i];
        cP[i] += (sys.pD(`${id}:rev`) + sys.pR(`${id}:esr`)) * h;
      }
    }
    this.speed = dt > 0 ? (n * h) / dt : 1;
    this.tCarry = n === want ? available - n * h : 0;
    sys.saveState(this.capState, this.guess);
    this.noteMode(mode);
    const T = st.t;
    if (T > 0) {
      this.psu.update(st.vout / T, st.iout / T, mode, dt);
      resIds.forEach((id, i) => {
        this.power.set(id, rE[i] / T);
        this.stepResistor(id, rE[i] / T, T);
      });
      diodes.forEach((d, i) => this.stepDiode(d, dI[i] / T, dP[i] / T, T));
      bjts.forEach((q, i) => this.stepBjt(q, qC[i] / T, qB[i] / T, qP[i] / T, T));
      capIds.forEach((id, i) => {
        const part = this.caps.get(id)!;
        part.volts = sys.vC(id);
        if (part.step(cP[i] / T, T)) this.emit({ kind: "capBurst", id });
      });
      if (this.dmm.fuseMa.step(Math.sqrt(st.iMa2 / T), T)) this.emit({ kind: "fuse", which: "mA" });
      if (this.dmm.fuseA.step(Math.sqrt(st.iA2 / T), T)) this.emit({ kind: "fuse", which: "A" });
    }
    this.lastTaus = capIds.map((id) => sys.capTau(id)).filter((t) => isFinite(t));
    this.sol = null;
    this.scope.update();

    // multímetro: lo que integró desde la última lectura
    if (w.duration > 0) {
      const mean = w.sumV / w.duration;
      const my = w.sumY / w.duration;
      w.vMean = mean;
      w.vAcRms = Math.sqrt(Math.max(0, w.sumY2 / w.duration - my * my));
      w.iMa = w.sumIma / w.duration;
      w.iA = w.sumIA / w.duration;
    }
    if (this.dmm.updateFrom(dt, w.duration > 0 ? w : null, this.dmmForce)) {
      this.dmmWin = this.emptyWindow();
      this.dmmForce = false;
    }
  }

  private probesKey(): string {
    return PROBE_IDS.map((p) => this.netOf(this.probes[p], `probe:${p}`)).join(",") + this.dmm.dial + this.dmm.red;
  }

  private taps(sys: Transient, ch1: string, ch2: string, resIds: string[]) {
    return {
      earth: sys.node(EARTH),
      ch1: sys.node(ch1),
      ch2: sys.node(ch2),
      vohm: sys.node(NODE.VOhm),
      com: sys.node(NODE.COM),
      shMa: sys.resistorNodes("dmm:shMa"),
      shA: sys.resistorNodes("dmm:shA"),
      res: resIds.map((id) => sys.resistorNodes(id)),
    };
  }

  /** Fuerza una lectura inmediata del multímetro (al cambiar de modo o mover puntas). */
  refreshDmm(): void {
    if (this.transient) {
      // con señales variables, la próxima lectura sale de lo que integre desde ahora
      this.dmmWin = this.emptyWindow();
      this.dmmForce = true;
      return;
    }
    const { sol } = this.solveAt(this.dmm.ohmRangeForStep());
    this.dmm.update(0, (r) => (r === this.dmm.ohmRangeForStep() ? sol : this.solveAt(r).sol), true);
  }

  private readingsFrom(sol: Solution): ResistorReading[] {
    return partsOf(this.circuit, "resistor").map((r) => {
      const v = sol.vab(netOfHole(r.legs.a), netOfHole(r.legs.b));
      const i = sol.iR(r.id);
      return { id: r.id, v: Math.abs(v), i: Math.abs(i), p: sol.pR(r.id) };
    });
  }
  private diodeReadingsFrom(sol: Solution): DiodeReading[] {
    return partsOf(this.circuit, "diode").map((d) => {
      const h = this.diodeHoles(d);
      const part = this.diodes.get(d.id)!;
      return { id: d.id, v: sol.vab(netOfHole(h.a), netOfHole(h.k)), i: diodeI(sol, part), p: diodeP(sol, part) };
    });
  }

  private bjtReadingsFrom(sol: Solution): BjtReading[] {
    return partsOf(this.circuit, "bjt").map((q) => {
      const v = (a: string, z: string) => sol.vab(netOfHole(a), netOfHole(z));
      const h = this.bjtHoles(q);
      const on = sol.hasBjt(q.id); // quemado: abierto
      return { id: q.id, vbe: v(h.b, h.e), vce: v(h.c, h.e), ic: on ? sol.icQ(q.id) : 0, ib: on ? sol.ibQ(q.id) : 0, p: on ? sol.pQ(q.id) : 0 };
    });
  }
  private potReadingsFrom(sol: Solution): PotReading[] {
    return partsOf(this.circuit, "pot").map((p) => ({
      id: p.id,
      vaw: sol.vab(netOfHole(p.legs.a), netOfHole(p.legs.w)),
      vwb: sol.vab(netOfHole(p.legs.w), netOfHole(p.legs.b)),
      iaw: sol.iR(`${p.id}:aw`),
      iwb: sol.iR(`${p.id}:wb`),
    }));
  }

  /** Valores teóricos: componentes nominales (y sanos), fuente ideal a Vset, sin instrumento. */
  theory(): { parts: ResistorReading[]; diodes: DiodeReading[]; bjts: BjtReading[]; pots: PotReading[]; itotal: number; ptotal: number } {
    const sol = solve(this.build(-1, "CV", { withDmm: false, ideal: true }), GROUND);
    const itotal = -sol.iV("psu:V");
    return { parts: this.readingsFrom(sol), diodes: this.diodeReadingsFrom(sol), bjts: this.bjtReadingsFrom(sol), pots: this.potReadingsFrom(sol), itotal, ptotal: itotal * this.psu.vset };
  }

  /** Valores "verdaderos" del circuito real, sin el multímetro conectado. */
  truth(): { parts: ResistorReading[]; diodes: DiodeReading[]; bjts: BjtReading[]; pots: PotReading[]; itotal: number; vout: number; mode: PsuMode } {
    const { sol, mode } = this.solveAt(-1, { withDmm: false });
    const vout = sol.vab("psu+", "psu-");
    const itotal = mode === "CV" ? -sol.iV("psu:V") : mode === "CC" ? this.psu.iset : 0;
    return { parts: this.readingsFrom(sol), diodes: this.diodeReadingsFrom(sol), bjts: this.bjtReadingsFrom(sol), pots: this.potReadingsFrom(sol), itotal, vout, mode };
  }

  /**
   * Cálculos de los circuitos con capacitores: teóricos (valores nominales, generador ideal) y con los
   * valores reales de los componentes y los 50 Ω del generador en serie.
   */
  analysis(): AnalysisRow[] {
    const kind = this.circuit.analysis;
    const R = this.parts.get("R1");
    const C = this.caps.get("C1");
    if (!kind || !R || !C) return [];
    const rg = this.gen.rout;
    const rows: AnalysisRow[] = [];
    if (kind === "rc") {
      const tN = R.spec.nominal * C.nominal;
      const tR = (R.ohms + rg) * C.farads;
      rows.push({ label: "τ = R·C", theory: fmt(tN, "s"), real: `${fmt(tR, "s")} (con los 50 Ω del generador)` });
      rows.push({ label: "63,2 % del salto", theory: fmt(0.632 * this.gen.vpp, "V"), real: "" });
      rows.push({ label: "Semiciclo / τ", theory: (0.5 / this.gen.freq / tN).toFixed(1).replace(".", ","), real: (0.5 / this.gen.freq / tR).toFixed(1).replace(".", ",") });
    } else if (kind === "lowpass") {
      // CH2/CH1: CH1 mide la entrada del filtro, después de los 50 Ω del generador (no cuentan)
      const fcN = 1 / (2 * Math.PI * R.spec.nominal * C.nominal);
      const fcR = 1 / (2 * Math.PI * R.ohms * C.farads);
      const f = this.gen.freq;
      const gain = (fc: number) => 1 / Math.sqrt(1 + (f / fc) ** 2);
      const ph = (fc: number) => (-Math.atan(f / fc) * 180) / Math.PI;
      rows.push({ label: "fc = 1/(2πRC) (CH2 / CH1)", theory: fmt(fcN, "Hz"), real: fmt(fcR, "Hz") });
      rows.push({
        label: "fc contra la amplitud del generador",
        theory: fmt(1 / (2 * Math.PI * (R.spec.nominal + rg) * C.nominal), "Hz"),
        real: `${fmt(1 / (2 * Math.PI * (R.ohms + rg) * C.farads), "Hz")} (sus 50 Ω en serie con R)`,
      });
      rows.push({ label: `Vsal/Vent a ${fmt(f, "Hz")}`, theory: gain(fcN).toFixed(3).replace(".", ","), real: gain(fcR).toFixed(3).replace(".", ",") });
      rows.push({ label: "Desfasaje", theory: `${ph(fcN).toFixed(1).replace(".", ",")}°`, real: `${ph(fcR).toFixed(1).replace(".", ",")}°` });
      rows.push({ label: "Ganancia", theory: `${(20 * Math.log10(gain(fcN))).toFixed(1).replace(".", ",")} dB`, real: `${(20 * Math.log10(gain(fcR))).toFixed(1).replace(".", ",")} dB` });
    } else {
      const vp = this.gen.vpp / 2 + this.gen.offset;
      const vd = 0.7; // caída típica del 1N4007 con los pulsos de corriente de carga
      const vpk = vp - vd;
      const filt = this.jumperPresent.get("J1") && C.state === "ok";
      const rip = (Rl: number, c: number) => vpk / Rl / (this.gen.freq * c);
      const ripN = rip(R.spec.nominal, C.nominal);
      const ripR = rip(R.ohms, C.farads);
      rows.push({ label: "Pico de salida ≈ Vp − Vd", theory: fmt(vpk, "V"), real: "" });
      if (filt) {
        rows.push({ label: "Ripple ΔV ≈ I/(f·C) (cota)", theory: fmt(ripN, "V"), real: fmt(ripR, "V") });
        rows.push({ label: "Promedio ≈ Vpico − ΔV/2", theory: fmt(vpk - ripN / 2, "V"), real: fmt(vpk - ripR / 2, "V") });
      } else rows.push({ label: "Promedio media onda ≈ Vpico/π", theory: fmt(vpk / Math.PI, "V"), real: "" });
    }
    return rows;
  }

  describeTarget(t: ProbeTarget): string {
    if (!t) return "libre";
    if (t.kind === "post") return t.post === "psu+" ? "borne + fuente" : t.post === "psu-" ? "borne − fuente" : "borne GND fuente";
    return t.hole.startsWith("R") ? `riel ${t.hole.split(":")[0].slice(2)} (${t.hole.startsWith("RT") ? "sup." : "inf."})` : `agujero ${t.hole}`;
  }
}
