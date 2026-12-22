import { WAVES, WAVE_LABEL, formatFreq, type Wave } from "../../sim/fgen";
import { formatSI } from "../../sim/resistor";
import { setPressed } from "../a11y";
import type { PanelCtx } from "./ctx";

export class GenCard {
  private els: Record<string, HTMLElement> = {};

  constructor(private readonly ctx: PanelCtx) {}

  // ---------------------------------------------------------------- generador

  html(): string {
    return `
      <section>
        <h2>Generador de funciones</h2>
        <div class="readout gen" id="genReadout">—</div>
        <div class="seg wave" id="genWave" aria-label="Forma de onda">${WAVES.map((w) => `<button data-wave="${w}">${WAVE_LABEL[w]}</button>`).join("")}</div>
        <div class="row three">
          <label>Frecuencia <input id="genFreq" type="number" min="0.1" max="20000" step="any"> Hz</label>
          <label>Amplitud <input id="genVpp" type="number" min="0.002" max="20" step="0.1"> Vpp</label>
          <label>Offset <input id="genOff" type="number" min="-10" max="10" step="0.1"> V</label>
        </div>
        <button id="genOutput" class="output">OUTPUT</button>
        ${
          this.ctx.inFree()
            ? `<div class="row probes">
          <button data-genclip="pos" class="probe red">Tomar pinza roja</button>
          <button data-genclip="neg" class="probe black">Tomar pinza negra</button>
        </div>
        <div class="row small" id="genClipWhere"></div>`
            : ""
        }
        <p class="small muted">Salida de 50 Ω; la amplitud es la de circuito abierto. La masa del BNC va a la tierra del enchufe, igual que la del osciloscopio.</p>
      </section>`;
  }

  mount(): void {
    const r = this.ctx.root;
    for (const id of ["genReadout", "genFreq", "genVpp", "genOff", "genOutput", "genClipWhere"]) {
      const el = r.querySelector<HTMLElement>(`#${id}`);
      if (el) this.els[id] = el;
      else delete this.els[id];
    }
    if (!this.els.genOutput) return;
    r.querySelectorAll<HTMLButtonElement>("[data-wave]").forEach((b) => b.addEventListener("click", () => this.ctx.act.setGen({ wave: b.dataset.wave as Wave })));
    const num = (id: string, key: "freq" | "vpp" | "offset") =>
      this.els[id].addEventListener("change", () => {
        const v = Number((this.els[id] as HTMLInputElement).value);
        if (isFinite(v)) this.ctx.act.setGen({ [key]: v });
      });
    num("genFreq", "freq");
    num("genVpp", "vpp");
    num("genOff", "offset");
    this.els.genOutput.addEventListener("click", () => this.ctx.act.setGen({ output: !this.ctx.bench.gen.output }));
    r.querySelectorAll<HTMLButtonElement>("[data-genclip]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.ctx.act.pickGenClip(btn.dataset.genclip as "pos");
        // si la pinza estaba clavada el panel se rearmó sin ella: el foco vuelve al botón nuevo
        r.querySelector<HTMLElement>(`[data-genclip="${btn.dataset.genclip}"]`)?.focus();
      }),
    );
  }

  update(): void {
    const b = this.ctx.bench;
    if (this.els.genClipWhere) {
      const clip = (hole?: string) => (hole ? b.describeTarget({ kind: "hole", hole }) : "sin colocar");
      const where = `<span class="dot red"></span> pinza roja: ${clip(b.circuit.gen?.pos)} &nbsp; <span class="dot black"></span> pinza negra: ${clip(b.circuit.gen?.neg)}`;
      if (this.els.genClipWhere.dataset.k !== where) {
        this.els.genClipWhere.dataset.k = where;
        this.els.genClipWhere.innerHTML = where;
      }
    }
    if (this.els.genOutput) {
      const g = b.gen;
      this.els.genReadout.innerHTML = `<span class="w">${WAVE_LABEL[g.wave]}</span> <span class="mono f">${formatFreq(g.freq)}</span> <span class="mono">${formatSI(g.vpp, "Vpp", 3)}</span> <small>offset ${formatSI(g.offset, "V", 3)}</small>`;
      this.ctx.root.querySelectorAll<HTMLElement>("[data-wave]").forEach((el) => el.classList.toggle("on", el.dataset.wave === g.wave));
      for (const [id, val] of [
        ["genFreq", String(g.freq)],
        ["genVpp", String(g.vpp)],
        ["genOff", String(g.offset)],
      ] as const) {
        const inp = this.els[id] as HTMLInputElement;
        if (document.activeElement !== inp && inp.value !== val) inp.value = val;
      }
      this.els.genOutput.classList.toggle("on", g.output);
      this.els.genOutput.textContent = g.output ? "OUTPUT: ENCENDIDA" : "OUTPUT: APAGADA";
      setPressed(this.els.genOutput, g.output);
    }
  }
}
