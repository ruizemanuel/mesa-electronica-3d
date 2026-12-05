import { IS_TOUCH } from "../input";
import type { Bench } from "../sim/bench";
import {
  MAX_ATTEMPTS,
  TASK_POINTS,
  UNIT_PREFIXES,
  benchNotes,
  formatValue,
  judge,
  naturalPrefix,
  parseAnswer,
  referenceFor,
  summaryText,
  type ExerciseSession,
  type Reference,
} from "../sim/exercise";

export interface ExerciseViewActions {
  /** Otro ejercicio del mismo circuito (valores nuevos). */
  newExercise(): void;
  share(text: string): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const ORD = ["1.er", "2.º", "3.er"];

/**
 * Consignas del ejercicio con su respuesta: número + prefijo, «Comprobar», el diagnóstico si está mal
 * y, al terminar cada una, la medición de referencia con su tolerancia. Las referencias se calculan
 * con los componentes del banco (si se reemplaza uno, se recalculan).
 */
export class ExerciseView {
  private el!: HTMLElement;
  private readonly refs = new Map<number, { key: string; ref: Reference }>();

  constructor(
    private readonly bench: Bench,
    private readonly session: ExerciseSession,
    private readonly circuitName: string,
    private readonly url: string,
    private readonly act: ExerciseViewActions,
  ) {}

