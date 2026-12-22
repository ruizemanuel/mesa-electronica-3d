import type { ProbeId } from "../../sim/bench";
import { formatSI } from "../../sim/resistor";
import { TDIVS, VDIVS, type Oscilloscope } from "../../sim/scope";
import { setPressed } from "../a11y";
import { graticuleRect } from "../scopescreen";
import type { PanelCtx } from "./ctx";

const fmtDiv = (v: number, unit: string) => formatSI(v, unit, 3).replace(" ", "\u00a0");

export class ScopeCard {
  private els: Record<string, HTMLElement> = {};
  private dragCursor: 0 | 1 | null = null;

  constructor(private readonly ctx: PanelCtx) {}

  // ---------------------------------------------------------------- osciloscopio

  html(): string {
    const vdivOpts = VDIVS.map((v) => `<option value="${v}">${fmtDiv(v, "V")}/div</option>`).join("");
    const chRow = (c: 0 | 1) => `
        <div class="sc-ch ch${c + 1}">
          <button class="chbtn" data-ch="${c}">CH${c + 1}</button>
          <select data-vdiv="${c}" aria-label="Escala vertical CH${c + 1}">${vdivOpts}</select>
          <span class="nudge"><button data-pos="${c}" data-d="1" title="Subir la traza CH${c + 1}" aria-label="Subir la traza CH${c + 1}">▲</button><button data-pos="${c}" data-d="-1" title="Bajar la traza CH${c + 1}" aria-label="Bajar la traza CH${c + 1}">▼</button></span>
          <div class="seg mini" aria-label="Acoplamiento CH${c + 1}">${(["DC", "AC", "GND"] as const).map((k) => `<button data-cpl="${c}" data-v="${k}">${k}</button>`).join("")}</div>
        </div>`;
    return `
      <section class="scope-sec">
        <h2>Osciloscopio</h2>
        <div class="scope-screen" id="scopeScreen"></div>
        <div class="row buttons sc-top">
          <button data-sc="run" class="run">RUN / STOP</button><button data-sc="single">SINGLE</button><button data-sc="autoset" class="select">AUTOSET</button>
        </div>
        ${chRow(0)}${chRow(1)}
        <div class="sc-row">
          <label class="lbl">Horizontal</label>
          <select id="scTdiv" aria-label="Base de tiempo">${TDIVS.map((t) => `<option value="${t}">${fmtDiv(t, "s")}/div</option>`).join("")}</select>
          <span class="nudge"><button data-hpos="-1" title="Mover a la izquierda" aria-label="Mover la traza a la izquierda">◀</button><button data-hpos="1" title="Mover a la derecha" aria-label="Mover la traza a la derecha">▶</button></span>
        </div>
        <div class="sc-row">
          <label class="lbl">Disparo</label>
          <div class="seg mini" id="scTsrc" aria-label="Fuente del disparo"><button data-tsrc="0">CH1</button><button data-tsrc="1">CH2</button></div>
          <div class="seg mini" id="scSlope" aria-label="Flanco del disparo"><button data-slope="rise" title="Flanco de subida">↗</button><button data-slope="fall" title="Flanco de bajada">↘</button></div>
          <span class="nudge"><button data-lvl="1" title="Subir el nivel" aria-label="Subir el nivel de disparo">▲</button><button data-lvl="-1" title="Bajar el nivel" aria-label="Bajar el nivel de disparo">▼</button></span>
          <div class="seg mini" id="scTmode" aria-label="Modo de disparo">${(["AUTO", "NORMAL", "SINGLE"] as const).map((m) => `<button data-tmode="${m}">${m === "NORMAL" ? "NORM" : m}</button>`).join("")}</div>
        </div>
        <div class="sc-row">
          <label class="lbl">Cursores</label>
          <div class="seg mini" id="scCur" aria-label="Cursores"><button data-cur="off">No</button><button data-cur="time">Tiempo</button><button data-cur="volt">Tensión</button></div>
          <div class="seg mini" id="scCurCh" aria-label="Canal de los cursores"><button data-curch="0">CH1</button><button data-curch="1">CH2</button></div>
          <label class="check inline"><input type="checkbox" id="scMeas"> Mediciones</label>
        </div>
        <p class="small muted" id="scopeStatus"></p>
        <div class="row probes three">
          <button data-probe="ch1" class="probe ch1">Punta CH1</button>
          <button data-probe="ch2" class="probe ch2">Punta CH2</button>
          <button data-probe="sgnd" class="probe sgnd">Pinza de masa</button>
        </div>
        <div class="row small" id="scopeWhere"></div>
      </section>`;
  }

