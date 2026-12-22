import { Bench } from "../bench";
import { CIRCUITS, netOfHole, partsOf, type CircuitDef } from "../circuits";
import { DIODE_MODELS, type DiodeType } from "../diode";
import { GEN_F_MAX } from "../fgen";
import { E12, eSeriesValues, formatSI } from "../resistor";
import { Rng, hashSeed } from "../rng";
import { HDIVS, TDIVS, nextUp } from "../scope";
import { comma, type DmmMeas, type Exercise, type ExerciseSetup, type Task } from "./format";
import { RAILS_V, holesOf, isResistor, setGen, vMeas, vdivFor } from "./twin";

// ------------------------------------------------------------------ generación


const pick = <T,>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng.next() * list.length) % list.length];
const e12 = (min: number, max: number) => eSeriesValues(min, max, E12);
/** Frecuencia redondeada a 2 cifras: 2347 → 2300 Hz. */
const niceFreq = (f: number) => {
  const p = 10 ** (Math.floor(Math.log10(f)) - 1);
  return Math.round(f / p) * p;
};
const CERAMICS = [10e-9, 22e-9, 47e-9, 100e-9, 220e-9, 470e-9];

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
  // los transistores, frescos: lejos de su potencia máxima
  for (const q of b.bjts.values()) if (bjtPoint(b, q.id).p > 0.25 * q.model.pd) return false;
  return true;
}

