import { outputCurve } from "../../sim/bjt";
import { partsOf } from "../../sim/circuits";
import { formatSI } from "../../sim/resistor";
import { showsOutputCurves } from "../freepanel";
import { DIODE_LABEL, IV_MAX_SERIES, ivChartSvg, ivLegend, ivSeries, type IvPoint } from "../ivcurve";
import { OC_MAX_SERIES, ocChartSvg, ocJoins, ocLegend, ocSeries, type OcPoint } from "../outcurves";
import { theoryNote } from "../theorynote";
import { QTY, type PanelCtx } from "./ctx";

interface Note {
  n: number;
  qty: string;
  text: string;
  value: number | null;
  baseUnit: string;
  red: string;
  black: string;
}

export class Notebook {
  private notes: Note[] = [];
  private noteSeq = 1;
  private showTheory = false;
  private els: Record<string, HTMLElement> = {};
  private iv: IvPoint[] = [];
  private ivSeq = 1;
  private ivMsg = "";
  /** Cantidad de anotaciones la última vez que se armaron los selectores de la curva. */
  private ivSeenNotes = 0;
  /** Puntos de las curvas de salida del transistor. */
  private oc: OcPoint[] = [];
  private ocSeq = 1;
  private ocMsg = "";
  private ocSeenNotes = 0;
  /** Última anotación que había al agregar un punto (las de después son de un punto nuevo). */
  private ocLastNote = 0;

  constructor(private readonly ctx: PanelCtx) {}

  html(bodeHtml: string): string {
    const c = this.ctx.bench.circuit;
    const ivNote = theoryNote(this.ctx.hidden(), "el modelo nominal del componente");
    return `
      <section>
        <h2>Cuaderno de mediciones</h2>
        <button id="note" class="primary">Anotar lectura <kbd>Espacio</kbd></button>
        <table class="notes"><thead><tr><th>#</th><th>Magnitud</th><th>Lectura</th><th>Puntas (+ / −)</th><th></th></tr></thead><tbody id="notes"></tbody></table>
        <div class="calc">
          <h3>Potencia P = V · I</h3>
          <div class="row two">
            <label>V <select id="calcV"></select></label>
            <label>I <select id="calcI"></select></label>
          </div>
          <div class="result" id="calcP">Anotá una tensión y una corriente.</div>
        </div>
        ${
          partsOf(c, "diode").length
            ? `<div class="calc iv">
          <h3>Curva I-V</h3>
          <div class="iv-pick">
            <label>Tensión del diodo <select id="ivV"></select></label>
            <label>Corriente <select id="ivI"></select></label>
          </div>
          <div class="row two">
            <label>R en serie <input id="ivR" type="number" min="0" step="0.01"> Ω <span class="small">(medila y corregí el valor)</span></label>
          </div>
          <button id="ivAdd" class="primary">Agregar punto a la curva</button>
          <div class="small" id="ivMsg"></div>
          <div class="iv-legend" id="ivLegend"></div>
          <div class="iv-chart" id="ivChart"></div>
          <table class="notes"><thead><tr><th>Componente</th><th>V</th><th>I</th><th>De</th><th></th></tr></thead><tbody id="ivPts"></tbody></table>
          ${ivNote && `<p class="small">${ivNote}</p>`}
        </div>`
            : ""
        }
        ${bodeHtml}
        ${
          showsOutputCurves(c)
            ? `<div class="calc iv oc">
          <h3>Curvas de salida</h3>
          <div class="iv-pick">
            <label>Vce <select id="ocV"></select></label>
            <label>Ic <select id="ocI"></select></label>
            <label>Ib <select id="ocB"></select></label>
          </div>
          <div class="row two">
            <label>R_C <input id="ocRc" type="number" min="0" step="0.01"> Ω</label>
            <label>R_B <input id="ocRb" type="number" min="0" step="1"> Ω</label>
          </div>
          <p class="small">Si una corriente sale de una tensión (V ÷ R), medí la resistencia y corregí el valor.</p>
          <button id="ocAdd" class="primary">Agregar punto a las curvas</button>
          <div class="small" id="ocMsg"></div>
          <div class="iv-legend" id="ocLegend"></div>
          <div class="iv-chart" id="ocChart"></div>
          <table class="notes"><thead><tr><th>Ib</th><th>Vce</th><th>Ic</th><th>De</th><th></th></tr></thead><tbody id="ocPts"></tbody></table>
          <p class="small">Cada curva junta los puntos con la misma Ib (±10 %). ${theoryNote(this.ctx.hidden(), "el modelo nominal del transistor con esa Ib, a 25 °C")}</p>
        </div>`
            : ""
        }
      </section>`;
  }

