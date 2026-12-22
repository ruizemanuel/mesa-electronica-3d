import type { Bench } from "../bench";
import { comma, formatValue, type Exercise, type Reference, type Task, type Verdict } from "./format";
import { atCurrentReference, betaReference, gainReference } from "./refs-bjt";
import { attenReference, avgReference, capReference, fcReference, phaseReference, rippleReference, slopeReference, tauReference } from "./refs-ac";
import { calcReference, dmmReference } from "./refs-dc";
import { EXERCISE_CIRCUITS } from "./templates";
import { inBands, setGen } from "./twin";

// ------------------------------------------------------------------ referencia y corrección

/** Respuesta de referencia de una consigna, calculada sobre los componentes reales del banco del alumno. */
export function referenceFor(ex: Exercise, task: Task, live: Bench): Reference {
  const tw = live.twin();
  tw.psu.iset = ex.setup.iset;
  const vset = task.vset ?? ex.setup.vset;
  tw.psu.vset = vset;
  if (ex.setup.gen) setGen(tw, ex.setup.gen);
  const s = task.spec;
  let ref: Reference;
  switch (s.kind) {
    case "dmm":
      ref = dmmReference(tw, s.meas, vset);
      break;
    case "calc":
      ref = calcReference(tw, s, vset);
      break;
    case "tau":
      ref = tauReference(tw, ex, s);
      break;
    case "capFromTau":
      ref = capReference(tw, ex, s);
      break;
    case "fc":
      ref = fcReference(tw, ex, s);
      break;
    case "phase":
      ref = phaseReference(tw, ex, s);
      break;
    case "atten":
      ref = attenReference(tw, ex, s);
      break;
    case "slope":
      ref = slopeReference(tw, ex, s);
      break;
    case "ripple":
      ref = rippleReference(tw, ex, s);
      break;
    case "avg":
      ref = avgReference(tw, ex, s);
      break;
    case "gain":
      ref = gainReference(tw, ex, s);
      break;
    case "beta":
      ref = betaReference(tw, s, vset);
      break;
    case "atCurrent":
      ref = atCurrentReference(tw, ex, s);
      break;
  }
  // la fuente en otra tensión que la pedida: ¿la respuesta corresponde a esa?
  if ((s.kind === "dmm" || s.kind === "calc") && Math.abs(live.psu.vset - vset) > 0.005) {
    const other = s.kind === "dmm" ? dmmReference(live.twin(), s.meas, live.psu.vset) : calcReference(live.twin(), s, live.psu.vset);
    const b = other.bands[0];
    if (!inBands((b.lo + b.hi) / 2, ref.bands)) ref.mistakes.unshift({ ...b, why: `Esa medición corresponde a la fuente en ${comma(live.psu.vset, 2)} V; la consigna pide ${comma(vset, 2)} V.` });
  }
  return ref;
}

/** Problemas del banco del alumno que pueden explicar una medición rara. */
export function benchNotes(live: Bench): string[] {
  const out: string[] = [];
  for (const p of live.parts.values()) {
    if (p.state === "quemado") out.push(`${p.id} está quemado (abierto): reemplazalo y volvé a medir.`);
    else if (p.state === "humo" || p.drift > 1.001) out.push(`${p.id} se recalentó y cambió su valor: reemplazalo y volvé a medir.`);
  }
  for (const d of live.diodes.values()) {
    if (d.state === "quemado") out.push(`${d.id} está quemado: reemplazalo y volvé a medir.`);
    else if (d.reversed) out.push(`${d.id} está dado vuelta.`);
  }
  for (const c of live.caps.values()) {
    if (c.state === "inflado") out.push(`${c.id} está inflado (abierto): reemplazalo.`);
    else if (c.reversed) out.push(`${c.id} está al revés.`);
  }
  for (const q of live.bjts.values()) {
    if (q.state === "quemado") out.push(`${q.id} está quemado: reemplazalo y volvé a medir.`);
    else if (q.reversed) out.push(`${q.id} está dado vuelta: C y E quedaron cambiados de tira.`);
  }
  if (live.dmm.fuseMa.blown) out.push("El fusible de mA está quemado: el multímetro marca 0 en esa borna. Cambialo.");
  return out;
}

/** ¿El signo de la respuesta importa? En V e I depende de cómo se apoyen las puntas; fase y dB se piden como atraso y atenuación. */
const signless = (t: Task) => ["dmm", "calc", "phase", "atten", "slope", "avg", "gain", "beta", "atCurrent"].includes(t.spec.kind);

