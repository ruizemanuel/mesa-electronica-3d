import type { Bench } from "../sim/bench";
import { bodePoint, bodeSlope, bodeTheory, logSpace, type BodePoint } from "../sim/bode";
import { parseAnswer, type Unit } from "../sim/exercise";
import { formatFreq } from "../sim/fgen";
import { bodeChartSvg } from "./bode";
import { theoryNote } from "./theorynote";

type Pt = BodePoint & { id: number };

const comma = (x: number, dec: number) => x.toFixed(dec).replace(".", ",").replace("-", "−");

/**
 * Tarjeta «Diagrama de Bode» del cuaderno: el alumno anota la frecuencia, el Vpp de CH1 y de CH2 y la
 * fase (o los toma de las mediciones del osciloscopio), y ve sus puntos en dB y grados. Con «Ver valores
 * teóricos» se agrega la curva del análisis AC con los valores nominales. Los puntos sobreviven a los
 * re-render del panel y se borran al cambiar de ejercicio.
 */
export class BodeCard {
  private pts: Pt[] = [];
  private seq = 1;
  private msg = "";
  private theory = false;
  private el: HTMLElement | null = null;

  constructor(private readonly bench: Bench) {}

  reset(): void {
    this.pts = [];
    this.msg = "";
  }

  html(hidden: boolean): string {
    const field = (id: string, label: string, unit: string, hint: string) =>
      `<label>${label} <span class="bd-field"><input id="${id}" type="text" inputmode="decimal" autocomplete="off" placeholder="${hint}"><span class="u">${unit}</span></span></label>`;
    return `<div class="calc bode" id="bode">
          <h3>Diagrama de Bode</h3>
          <p class="small">Con el generador en senoidal, a cada frecuencia anotá el Vpp de la entrada (CH1), el de la salida (CH2) y la fase de CH2 respecto de CH1.</p>
          <div class="iv-pick bd-in">
            ${field("bdF", "Frecuencia", "Hz", "1000")}
            ${field("bdPh", "Fase", "°", "−45")}
            ${field("bdV1", "Vpp CH1", "V", "3,7")}
            ${field("bdV2", "Vpp CH2", "V", "2,6")}
          </div>
          <div class="row buttons bd-btns"><button id="bdTake" class="ghost">Tomar del osciloscopio</button><button id="bdAdd" class="primary">Agregar punto</button></div>
          <div class="small" id="bdMsg" role="status"></div>
          <div class="iv-chart" id="bdChart"></div>
          <table class="notes"><thead><tr><th>f</th><th>Ganancia</th><th>Fase</th><th>Pendiente</th><th></th></tr></thead><tbody id="bdPts"></tbody></table>
          <p class="small">La pendiente es la del tramo desde el punto anterior, en dB por década. ${theoryNote(hidden, "la del filtro con los valores nominales")}</p>
        </div>`;
  }