  mount(showTheory: boolean): void {
    const c = this.ctx.bench.circuit;
    this.showTheory = showTheory;
    const $ = (id: string) => this.ctx.root.querySelector<HTMLElement>(`#${id}`)!;
    for (const id of ["notes", "calcV", "calcI", "calcP"]) this.els[id] = $(id);
    $("note").addEventListener("click", () => this.noteReading());
    this.els.calcV.addEventListener("change", () => this.updateCalc());
    this.els.calcI.addEventListener("change", () => this.updateCalc());

    const ivAdd = this.ctx.root.querySelector("#ivAdd");
    const ivIds = ["ivV", "ivI", "ivR", "ivMsg", "ivLegend", "ivChart", "ivPts"];
    for (const id of ivIds) delete this.els[id]; // los del circuito anterior ya no están en la página
    if (ivAdd) {
      for (const id of ivIds) this.els[id] = $(id);
      // con los valores tapados el valor de R no se muestra: hay que medirlo
      const r1 = partsOf(c, "resistor")[0]?.spec.nominal;
      if (r1 && !this.ctx.hidden()) (this.els.ivR as HTMLInputElement).value = String(r1);
      ivAdd.addEventListener("click", () => this.addIvPoint());
    }
    const ocAdd = this.ctx.root.querySelector("#ocAdd");
    const ocIds = ["ocV", "ocI", "ocB", "ocRc", "ocRb", "ocMsg", "ocLegend", "ocChart", "ocPts"];
    for (const id of ocIds) delete this.els[id];
    if (ocAdd) {
      for (const id of ocIds) this.els[id] = $(id);
      // con los valores tapados no se muestran: hay que medirlos
      const nom = (id: string) => partsOf(c, "resistor").find((r) => r.id === id)?.spec.nominal;
      if (!this.ctx.hidden()) {
        (this.els.ocRc as HTMLInputElement).value = String(nom("RC") ?? "");
        (this.els.ocRb as HTMLInputElement).value = String(nom("RB") ?? "");
      }
      ocAdd.addEventListener("click", () => this.addOcPoint());
    }

    this.renderNotes();
    this.renderIv();
    this.renderOc();
  }

  setTheory(on: boolean): void {
    this.showTheory = on;
    this.renderIv();
    this.renderOc();
  }

  noteReading(): void {
    const b = this.ctx.bench;
    const d = b.dmm.display;
    if (!d.on || d.leadAlert) return;
    this.notes.push({
      n: this.noteSeq++,
      qty: QTY[b.dmm.dial],
      text: `${d.text} ${d.unit}${d.acdc === "AC" ? " AC" : ""}`,
      value: d.value,
      baseUnit: d.baseUnit,
      red: b.describeTarget(b.probes.red),
      black: b.describeTarget(b.probes.black),
    });
    this.renderNotes();
  }