/** Corrige una respuesta (en unidades base) contra la referencia. */
export function judge(task: Task, ref: Reference, answer: number): Verdict {
  const x = signless(task) ? Math.abs(answer) : answer;
  if (inBands(x, ref.bands)) return { ok: true, kind: "ok", message: "¡Bien! Está dentro de la exactitud de la medición." };
  for (const k of [3, -3, 6, -6, 9, -9]) {
    if (inBands(x * 10 ** k, ref.bands)) {
      if (task.unit === "×")
        return { ok: false, kind: "prefix", message: "El número está bien, pero mil veces más o menos: las dos lecturas de la cuenta tienen que estar en la misma unidad (por ejemplo, las dos en mA)." };
      const factor = Math.abs(k) === 3 ? "mil" : Math.abs(k) === 6 ? "un millón de" : "mil millones de";
      return { ok: false, kind: "prefix", message: `El número está bien, pero el prefijo no: ${formatValue(answer, task.unit)} es ${factor} veces ${k > 0 ? "menos" : "más"} que lo que da la medición. Revisá la unidad.` };
    }
  }
  if (!signless(task) && inBands(-x, ref.bands)) return { ok: false, kind: "sign", message: "El valor está bien, pero el signo no." };
  const m = ref.mistakes.find((k) => x >= k.lo && x <= k.hi);
  if (m) return { ok: false, kind: "mistake", message: m.why };
  const main = ref.bands[0];
  const half = (main.hi - main.lo) / 2;
  const center = (main.hi + main.lo) / 2;
  if (Math.abs(x - center) <= 3 * half) {
    const k = task.spec.kind;
    const scope = !(k === "dmm" || k === "calc" || k === "avg" || k === "beta" || k === "atCurrent");
    const tip = scope
      ? "Afiná la medición: una escala vertical en la que la señal ocupe varias divisiones, una base de tiempo que muestre el fenómeno entero y los cursores justo en los puntos."
      : k === "calc" || k === "beta"
        ? "Revisá las lecturas que usaste en la cuenta y que sean de la misma consigna."
        : k === "atCurrent"
          ? "Ajustá la corriente lo más cerca que puedas del valor pedido y esperá a que la lectura se estabilice."
          : "Esperá a que la lectura se estabilice y fijate que las puntas estén bien apoyadas.";
    return { ok: false, kind: "close", message: `Estás cerca, pero fuera de la exactitud ${scope ? "del osciloscopio" : "del multímetro"}. ${tip}` };
  }
  return { ok: false, kind: "far", message: `No coincide con la medición. ${task.how}` };
}

// ------------------------------------------------------------------ sesión: intentos y puntaje

export const MAX_ATTEMPTS = 3;
/** Puntos según el intento en el que se acierta. */
export const TASK_POINTS = [10, 7, 4];

export interface Attempt {
  text: string;
  value: number;
  verdict: Verdict;
}
export interface TaskState {
  attempts: Attempt[];
  done: boolean;
  points: number;
  /** Se mostró la solución (por intentos agotados o porque se pidió). */
  revealed: boolean;
}

export class ExerciseSession {
  readonly states: TaskState[];
  constructor(readonly ex: Exercise) {
    this.states = ex.tasks.map(() => ({ attempts: [], done: false, points: 0, revealed: false }));
  }

  /** Registra un intento ya corregido. */
  record(i: number, text: string, value: number, verdict: Verdict): void {
    const st = this.states[i];
    if (st.done) return;
    st.attempts.push({ text, value, verdict });
    if (verdict.ok) {
      st.done = true;
      st.points = TASK_POINTS[st.attempts.length - 1] ?? 0;
    } else if (st.attempts.length >= MAX_ATTEMPTS) {
      st.done = true;
      st.revealed = true;
    }
  }
  /** Ver la solución sin acertar: la consigna queda en 0. */
  giveUp(i: number): void {
    const st = this.states[i];
    if (st.done) return;
    st.done = true;
    st.revealed = true;
    st.points = 0;
  }
  get score(): number {
    return this.states.reduce((s, x) => s + x.points, 0);
  }
  get max(): number {
    return this.states.length * TASK_POINTS[0];
  }
  get finished(): boolean {
    return this.states.every((s) => s.done);
  }
}

export const exerciseKey = (ex: Pick<Exercise, "circuit" | "seed">) => `${ex.circuit}-${ex.seed}`;
export function parseExerciseKey(key: string): { circuit: string; seed: number } | null {
  const m = /^([a-z]+)-(\d{1,10})$/.exec(key.trim());
  if (!m || !EXERCISE_CIRCUITS.includes(m[1])) return null;
  return { circuit: m[1], seed: Number(m[2]) >>> 0 };
}

const ORD = ["1.er", "2.º", "3.er"];
/** Resumen para compartir (texto plano, sin valores de referencia). */
export function summaryText(session: ExerciseSession, circuitName: string, url: string): string {
  const { ex, states } = session;
  const lines = [`Mesa de electrónica 3D · Ejercicio «${circuitName}» (#${ex.seed})`];
  ex.tasks.forEach((t, i) => {
    const st = states[i];
    const mark = !st.done ? "·" : st.points > 0 ? "✓" : "✗";
    const how = !st.done ? "sin responder" : st.points > 0 ? `${ORD[st.attempts.length - 1]} intento` : st.attempts.length ? "no salió" : "vi la solución";
    lines.push(`${mark} ${t.prompt} — ${how} · ${st.points}/${TASK_POINTS[0]}`);
  });
  const pct = Math.round((session.score / session.max) * 100);
  lines.push(`Puntaje: ${session.score}/${session.max} (${pct} %)`);
  lines.push(`Probá el mismo ejercicio: ${url}`);
  return lines.join("\n");
}