  mount(canvas: HTMLCanvasElement | null): void {
    const r = this.ctx.root;
    for (const id of ["scopeScreen", "scopeWhere", "scopeStatus"]) this.els[id] = r.querySelector<HTMLElement>(`#${id}`)!;
    const S = (fn: (s: Oscilloscope) => void) => this.ctx.act.scope(fn);
    r.querySelectorAll<HTMLButtonElement>("[data-sc]").forEach((b) =>
      b.addEventListener("click", () =>
        S((s) => {
          if (b.dataset.sc === "run") s.toggleRun();
          else if (b.dataset.sc === "single") s.single();
          else s.autoset();
        }),
      ),
    );
    r.querySelectorAll<HTMLButtonElement>("[data-ch]").forEach((b) => b.addEventListener("click", () => S((s) => (s.ch[+b.dataset.ch!].on = !s.ch[+b.dataset.ch!].on))));
    r.querySelectorAll<HTMLSelectElement>("[data-vdiv]").forEach((sel) =>
      sel.addEventListener("change", () =>
        S((s) => {
          const c = +sel.dataset.vdiv! as 0 | 1;
          const old = s.ch[c].vdiv;
          s.ch[c].vdiv = Number(sel.value);
          s.ch[c].pos = Math.max(-4, Math.min(4, (s.ch[c].pos * old) / s.ch[c].vdiv));
        }),
      ),
    );
    r.querySelectorAll<HTMLButtonElement>("[data-pos]").forEach((b) =>
      b.addEventListener("click", () => S((s) => (s.ch[+b.dataset.pos!].pos = Math.max(-4, Math.min(4, Math.round((s.ch[+b.dataset.pos!].pos + 0.5 * +b.dataset.d!) * 10) / 10))))),
    );
    r.querySelectorAll<HTMLButtonElement>("[data-cpl]").forEach((b) => b.addEventListener("click", () => S((s) => (s.ch[+b.dataset.cpl!].coupling = b.dataset.v as "DC"))));
    r.querySelector<HTMLSelectElement>("#scTdiv")!.addEventListener("change", (e) => S((s) => s.setTdiv(Number((e.target as HTMLSelectElement).value))));
    r.querySelectorAll<HTMLButtonElement>("[data-hpos]").forEach((b) =>
      b.addEventListener("click", () => S((s) => (s.hpos = Math.max(-5 * s.tdiv, Math.min(5 * s.tdiv, s.hpos - 0.5 * s.tdiv * +b.dataset.hpos!))))),
    );
    r.querySelectorAll<HTMLButtonElement>("[data-tsrc]").forEach((b) => b.addEventListener("click", () => S((s) => (s.trig.src = +b.dataset.tsrc! as 0 | 1))));
    r.querySelectorAll<HTMLButtonElement>("[data-slope]").forEach((b) => b.addEventListener("click", () => S((s) => (s.trig.slope = b.dataset.slope as "rise"))));
    r.querySelectorAll<HTMLButtonElement>("[data-lvl]").forEach((b) => b.addEventListener("click", () => S((s) => (s.trig.level = Math.round((s.trig.level + 0.2 * s.ch[s.trig.src].vdiv * +b.dataset.lvl!) * 1000) / 1000))));
    r.querySelectorAll<HTMLButtonElement>("[data-tmode]").forEach((b) =>
      b.addEventListener("click", () =>
        S((s) => {
          if (b.dataset.tmode === "SINGLE") s.single();
          else {
            s.trig.mode = b.dataset.tmode as "AUTO";
            if (!s.running) s.toggleRun();
          }
        }),
      ),
    );
    r.querySelectorAll<HTMLButtonElement>("[data-cur]").forEach((b) => b.addEventListener("click", () => S((s) => (s.cursor.mode = b.dataset.cur as "off"))));
    r.querySelectorAll<HTMLButtonElement>("[data-curch]").forEach((b) => b.addEventListener("click", () => S((s) => (s.cursor.chan = +b.dataset.curch! as 0 | 1))));
    const meas = r.querySelector<HTMLInputElement>("#scMeas")!;
    meas.checked = this.ctx.bench.scope.measure;
    meas.addEventListener("change", () => S((s) => (s.measure = meas.checked)));
    this.mountScopeScreen(canvas);
  }