  mount(el: HTMLElement): void {
    this.el = el;
    const tasks = this.session.ex.tasks;
    el.innerHTML = `
      <div class="ex-head"><h2>Ejercicio <small>#${this.session.ex.seed}</small></h2><span class="ex-score" id="exScore" aria-live="polite"></span></div>
      <ol class="ex-tasks">${tasks.map((_, i) => `<li class="ex-task" data-i="${i}"></li>`).join("")}</ol>
      <div class="ex-foot" id="exFoot"></div>`;
    tasks.forEach((_, i) => this.renderTask(i));
    this.renderFoot();
    el.addEventListener("click", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-check], [data-giveup], [data-share], [data-new]");
      if (!t) return;
      if (t.dataset.check) this.check(Number(t.dataset.check));
      else if (t.dataset.giveup) this.giveUp(Number(t.dataset.giveup));
      else if (t.hasAttribute("data-share")) this.act.share(summaryText(this.session, this.circuitName, this.url));
      else this.act.newExercise();
    });
    el.addEventListener("keydown", (e) => {
      const inp = e.target as HTMLElement;
      if (e.key === "Enter" && inp.matches("input[data-ans]")) {
        e.preventDefault();
        this.check(Number(inp.dataset.ans));
      }
    });
    el.addEventListener("input", (e) => {
      const inp = e.target as HTMLElement;
      if (inp.matches("input[data-ans], select[data-unit]")) this.preview(Number(inp.dataset.ans ?? inp.dataset.unit));
    });
    el.addEventListener("change", (e) => {
      const inp = e.target as HTMLElement;
      if (inp.matches("select[data-unit]")) this.preview(Number(inp.dataset.unit));
    });
  }

  /** Referencia de una consigna, guardada mientras no cambien los componentes ni la fuente. */
  private ref(i: number): Reference {
    const b = this.bench;
    const key = [
      [...b.parts.values()].map((p) => p.r25).join(),
      [...b.diodes.values()].map((d) => d.type + d.vfOffset).join(),
      [...b.caps.values()].map((c) => c.farads).join(),
      // otro transistor (otro β) o el cursor de un pote en otro lugar cambian el circuito
      [...b.bjts.values()].map((q) => q.type + q.betaScale + q.vbeOffset).join(),
      [...b.pots.values()].map((p) => p.r25 + ":" + p.pos).join(),
      b.psu.vset,
    ].join("|");
    const c = this.refs.get(i);
    if (c && c.key === key) return c.ref;
    const ref = referenceFor(this.session.ex, this.session.ex.tasks[i], b);
    this.refs.set(i, { key, ref });
    return ref;
  }

  private input(i: number): { inp: HTMLInputElement | null; sel: HTMLSelectElement | null } {
    return {
      inp: this.el.querySelector<HTMLInputElement>(`input[data-ans="${i}"]`),
      sel: this.el.querySelector<HTMLSelectElement>(`select[data-unit="${i}"]`),
    };
  }

  /** Muestra cómo se leyó lo escrito (para el «1.590», que puede ser 1,59 o 1590). */
  private preview(i: number): void {
    const { inp, sel } = this.input(i);
    const out = this.el.querySelector<HTMLElement>(`#exParse${i}`);
    if (!inp || !out) return;
    const t = this.session.ex.tasks[i];
    if (!inp.value.trim()) {
      out.textContent = "";
      return;
    }
    const p = parseAnswer(inp.value, t.unit, sel ? Number(sel.value) : 1);
    out.textContent = "value" in p ? `= ${formatValue(p.value, t.unit)}` : p.error;
    out.classList.toggle("warn", !("value" in p));
  }

  private renderTask(i: number): void {
    const li = this.el.querySelector<HTMLElement>(`.ex-task[data-i="${i}"]`)!;
    const t = this.session.ex.tasks[i];
    const st = this.session.states[i];
    const last = st.attempts[st.attempts.length - 1];
    const q = `<p class="ex-q"><span class="ex-n" aria-hidden="true">${i + 1}</span><span>${t.prompt}</span></p>`;
    const msg = last && !last.verdict.ok ? `<p class="ex-msg bad"><span aria-hidden="true">✗</span> ${esc(last.verdict.message)}</p>` : "";
    li.classList.toggle("done", st.done);
    li.classList.toggle("ok", st.done && st.points > 0);
    if (!st.done) {
      const ps = UNIT_PREFIXES[t.unit];
      const keep = this.input(i).sel?.value;
      const def = keep ? Number(keep) : naturalPrefix(t.unit, this.ref(i).value);
      const unit =
        ps.length > 1
          ? `<select data-unit="${i}" aria-label="Unidad de la respuesta ${i + 1}">${ps.map((p) => `<option value="${p.mult}" ${p.mult === def ? "selected" : ""}>${p.label}</option>`).join("")}</select>`
          : `<span class="ex-unit">${ps[0].label || (t.unit === "×" ? "veces" : "")}</span>`;
      const n = st.attempts.length;
      li.innerHTML = `${q}
        <div class="ex-ans">
          <input type="text" inputmode="decimal" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" data-ans="${i}" aria-label="Respuesta ${i + 1}" aria-describedby="exParse${i} exMsg${i}" placeholder="valor">
          ${unit}
          <button class="ex-check" data-check="${i}">Comprobar</button>
        </div>
        <p class="ex-parse small" id="exParse${i}"></p>
        <div id="exMsg${i}" role="status">${msg}</div>
        <p class="ex-meta small">Intento ${n + 1} de ${MAX_ATTEMPTS} · vale ${TASK_POINTS[n]} puntos · <button class="link" data-giveup="${i}">Ver la solución</button></p>`;
      return;
    }
    const ref = this.ref(i);
    const head =
      st.points > 0
        ? `<p class="ex-result ok"><span aria-hidden="true">✓</span> Correcto en el ${ORD[st.attempts.length - 1]} intento · ${st.points}/${TASK_POINTS[0]}</p>`
        : `<p class="ex-result bad"><span aria-hidden="true">✗</span> ${st.attempts.length >= MAX_ATTEMPTS ? "Sin intentos" : "Viste la solución"} · 0/${TASK_POINTS[0]}</p>`;
    const main = ref.bands[0];
    const val = (x: number) => formatValue(x, t.unit);
    const answers = st.attempts.length ? `<div>Tus respuestas: ${st.attempts.map((a) => `<span class="mono">${esc(a.text)}</span>`).join(" · ")}</div>` : "";
    li.innerHTML = `${q}${head}${st.points > 0 ? "" : msg}
      <div class="ex-sol small" role="status">
        <div>Medición de referencia: <b class="mono">${val(ref.value)}</b> (se aceptaba de ${val(main.lo)} a ${val(main.hi)}${ref.bands.length > 1 ? ", o algo más con V²/R o I²·R" : ""}).</div>
        <div>Tolerancia: ${esc(ref.tol)}.</div>
        ${st.points > 0 ? "" : `<div>Cómo se mide: ${esc(t.how)}</div>`}
        ${answers}
      </div>`;
  }

  private renderFoot(): void {
    const s = this.session;
    const score = this.el.querySelector<HTMLElement>("#exScore")!;
    score.textContent = `${s.score} / ${s.max} puntos`;
    const foot = this.el.querySelector<HTMLElement>("#exFoot")!;
    const pct = Math.round((s.score / s.max) * 100);
    const done = s.states.filter((x) => x.done).length;
    foot.innerHTML = `
      <p class="ex-total">${s.finished ? `<b>¡Terminaste!</b> ${s.score} de ${s.max} puntos (${pct} %).` : `${done} de ${s.states.length} consignas resueltas · ${s.score} puntos.`}</p>
      <div class="row buttons ex-btns"><button data-share>Compartir resultado</button><button data-new>Otro ejercicio</button></div>
      <details class="ex-summary"><summary>Ver el resumen</summary><pre>${esc(summaryText(s, this.circuitName, this.url))}</pre></details>`;
  }

  private check(i: number): void {
    const t = this.session.ex.tasks[i];
    const { inp, sel } = this.input(i);
    if (!inp) return;
    const p = parseAnswer(inp.value, t.unit, sel ? Number(sel.value) : 1);
    if (!("value" in p)) {
      this.preview(i);
      inp.focus();
      return;
    }
    const v = judge(t, this.ref(i), p.value);
    if (!v.ok && v.kind !== "prefix") {
      const notes = benchNotes(this.bench);
      if (notes.length) v.message += ` Además: ${notes.join(" ")}`;
    }
    const text = `${inp.value.trim()}${sel && !/[a-zA-Zµ°Ω]\s*$/.test(inp.value) ? ` ${sel.selectedOptions[0].textContent}` : ""}`;
    this.session.record(i, text, p.value, v);
    this.renderTask(i);
    this.renderFoot();
    const st = this.session.states[i];
    if (st.done) {
      // a la próxima consigna sin responder (en el celular no: abriría el teclado encima del resultado)
      const next = this.session.states.findIndex((x, k) => k > i && !x.done);
      if (!IS_TOUCH) this.input(next).inp?.focus({ preventScroll: true });
    } else if (!IS_TOUCH) this.input(i).inp?.focus();
  }

  private giveUp(i: number): void {
    this.session.giveUp(i);
    this.renderTask(i);
    this.renderFoot();
  }
}