/** Punto de trabajo de un transistor con la fuente encendida y sin instrumentos (tensiones respecto del riel −). */
function bjtPoint(b: Bench, id: string): { vc: number; vb: number; ve: number; ic: number; ib: number; p: number } {
  const q = partsOf(b.circuit, "bjt").find((x) => x.id === id)!;
  const on = b.psu.output;
  b.psu.output = true;
  const { sol } = b.solveAt(-1, { withDmm: false });
  b.psu.output = on;
  const v = (h: string) => sol.vab(netOfHole(h), "RB-");
  const h = b.bjtHoles(q);
  return { vc: v(h.c), vb: v(h.b), ve: v(h.e), ic: sol.icQ(id), ib: sol.ibQ(id), p: sol.pQ(id) };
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
  llave: {
    setup: (rng) => dc(pick(rng, [5, 6, 9, 12]), 0.2, { RC: pick(rng, e12(150, 1000)), RB: pick(rng, e12(2200, 22000)) }, { diodes: { LED1: pick(rng, LEDS) } }),
    valid: (b) => {
      if (!dcOk(b, { iMin: 5e-3, iMax: 0.03, ledMin: 5e-3, ledMax: 0.02 })) return false;
      const q = bjtPoint(b, "Q1");
      return q.vc - q.ve < 0.2 && q.ic / q.ib < 60; // saturado, con corriente de base de sobra
    },
    tasks: (def) => [
      {
        prompt: "Con el LED encendido, medí Vce (entre colector y emisor).",
        unit: "V",
        spec: { kind: "dmm", meas: { m: "V", red: "13j", black: "15i" } },
        how: "Multímetro en V⎓, roja en el colector (tira 13f–j) y negra en el emisor (tira 15f–j). Saturado, el transistor deja apenas unas decenas de mV.",
      },
      iTask(def, "J1", "el colector", "Medí la corriente de colector Ic (la del LED)."),
      iTask(def, "J3", "la base", "Medí la corriente de base Ib."),
      {
        prompt: "¿Cuánto da Ic / Ib con el transistor saturado?",
        unit: "×",
        spec: { kind: "beta", ic: { m: "I", via: "J1" }, ib: { m: "I", via: "J3" } },
        how: "Dividí las dos corrientes que mediste, las dos en la misma unidad. Saturado, el cociente es mucho menor que el β del transistor: la corriente la fija lo que hay en el colector.",
      },
    ],
  },
  emisor: {
    setup: (rng) => {
      for (;;) {
        const RC = pick(rng, e12(2200, 6800));
        const RE = pick(rng, e12(470, 2200));
        const R1 = pick(rng, e12(22000, 100000));
        const R2 = pick(rng, e12(4700, 22000));
        const g = RC / RE;
        if (g < 2.2 || g > 8) continue;
        const vpp = pick(rng, [0.2, 0.3, 0.4, 0.5]);
        const freq = pick(rng, [500, 1000, 2000]);
        const tdiv = nextUp(TDIVS, 2.5 / (freq * HDIVS));
        return {
          resistors: { RC, R1, R2, RE },
          caps: {},
          diodes: {},
          vset: pick(rng, [9, 10, 12]),
          iset: 0.1,
          gen: { wave: "sine", freq, vpp, offset: 0 },
          scope: { tdiv, hpos: 0, vdiv: [vdivFor(vpp), vdivFor(g * vpp)], pos: [0, 0], trigLevel: 0 },
        };
      }
    },
    valid: (b, s) => {
      if (!dcOk(b, { iMin: 0.5e-3, iMax: 0.02 })) return false;
      const q = bjtPoint(b, "Q1");
      const swing = ((b.parts.get("RC")!.ohms / b.parts.get("RE")!.ohms) * s.gen!.vpp) / 2;
      // región activa con lugar para la señal: ni satura abajo ni se corta arriba
      return q.ic > 0.4e-3 && q.ic < 4e-3 && q.vc - swing > q.ve + 1.2 && q.vc + swing < s.vset - 0.8;
    },
    tasks: (def, s) => [
      {
        prompt: "Sin señal, medí la tensión del colector respecto del riel −.",
        unit: "V",
        spec: { kind: "dmm", meas: { m: "V", red: "14i", black: "RB-:12" } },
        how: "Multímetro en V⎓, roja en el colector (tira 14f–j) y negra en el riel −. Con el generador apagado, es el punto de reposo.",
      },
      vTask(def, "RE", "RE", "Sin señal, medí la tensión sobre RE (la del emisor)."),
      {
        prompt: "Con la señal del generador, ¿cuántas veces amplifica el circuito? (Vpp de la salida / Vpp de la entrada)",
        unit: "×",
        spec: { kind: "gain", input: "21f", output: "14j", freq: s.gen!.freq },
        how: "Encendé la fuente y el generador. CH1 está en la entrada y CH2 en el colector: con AUTOSET (o con escalas en las que cada señal ocupe varias divisiones), leé el Vpp de los dos canales en las mediciones y dividí. La salida está invertida: el signo no hace falta.",
      },
    ],
  },
  salida: {
    setup: (rng) => ({
      resistors: { RB: pick(rng, e12(150e3, 330e3)) },
      caps: {},
      diodes: {},
      vset: pick(rng, [9, 10, 12]),
      iset: 0.1,
      pots: { P1: pick(rng, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]), P2: pick(rng, [0, 0.04, 0.08, 0.12]) },
    }),
    valid: (b, s) => {
      if (!dcOk(b, { iMin: 1e-3, iMax: 0.02 })) return false;
      const q = bjtPoint(b, "Q1");
      return q.vc - q.ve > 2 && q.vc - q.ve < s.vset - 0.5 && q.ic > 1.5e-3 && q.ic < 12e-3 && q.p < 0.045;
    },
    tasks: (def) => [
      vTask(def, "RB", "RB", "Medí la tensión sobre RB."),
      rTask(def, "RB"),
      iTask(def, "JC", "el colector", "Medí la corriente de colector Ic."),
      {
        prompt: "¿Cuánto vale β = Ic / Ib en este punto de trabajo? (Ib = V_RB / RB)",
        unit: "×",
        spec: { kind: "beta", ic: { m: "I", via: "JC" }, vb: vMeas(def, "RB"), rb: "RB" },
        how: "Con las mediciones anteriores: Ib = V_RB / RB, con RB medida, e Ic la del amperímetro, las dos en la misma unidad. β = Ic / Ib.",
      },
    ],
  },
  zener: {
    setup: (rng) => dc(pick(rng, [9, 10, 12]), 0.1, { R1: pick(rng, e12(270, 1000)) }),
    // con la fuente del ejercicio, bastante más que 5 mA: la tercera consigna es otro punto de la curva
    valid: (b, s) => dcOk(b, { iMin: 3e-3, iMax: 0.03 }) && (s.vset - 5.4) / s.resistors.R1 > 8e-3,
    tasks: (def, s) => {
      const v = (n: number) => `${comma(n, n % 1 ? 1 : 0)} V`;
      const vz = vMeas(def, "DZ1") as Extract<DmmMeas, { m: "V" }>;
      return [
        {
          prompt: "Ajustá la fuente para que por el zener circulen 5,00 mA y medí Vz con esa corriente.",
          unit: "V",
          spec: { kind: "atCurrent", via: "J2", target: 5e-3, meas: vz },
          how: "Quitá J2 y poné el amperímetro en su lugar (borna mA): queda en serie con el zener. Con la tensión del armado pasan más de 5 mA: bajá la fuente hasta que marque 5,00 mA, volvé a poner J2 y medí la tensión sobre el zener (agujeros 12i y 16i, o sus tiras) en V⎓.",
        },
        {
          prompt: "¿En qué tensión quedó la fuente para esos 5 mA?",
          unit: "V",
          spec: { kind: "atCurrent", via: "J2", target: 5e-3, meas: "psu" },
          how: "Leé el display de la fuente (o medí entre los rieles + y − con el multímetro): es Vz más lo que cae en R1 con 5 mA.",
        },
        { ...vTask(def, "DZ1", "el zener", `Con la fuente en ${v(s.vset)}, medí la tensión del zener.`), vset: s.vset },
        rTask(def, "R1"),
      ];
    },
  },
};