  private renderNotes(): void {
    const body = this.els.notes;
    body.innerHTML = this.notes
      .map(
        (n) =>
          `<tr><td>${n.n}</td><td>${n.qty}</td><td class="mono">${n.text}</td><td class="small">${n.red} / ${n.black}</td><td><button class="x" data-del="${n.n}" title="Borrar">×</button></td></tr>`,
      )
      .join("");
    body.querySelectorAll<HTMLButtonElement>("[data-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.notes = this.notes.filter((n) => n.n !== Number(btn.dataset.del));
        this.renderNotes();
      }),
    );
    const opt = (unit: string) =>
      this.notes
        .filter((n) => n.baseUnit === unit && n.value !== null)
        .map((n) => `<option value="${n.n}">#${n.n} · ${n.text}</option>`)
        .join("");
    const sv = this.els.calcV as HTMLSelectElement;
    const si = this.els.calcI as HTMLSelectElement;
    const pv = sv.value;
    const pi = si.value;
    sv.innerHTML = opt("V");
    si.innerHTML = opt("A");
    if ([...sv.options].some((o) => o.value === pv)) sv.value = pv;
    else if (sv.options.length) sv.selectedIndex = sv.options.length - 1;
    if ([...si.options].some((o) => o.value === pi)) si.value = pi;
    else if (si.options.length) si.selectedIndex = si.options.length - 1;
    this.updateCalc();
    this.renderIvSelects();
    this.renderOcSelects();
  }

  /**
   * Opciones de las curvas de salida: Vce (lecturas de tensión), Ic e Ib (de corriente, o V ÷ R). Con
   * anotaciones nuevas se proponen las últimas en el orden de la guía (…, V_RC o Ic, Vce); la de la base
   * se mantiene, porque para una misma curva no se vuelve a medir.
   */
  private renderOcSelects(): void {
    const sv = this.els.ocV as HTMLSelectElement | undefined;
    const si = this.els.ocI as HTMLSelectElement | undefined;
    const sb = this.els.ocB as HTMLSelectElement | undefined;
    if (!sv || !si || !sb) return;
    const volts = this.notes.filter((n) => n.baseUnit === "V" && n.value !== null);
    const amps = this.notes.filter((n) => n.baseUnit === "A" && n.value !== null);
    const grew = this.notes.length > this.ocSeenNotes;
    this.ocSeenNotes = this.notes.length;
    const [pv, pi, pb] = [grew ? "" : sv.value, grew ? "" : si.value, sb.value];
    const cur = (r: string) =>
      amps.map((n) => `<option value="i:${n.n}">#${n.n} · ${n.text}</option>`).join("") + volts.map((n) => `<option value="v:${n.n}">#${n.n} · ${n.text} ÷ ${r}</option>`).join("");
    sv.innerHTML = volts.map((n) => `<option value="${n.n}">#${n.n} · ${n.text}</option>`).join("");
    si.innerHTML = cur("R_C");
    sb.innerHTML = cur("R_B");
    const has = (sel: HTMLSelectElement, v: string) => v !== "" && [...sel.options].some((o) => o.value === v);
    const vce = volts[volts.length - 1];
    const lastA = amps[amps.length - 1];
    const prevV = volts[volts.length - 2];
    if (has(sv, pv)) sv.value = pv;
    else if (vce) sv.value = String(vce.n);
    if (has(si, pi)) si.value = pi;
    else if (lastA && (!prevV || lastA.n > prevV.n)) si.value = `i:${lastA.n}`;
    else if (prevV) si.value = `v:${prevV.n}`;
    // tres tensiones nuevas desde el último punto: V_RB, V_RC y Vce de una curva nueva
    const fresh = volts.filter((n) => n.n > this.ocLastNote);
    if (grew && fresh.length >= 3) sb.value = `v:${fresh[fresh.length - 3].n}`;
    else if (has(sb, pb)) sb.value = pb;
    else if (volts.length >= 3) sb.value = `v:${volts[volts.length - 3].n}`;
  }

  private addOcPoint(): void {
    const val = (id: string) => (this.els[id] as HTMLSelectElement).value;
    const rc = Number((this.els.ocRc as HTMLInputElement).value);
    const rb = Number((this.els.ocRb as HTMLInputElement).value);
    const vNote = this.notes.find((n) => n.n === Number(val("ocV")));
    const current = (sel: string, r: number) => {
      const [kind, num] = sel.split(":");
      const n = this.notes.find((x) => x.n === Number(num));
      return n && n.value !== null ? { n: n.n, byV: kind === "v", amps: kind === "v" ? Math.abs(n.value) / r : Math.abs(n.value) } : null;
    };
    const ic = current(val("ocI"), rc);
    const ib = current(val("ocB"), rb);
    if (!vNote || vNote.value === null || !ic || !ib) {
      this.ocMsg = "Anotá Vce y las corrientes de colector y de base (o las tensiones sobre R_C y R_B) en el cuaderno.";
    } else if ((ic.byV && !(rc > 0)) || (ib.byV && !(rb > 0))) {
      this.ocMsg = "Para calcular I = V / R escribí el valor de la resistencia.";
    } else if (new Set([vNote.n, ic.n, ib.n]).size < 3) {
      this.ocMsg = "Elegí tres lecturas distintas: Vce, la del colector y la de la base.";
    } else if (!ocJoins(this.oc, ib.amps) && ocSeries(this.oc).length >= OC_MAX_SERIES) {
      this.ocMsg = `Las curvas comparan hasta ${OC_MAX_SERIES} corrientes de base: borrá los puntos de alguna.`;
    } else {
      this.oc.push({ id: this.ocSeq++, ib: ib.amps, vce: Math.abs(vNote.value), ic: ic.amps, from: `#${vNote.n}, #${ic.n} y #${ib.n}` });
      this.ocLastNote = this.noteSeq - 1;
      this.ocMsg = "";
    }
    this.renderOc();
  }

  private renderOc(): void {
    if (!this.els.ocChart) return;
    this.els.ocMsg.textContent = this.ocMsg;
    this.els.ocLegend.innerHTML = ocLegend(this.oc);
    const q = [...this.ctx.bench.bjts.values()][0];
    const theory = this.showTheory && q ? (ib: number, vces: readonly number[]) => outputCurve(q.model.spice, ib, vces) : null;
    this.els.ocChart.innerHTML = ocChartSvg(this.oc, theory);
    const body = this.els.ocPts;
    body.innerHTML = this.oc
      .map((p) => `<tr><td class="mono">${formatSI(p.ib, "A", 3)}</td><td class="mono">${formatSI(p.vce, "V", 4)}</td><td class="mono">${formatSI(p.ic, "A", 3)}</td><td class="small">${p.from}</td><td><button class="x" data-ocdel="${p.id}" title="Borrar">×</button></td></tr>`)
      .join("");
    body.querySelectorAll<HTMLButtonElement>("[data-ocdel]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.oc = this.oc.filter((p) => p.id !== Number(btn.dataset.ocdel));
        this.renderOc();
      }),
    );
  }

  /** Opciones de la curva I-V: V del diodo (lecturas de tensión) e I (de corriente, o V_R ÷ R). */
  private renderIvSelects(): void {
    const sv = this.els.ivV as HTMLSelectElement | undefined;
    const si = this.els.ivI as HTMLSelectElement | undefined;
    if (!sv || !si) return;
    const volts = this.notes.filter((n) => n.baseUnit === "V" && n.value !== null);
    const amps = this.notes.filter((n) => n.baseUnit === "A" && n.value !== null);
    // con anotaciones nuevas se proponen las últimas (Vd y después V_R); si no, se respeta lo elegido
    const grew = this.notes.length > this.ivSeenNotes;
    this.ivSeenNotes = this.notes.length;
    const pv = grew ? "" : sv.value;
    const pi = grew ? "" : si.value;
    sv.innerHTML = volts.map((n) => `<option value="${n.n}">#${n.n} · ${n.text}</option>`).join("");
    si.innerHTML =
      amps.map((n) => `<option value="i:${n.n}">#${n.n} · ${n.text}</option>`).join("") +
      volts.map((n) => `<option value="v:${n.n}">#${n.n} · ${n.text} ÷ R</option>`).join("");
    // por defecto: si lo último anotado es una corriente, va directo; si es una tensión, es V_R y la anterior es Vd
    const last = [...amps, ...volts].sort((a, b) => b.n - a.n)[0];
    const lastIsAmp = last?.baseUnit === "A";
    const vd = lastIsAmp ? volts[volts.length - 1] : volts[volts.length - 2] ?? volts[volts.length - 1];
    if ([...sv.options].some((o) => o.value === pv)) sv.value = pv;
    else if (vd) sv.value = String(vd.n);
    if ([...si.options].some((o) => o.value === pi)) si.value = pi;
    else if (last) si.value = `${lastIsAmp ? "i" : "v"}:${last.n}`;
  }

  private addIvPoint(): void {
    const sv = this.els.ivV as HTMLSelectElement;
    const si = this.els.ivI as HTMLSelectElement;
    const vNote = this.notes.find((n) => n.n === Number(sv.value));
    const [kind, num] = si.value.split(":");
    const iNote = this.notes.find((n) => n.n === Number(num));
    const R = Number((this.els.ivR as HTMLInputElement).value);
    const diode = [...this.ctx.bench.diodes.values()][0];
    if (!vNote || vNote.value === null || !iNote || iNote.value === null || !diode) {
      this.ivMsg = "Anotá la tensión del diodo y la corriente (o la tensión sobre R) en el cuaderno.";
    } else if (kind === "v" && !(R > 0)) {
      this.ivMsg = "Para calcular I = V_R / R escribí el valor de R.";
    } else if (kind === "v" && vNote.n === iNote.n) {
      this.ivMsg = "Elegí dos lecturas distintas: la del diodo y la de la resistencia.";
    } else if (!ivSeries(this.iv).some((s) => s.type === diode.type) && ivSeries(this.iv).length >= IV_MAX_SERIES) {
      this.ivMsg = `La curva compara hasta ${IV_MAX_SERIES} componentes: borrá los puntos de alguno.`;
    } else {
      const i = kind === "v" ? Math.abs(iNote.value) / R : Math.abs(iNote.value);
      this.iv.push({ id: this.ivSeq++, type: diode.type, v: vNote.value, i, from: `#${vNote.n} y #${iNote.n}` });
      this.ivMsg = "";
    }
    this.renderIv();
  }

  private renderIv(): void {
    if (!this.els.ivChart) return;
    this.els.ivMsg.textContent = this.ivMsg;
    this.els.ivLegend.innerHTML = ivLegend(this.iv);
    this.els.ivChart.innerHTML = ivChartSvg(this.iv, this.showTheory);
    const body = this.els.ivPts;
    body.innerHTML = this.iv
      .map((p) => `<tr><td>${DIODE_LABEL[p.type]}</td><td class="mono">${formatSI(p.v, "V", 4)}</td><td class="mono">${formatSI(p.i, "A", 3)}</td><td class="small">${p.from}</td><td><button class="x" data-ivdel="${p.id}" title="Borrar">×</button></td></tr>`)
      .join("");
    body.querySelectorAll<HTMLButtonElement>("[data-ivdel]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.iv = this.iv.filter((p) => p.id !== Number(btn.dataset.ivdel));
        this.renderIv();
      }),
    );
  }

  private updateCalc(): void {
    const v = this.notes.find((n) => n.n === Number((this.els.calcV as HTMLSelectElement).value));
    const i = this.notes.find((n) => n.n === Number((this.els.calcI as HTMLSelectElement).value));
    if (!v || !i || v.value === null || i.value === null) {
      this.els.calcP.textContent = "Anotá una tensión y una corriente.";
      return;
    }
    const p = v.value * i.value;
    const r = i.value !== 0 ? v.value / i.value : Infinity;
    // propagación de la incertidumbre según la especificación de los rangos (aprox.)
    const relV = 0.005 + 2 * 0.001 / Math.max(1e-9, Math.abs(v.value));
    const relI = 0.008 + 3 * 1e-5 / Math.max(1e-9, Math.abs(i.value));
    this.els.calcP.innerHTML = `
      <div><b>P = ${formatSI(Math.abs(p), "W", 4)}</b> <span class="muted">(±${((relV + relI) * 100).toFixed(1)} % aprox. por exactitud del instrumento)</span></div>
      <div class="muted">R = V / I = ${formatSI(Math.abs(r), "Ω", 4)}</div>`;
  }
}