  /** Engancha la tarjeta recién armada por el panel (o nada si el circuito no la tiene). */
  mount(el: HTMLElement | null, theory: boolean): void {
    this.el = el;
    this.theory = theory;
    if (!el) return;
    el.querySelector("#bdTake")!.addEventListener("click", () => this.take());
    el.querySelector("#bdAdd")!.addEventListener("click", () => this.add());
    el.querySelectorAll<HTMLInputElement>(".bd-in input").forEach((inp) =>
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.add();
        e.stopPropagation(); // que el Espacio o las letras no disparen los atajos de la mesa
      }),
    );
    this.draw();
  }

  setTheory(on: boolean): void {
    this.theory = on;
    this.draw();
  }

  private input(id: string): HTMLInputElement {
    return this.el!.querySelector<HTMLInputElement>(`#${id}`)!;
  }

  /** Copia a los campos lo que muestra el osciloscopio: la frecuencia del generador, los Vpp y la fase. */
  private take(): void {
    const b = this.bench;
    const [m1, m2] = b.scope.measures;
    if (!b.gen.output || !m1 || !m2) {
      this.msg = "Prendé la salida del generador y los dos canales del osciloscopio: hacen falta las dos señales en pantalla.";
      return this.draw();
    }
    this.input("bdF").value = comma(b.gen.freq, b.gen.freq < 10 ? 2 : 0);
    this.input("bdV1").value = comma(m1.vpp, m1.vpp < 1 ? 3 : 2);
    this.input("bdV2").value = comma(m2.vpp, m2.vpp < 1 ? 3 : 2);
    this.input("bdPh").value = b.scope.phase === null ? "" : comma(b.scope.phase, 1);
    const warn: string[] = [];
    if (b.gen.wave !== "sine") warn.push("el Bode se mide con una senoidal: con otra forma de onda el Vpp mezcla armónicos");
    for (const [c, m] of [m1, m2].entries()) if (m.clipped) warn.push(`la señal de CH${c + 1} se sale de la pantalla: subí VOLTS/DIV o apretá AUTOSET`);
    if (b.scope.phase === null) warn.push("el osciloscopio no puede medir la fase: hacen falta por lo menos dos períodos de cada canal en pantalla");
    this.msg = warn.length ? `Ojo: ${warn.join("; ")}.` : "Revisá los valores y agregá el punto.";
    this.draw();
  }

  private add(): void {
    const read = (id: string, unit: Unit, what: string): number | string => {
      const p = parseAnswer(this.input(id).value, unit);
      return "value" in p ? p.value : `${what}: ${p.error}`;
    };
    const f = read("bdF", "Hz", "Frecuencia");
    const v1 = read("bdV1", "V", "Vpp CH1");
    const v2 = read("bdV2", "V", "Vpp CH2");
    const phText = this.input("bdPh").value.trim();
    const ph = phText ? read("bdPh", "°", "Fase") : null;
    const err = [f, v1, v2, ph].find((x): x is string => typeof x === "string");
    if (err) this.msg = err;
    else if ((f as number) <= 0 || (v1 as number) <= 0 || (v2 as number) <= 0) this.msg = "La frecuencia y los dos Vpp tienen que ser mayores que cero.";
    else if (ph !== null && Math.abs(ph as number) > 180) this.msg = "La fase va entre −180° y 180°.";
    else {
      const p = bodePoint(f as number, v1 as number, v2 as number, ph as number | null);
      const same = this.pts.findIndex((q) => Math.abs(q.f / p.f - 1) < 1e-6);
      if (same >= 0) this.pts[same] = { ...p, id: this.pts[same].id };
      else this.pts.push({ ...p, id: this.seq++ });
      this.msg = same >= 0 ? `Reemplacé el punto de ${formatFreq(p.f)}.` : "";
      for (const id of ["bdF", "bdV1", "bdV2", "bdPh"]) this.input(id).value = "";
    }
    this.draw();
  }

  private draw(): void {
    const el = this.el;
    if (!el) return;
    el.querySelector("#bdMsg")!.textContent = this.msg;
    const pts = [...this.pts].sort((a, b) => a.f - b.f);
    let theory: BodePoint[] | null = null;
    if (this.theory) {
      const lo = 10 ** Math.floor(Math.log10(Math.min(100, ...pts.map((p) => p.f))));
      const hi = Math.max(20000, ...pts.map((p) => p.f));
      theory = bodeTheory(this.bench, logSpace(lo, hi, 61));
    }
    el.querySelector("#bdChart")!.innerHTML = bodeChartSvg(pts, theory);
    const body = el.querySelector<HTMLElement>("#bdPts")!;
    body.innerHTML = pts
      .map((p, i) => {
        const s = i > 0 ? bodeSlope(pts[i - 1], p) : null;
        return `<tr><td class="mono">${formatFreq(p.f)}</td><td class="mono">${comma(p.db, 1)} dB</td><td class="mono">${p.deg === null ? "—" : `${comma(p.deg, 1)}°`}</td><td class="mono">${s === null ? "" : `${comma(s, 1)} dB/déc`}</td><td><button class="x" data-bddel="${p.id}" title="Borrar" aria-label="Borrar el punto de ${formatFreq(p.f)}">×</button></td></tr>`;
      })
      .join("");
    body.querySelectorAll<HTMLButtonElement>("[data-bddel]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.pts = this.pts.filter((p) => p.id !== Number(btn.dataset.bddel));
        this.msg = "";
        this.draw();
      }),
    );
  }
}