/** Circuitos que tienen modo ejercicio: los guía con plantilla (el divisor con potenciómetro no tiene). */
export const EXERCISE_CIRCUITS = CIRCUITS.filter((c) => c.id in TEMPLATES).map((c) => c.id);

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
  for (const [id, pos] of Object.entries(s.pots ?? {})) b.setPot(id, pos);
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

/** Lo que el alumno ve del ejercicio (fuente, generador): sin valores de componentes. */
export function setupText(ex: Exercise): string {
  const s = ex.setup;
  const g = s.gen;
  const psu = `Fuente: ${comma(s.vset, s.vset % 1 ? 1 : 0)} V, límite ${formatSI(s.iset, "A")}.`;
  const active = partsOf(CIRCUITS.find((c) => c.id === ex.circuit)!, "bjt").length > 0;
  if (g) {
    const wave = g.wave === "sine" ? "senoidal" : g.wave === "square" ? "cuadrada" : "triangular";
    const lo = g.offset - g.vpp / 2;
    const vpp = comma(g.vpp, g.vpp >= 1 && g.vpp % 1 === 0 ? 0 : 1);
    const range = g.offset === 0 ? `${vpp} Vpp` : `de ${comma(lo, lo % 1 ? 1 : 0)} a ${comma(g.offset + g.vpp / 2, (g.offset + g.vpp / 2) % 1 ? 1 : 0)} V`;
    const gen = `Generador: ${wave} ${range}, ${formatSI(g.freq, "Hz", 3)}.`;
    // con un transistor también importa la fuente (alimenta el circuito)
    return active ? `${psu} ${gen}` : gen;
  }
  if (ex.circuit === "curva") return `Fuente con límite de ${formatSI(s.iset, "A")}: la tensión la pide cada consigna.`;
  if (ex.tasks.some((t) => t.spec.kind === "atCurrent")) return `${psu} En las consignas de 5 mA, la tensión de la fuente la ajustás vos.`;
  return psu;
}