  /** Pone la pantalla del osciloscopio en el panel y permite arrastrar los cursores sobre ella. */
  private mountScopeScreen(cv: HTMLCanvasElement | null): void {
    const slot = this.els.scopeScreen;
    if (!slot || !cv) return;
    slot.appendChild(cv);
    if (cv.dataset.bound) return;
    cv.dataset.bound = "1";
    const frac = (e: PointerEvent) => {
      const b = cv.getBoundingClientRect();
      const g = graticuleRect(cv.width, cv.height);
      const px = ((e.clientX - b.left) / b.width) * cv.width;
      const py = ((e.clientY - b.top) / b.height) * cv.height;
      return { x: (px - g.x) / g.w, y: 1 - (py - g.y) / g.h };
    };
    cv.addEventListener("pointerdown", (e) => {
      const s = this.ctx.bench.scope;
      if (s.cursor.mode === "off") return;
      const f = frac(e);
      const v = s.cursor.mode === "time" ? f.x : f.y;
      this.dragCursor = Math.abs(v - s.cursor.a) <= Math.abs(v - s.cursor.b) ? 0 : 1;
      s.cursor.sel = this.dragCursor;
      cv.setPointerCapture(e.pointerId);
      this.moveCursor(f);
      e.preventDefault();
    });
    cv.addEventListener("pointermove", (e) => {
      if (this.dragCursor !== null) this.moveCursor(frac(e));
    });
    const end = () => (this.dragCursor = null);
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointercancel", end);
  }

  /** Mueve el cursor que se está arrastrando (fracción de la cuadrícula). */
  moveCursor(f: { x: number; y: number }, which: 0 | 1 | null = this.dragCursor): void {
    const s = this.ctx.bench.scope;
    if (which === null || s.cursor.mode === "off") return;
    const v = Math.max(0, Math.min(1, s.cursor.mode === "time" ? f.x : f.y));
    if (which === 0) s.cursor.a = v;
    else s.cursor.b = v;
  }

  update(): void {
    const b = this.ctx.bench;
    const s = b.scope;
    const r = this.ctx.root;
    const on = (sel: string, pred: (el: HTMLElement) => boolean) => r.querySelectorAll<HTMLElement>(sel).forEach((el) => el.classList.toggle("on", pred(el)));
    on("[data-ch]", (el) => s.ch[+el.dataset.ch!].on);
    r.querySelectorAll<HTMLElement>("[data-ch]").forEach((el) => setPressed(el, s.ch[+el.dataset.ch!].on));
    on("[data-cpl]", (el) => s.ch[+el.dataset.cpl!].coupling === el.dataset.v);
    on("[data-tsrc]", (el) => s.trig.src === +el.dataset.tsrc!);
    on("[data-slope]", (el) => s.trig.slope === el.dataset.slope);
    on("[data-tmode]", (el) => s.trig.mode === el.dataset.tmode);
    on("[data-cur]", (el) => s.cursor.mode === el.dataset.cur);
    on("[data-curch]", (el) => s.cursor.chan === +el.dataset.curch!);
    const run = r.querySelector<HTMLElement>('[data-sc="run"]');
    run?.classList.toggle("stopped", !s.running);
    setPressed(run, !s.running);
    run?.setAttribute("aria-label", "STOP (detener la adquisición)");
    r.querySelectorAll<HTMLSelectElement>("[data-vdiv]").forEach((sel) => {
      const v = String(s.ch[+sel.dataset.vdiv!].vdiv);
      if (document.activeElement !== sel && sel.value !== v) sel.value = v;
    });
    const td = r.querySelector<HTMLSelectElement>("#scTdiv");
    if (td && document.activeElement !== td && td.value !== String(s.tdiv)) td.value = String(s.tdiv);
    const meas = r.querySelector<HTMLInputElement>("#scMeas");
    if (meas) meas.checked = s.measure;
    const where = (p: ProbeId) => b.describeTarget(b.probes[p]);
    this.els.scopeWhere.innerHTML = `<span class="dot ch1"></span> ${where("ch1")} &nbsp; <span class="dot ch2"></span> ${where("ch2")} &nbsp; <span class="dot sgnd"></span> masa: ${where("sgnd")}`;
    const slow = b.speed < 0.95 ? ` · simulación en cámara lenta (×${b.speed.toFixed(2).replace(".", ",")}) para resolver la señal` : "";
    const step = b.lastH > 0 ? `paso de simulación ${formatSI(b.lastH, "s", 2)}` : "circuito en continua";
    this.els.scopeStatus.textContent = `${step}${slow}`;
  }
}
