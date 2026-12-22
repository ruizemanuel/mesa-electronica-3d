import { BJT_MODELS, BJT_TYPES, type BjtType } from "../../sim/bjt";
import { CAP_VALUES, formatCap, kindOf } from "../../sim/capacitor";
import { partsOf, type CapacitorDef, type DiodeDef } from "../../sim/circuits";
import { DIODE_TYPES, type DiodeType } from "../../sim/diode";
import { POT_VALUES } from "../../sim/pot";
import { POWER_LABEL, colorBands, eSeriesValues, formatSI, techOf, type PowerRating, type ResistorSpec } from "../../sim/resistor";
import { setPressed } from "../a11y";
import { jumpersHtml, removeButtonHtml } from "../freepanel";
import { diodeLabel, diodeOptionLabel } from "../ivcurve";
import { h, type PanelCtx } from "./ctx";

const pinout = (t: BjtType) => BJT_MODELS[t].pinout.map((x) => x.toUpperCase()).join("-");
const pct = (pos: number) => `${(Math.round(pos * 1000) / 10).toFixed(1).replace(".", ",")} %`;
const POWERS: PowerRating[] = [0.25, 0.5, 1, 2];

export class PartsList {
  private els: Record<string, HTMLElement> = {};
  private selectedPart: string | null = null;

  constructor(private readonly ctx: PanelCtx) {}

  html(): string {
    return `
      <section>
        <h2>Componentes</h2>
        <div id="resistors"></div>
        <div id="diodes"></div>
        <div id="caps"></div>
        <div id="bjts"></div>
        <div id="pots"></div>
        <h3>Puentes <small>(quitá uno para abrir el circuito y medir corriente en serie)</small></h3>
        <div class="jumpers" id="jumpers">${jumpersHtml(this.ctx.bench.circuit.jumpers, this.ctx.inFree())}</div>
      </section>`;
  }

  mount(): void {
    const r = this.ctx.root;
    for (const id of ["resistors", "diodes", "caps", "bjts", "pots"]) this.els[id] = r.querySelector<HTMLElement>(`#${id}`)!;
    r.querySelectorAll<HTMLButtonElement>("[data-jumper]").forEach((btn) => btn.addEventListener("click", () => this.ctx.act.toggleJumper(btn.dataset.jumper!)));
    r.querySelectorAll<HTMLElement>("[data-jrow]").forEach((row) => this.bindRemove(row, row.dataset.jrow!));
    this.renderResistors();
    this.renderDiodes();
    this.renderCaps();
    this.renderBjts();
    this.renderPots();
  }

  // ---------------------------------------------------------------- transistores y potenciómetros

  private renderBjts(): void {
    const wrap = this.els.bjts;
    wrap.innerHTML = "";
    for (const q of partsOf(this.ctx.bench.circuit, "bjt")) {
      const part = this.ctx.bench.bjts.get(q.id)!;
      const row = h("div", { class: "part bjt", "data-qid": q.id });
      const holes = this.ctx.bench.bjtHoles(q);
      const where = `<span class="small">C ${holes.c} · B ${holes.b} · E ${holes.e}</span>`;
      if (this.ctx.hidden()) {
        row.innerHTML = `
        <div class="rhead"><b>${q.id}</b><span class="qsym" title="NPN TO-92"></span><span class="small">${part.model.name} · NPN</span><span class="rstate" data-state></span></div>
        <div class="rinfo">${where}<span><button class="ghost small" data-flip>Dar vuelta</button> <button class="ghost small" data-replace hidden>Reemplazar</button></span></div>
        <div class="rinfo"><span data-temp></span></div>`;
      } else {
        row.innerHTML = `
        <div class="rhead"><b>${q.id}</b><span class="qsym" title="NPN TO-92"></span>${where}<span class="rstate" data-state></span></div>
        <div class="dctl">
          <select data-k="type" aria-label="Tipo de ${q.id}">${BJT_TYPES.map((t) => `<option value="${t}" ${t === part.type ? "selected" : ""}>${t} · NPN · patas ${pinout(t)}</option>`).join("")}</select>
          <button class="ghost small" data-flip>Dar vuelta</button>
        </div>
        <div class="rinfo"><span data-temp></span><span><button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(q.id)}</span></div>`;
        row.querySelector("select")!.addEventListener("change", (e) => {
          this.ctx.act.setBjt(q.id, (e.target as HTMLSelectElement).value as BjtType);
          this.renderBjts();
        });
      }
      row.querySelector("[data-flip]")!.addEventListener("click", () => {
        this.ctx.act.flipBjt(q.id);
        this.renderBjts(); // los agujeros del renglón cambiaron
        wrap.querySelector<HTMLElement>(`[data-qid="${q.id}"] [data-flip]`)?.focus();
      });
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceBjt(q.id));
      this.bindRemove(row, q.id);
      if (q.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderPots(): void {
    const wrap = this.els.pots;
    wrap.innerHTML = "";
    for (const p of partsOf(this.ctx.bench.circuit, "pot")) {
      const part = this.ctx.bench.pots.get(p.id)!;
      const row = h("div", { class: "part pot", "data-pid": p.id });
      const value = this.ctx.hidden()
        ? `<span class="tape">valor tapado</span>`
        : `<select data-k="nominal" aria-label="Valor de ${p.id}">${POT_VALUES.map((v) => `<option value="${v}" ${v === part.nominal ? "selected" : ""}>${formatSI(v, "Ω")} lineal</option>`).join("")}</select>`;
      row.innerHTML = `
        <div class="rhead"><b>${p.id}</b><span class="psym" title="Potenciómetro"></span><span class="small">extremos ${p.legs.a} y ${p.legs.b} · cursor ${p.legs.w}</span></div>
        <div class="dctl">${value}${this.ctx.hidden() ? "" : `<span><button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(p.id)}</span>`}</div>
        <label class="potctl"><span>Cursor</span><input type="range" min="0" max="100" step="0.1" value="${(Math.round(part.pos * 1000) / 10).toFixed(1)}" data-pos aria-label="Cursor de ${p.id}: 0 % junto a ${p.legs.a}, 100 % junto a ${p.legs.b}"><span class="mono" data-pct>${pct(part.pos)}</span></label>`;
      row.querySelector("select")?.addEventListener("change", (e) => {
        this.ctx.act.setPotNominal(p.id, Number((e.target as HTMLSelectElement).value));
        this.renderPots();
      });
      row.querySelector("[data-replace]")?.addEventListener("click", () => this.ctx.act.setPotNominal(p.id));
      this.bindRemove(row, p.id);
      const inp = row.querySelector<HTMLInputElement>("[data-pos]")!;
      inp.addEventListener("input", () => {
        this.ctx.act.setPot(p.id, inp.valueAsNumber / 100);
        row.querySelector<HTMLElement>("[data-pct]")!.textContent = pct(inp.valueAsNumber / 100);
      });
      if (p.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  // ---------------------------------------------------------------- capacitores

  private renderCaps(): void {
    const wrap = this.els.caps;
    wrap.innerHTML = "";
    for (const c of partsOf(this.ctx.bench.circuit, "capacitor")) {
      const part = this.ctx.bench.caps.get(c.id)!;
      const row = h("div", { class: "part cap", "data-cid": c.id });
      if (this.ctx.hidden()) {
        row.innerHTML = `
        <div class="rhead"><b>${c.id}</b><span class="csym ${part.polarized ? "elec" : ""}"></span><span class="tape">${part.polarized ? "electrolítico" : "cerámico"} · valor tapado</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span class="small" data-where></span><span>${part.polarized ? `<button class="ghost small" data-flip>Dar vuelta</button> ` : ""}<button class="ghost small" data-dis title="Un corto con el destornillador">Descargar</button> <button class="ghost small" data-replace hidden>Reemplazar</button></span></div>
        <div class="rinfo"><span data-temp></span></div>`;
        row.querySelector("[data-flip]")?.addEventListener("click", () => this.ctx.act.flipCap(c.id));
        row.querySelector("[data-dis]")!.addEventListener("click", () => this.ctx.act.dischargeCap(c.id));
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceCap(c.id));
        if (c.id === this.selectedPart) row.classList.add("selected");
        wrap.appendChild(row);
        continue;
      }
      row.innerHTML = `
        <div class="rhead"><b>${c.id}</b><span class="csym ${part.polarized ? "elec" : ""}" title="${part.polarized ? "Electrolítico" : "Cerámico"}"></span><span class="small" data-where></span><span class="rstate" data-state></span></div>
        <div class="dctl">
          <select data-k="nominal">${CAP_VALUES.map((v) => `<option value="${v}" ${Math.abs(v - part.nominal) < v * 1e-6 ? "selected" : ""}>${formatCap(v)} · ${kindOf(v) === "ceramico" ? "cerámico" : "electrolítico"}</option>`).join("")}</select>
          ${part.polarized ? `<button class="ghost small" data-flip>Dar vuelta</button>` : ""}
        </div>
        <div class="rinfo"><span data-temp></span><span><button class="ghost small" data-dis title="Un corto con el destornillador">Descargar</button> <button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(c.id)}</span></div>`;
      row.querySelector("select")!.addEventListener("change", (e) => {
        this.ctx.act.setCap(c.id, Number((e.target as HTMLSelectElement).value));
        this.renderCaps();
      });
      row.querySelector("[data-flip]")?.addEventListener("click", () => this.ctx.act.flipCap(c.id));
      row.querySelector("[data-dis]")!.addEventListener("click", () => this.ctx.act.dischargeCap(c.id));
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceCap(c.id));
      this.bindRemove(row, c.id);
      if (c.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderDiodes(): void {
    const wrap = this.els.diodes;
    wrap.innerHTML = "";
    for (const d of partsOf(this.ctx.bench.circuit, "diode")) {
      const part = this.ctx.bench.diodes.get(d.id)!;
      const m = part.model;
      const row = h("div", { class: "part diode", "data-did": d.id });
      if (this.ctx.hidden()) {
        row.innerHTML = `
        <div class="rhead"><b>${d.id}</b><span class="dsym${m.led ? " led" : ""}" style="--c:${m.light ?? "#1b1b1d"}" title="${diodeLabel(part.type, true)}"></span><span class="small">${diodeLabel(part.type, true)}</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span class="small" data-where></span><span><button class="ghost small" data-flip>Dar vuelta</button> <button class="ghost small" data-replace hidden>Reemplazar</button></span></div>
        <div class="rinfo"><span data-temp></span></div>`;
        row.querySelector("[data-flip]")!.addEventListener("click", () => this.ctx.act.flipDiode(d.id));
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceDiode(d.id));
        if (d.id === this.selectedPart) row.classList.add("selected");
        wrap.appendChild(row);
        continue;
      }
      row.innerHTML = `
        <div class="rhead"><b>${d.id}</b><span class="dsym${m.led ? " led" : ""}" style="--c:${m.light ?? "#1b1b1d"}" title="${m.name}"></span><span class="small" data-where></span><span class="rstate" data-state></span></div>
        <div class="dctl">
          <select data-k="type">${DIODE_TYPES.map((t) => `<option value="${t}" ${t === part.type ? "selected" : ""}>${diodeOptionLabel(t)}</option>`).join("")}</select>
          <button class="ghost small" data-flip>Dar vuelta</button>
        </div>
        <div class="rinfo"><span data-temp></span><span><button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(d.id)}</span></div>`;
      row.querySelector("select")!.addEventListener("change", (e) => {
        this.ctx.act.setDiode(d.id, (e.target as HTMLSelectElement).value as DiodeType);
        this.renderDiodes();
      });
      row.querySelector("[data-flip]")!.addEventListener("click", () => this.ctx.act.flipDiode(d.id));
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceDiode(d.id));
      this.bindRemove(row, d.id);
      if (d.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderResistors(): void {
    const values = eSeriesValues(10, 1e7);
    const wrap = this.els.resistors;
    wrap.innerHTML = "";
    for (const r of partsOf(this.ctx.bench.circuit, "resistor")) {
      const part = this.ctx.bench.parts.get(r.id)!;
      const s = part.spec;
      const row = h("div", { class: "resistor", "data-id": r.id });
      if (this.ctx.hidden()) {
        row.innerHTML = `
        <div class="rhead"><b>${r.id}</b><span class="tape">valor tapado con cinta</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span data-temp></span><button class="ghost small" data-replace hidden>Reemplazar</button></div>`;
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceResistor(r.id));
        if (r.id === this.selectedPart) row.classList.add("selected");
        wrap.appendChild(row);
        continue;
      }
      const bands = colorBands(s.nominal, s.tolerance)
        .map((b) => `<i style="background:${b.hex}" title="${b.name}"></i>`)
        .join("");
      row.innerHTML = `
        <div class="rhead"><b>${r.id}</b><span class="bands ${s.tolerance === 0.01 ? "metal" : ""}">${bands}</span><span class="rstate" data-state></span></div>
        <div class="rctl">
          <select data-k="nominal">${values.map((v) => `<option value="${v}" ${v === s.nominal ? "selected" : ""}>${formatSI(v, "Ω")}</option>`).join("")}</select>
          <select data-k="tolerance"><option value="0.05" ${s.tolerance === 0.05 ? "selected" : ""}>±5 % carbón</option><option value="0.01" ${s.tolerance === 0.01 ? "selected" : ""}>±1 % metal film</option></select>
          <select data-k="power">${POWERS.map((p) => `<option value="${p}" ${p === s.power ? "selected" : ""}>${POWER_LABEL[p]}</option>`).join("")}</select>
        </div>
        <div class="rinfo"><span data-temp></span><span><button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(r.id)}</span></div>`;
      const read = (): ResistorSpec => ({
        nominal: Number((row.querySelector('[data-k="nominal"]') as HTMLSelectElement).value),
        tolerance: Number((row.querySelector('[data-k="tolerance"]') as HTMLSelectElement).value) as 0.05 | 0.01,
        power: Number((row.querySelector('[data-k="power"]') as HTMLSelectElement).value) as PowerRating,
      });
      row.querySelectorAll("select").forEach((sel) =>
        sel.addEventListener("change", () => {
          this.ctx.act.setResistor(r.id, read());
          this.renderResistors();
        }),
      );
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.ctx.act.replaceResistor(r.id));
      this.bindRemove(row, r.id);
      if (r.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  /** En el Armado libre cada pieza se puede sacar desde el panel (también sin mouse): el botón «Quitar», con un espacio antes. */
  private removeBtn(id: string): string {
    return this.ctx.inFree() ? removeButtonHtml(id) : "";
  }
  private bindRemove(row: HTMLElement, id: string): void {
    row.querySelector<HTMLButtonElement>("[data-remove]")?.addEventListener("click", (e) => {
      const all = [...this.ctx.root.querySelectorAll<HTMLElement>("[data-remove]")];
      const at = all.indexOf(e.currentTarget as HTMLElement);
      this.ctx.act.removePart(id);
      // el panel se rearmó sin esa pieza: el foco pasa a la que quedó en su lugar (o, sin piezas, a «Deshacer»)
      const rest = this.ctx.root.querySelectorAll<HTMLElement>("[data-remove]");
      (rest[Math.min(at, rest.length - 1)] ?? this.ctx.root.querySelector<HTMLElement>("#freeUndo"))?.focus();
    });
  }

  /** Resalta un componente en el panel. */
  selectPart(id: string): void {
    this.selectedPart = id;
    this.renderResistors();
    this.renderDiodes();
    this.renderCaps();
    this.renderBjts();
    this.renderPots();
    this.ctx.root
      .querySelector(`.resistor[data-id="${id}"], .diode[data-did="${id}"], .cap[data-cid="${id}"], .bjt[data-qid="${id}"], .pot[data-pid="${id}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  update(showTruth: boolean): void {
    const b = this.ctx.bench;
    const hidden = this.ctx.hidden();
    this.ctx.root.querySelectorAll<HTMLButtonElement>("[data-jumper]").forEach((btn) => {
      const present = !!b.jumperPresent.get(btn.dataset.jumper!);
      btn.classList.toggle("off", !present);
      setPressed(btn, present);
    });

    this.ctx.root.querySelectorAll<HTMLElement>(".resistor").forEach((row) => {
      const part = b.parts.get(row.dataset.id!)!;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      const label = part.state === "quemado" ? "QUEMADO" : part.state === "humo" ? "¡HUMO!" : part.drift > 1.001 ? "dañado" : part.tempC > 80 ? "caliente" : "ok";
      st.textContent = label;
      st.className = `rstate ${part.state === "ok" && part.drift <= 1.001 ? (part.tempC > 80 ? "warm" : "ok") : "bad"}`;
      // la potencia disipada solo se muestra con la solución visible (es lo que hay que medir)
      const p = b.power.get(part.id) ?? 0;
      const extra = showTruth ? ` · disipa ${formatSI(p, "W", 3)} de ${POWER_LABEL[part.spec.power]}` : ` · máx. ${POWER_LABEL[part.spec.power]}`;
      // en un ejercicio no se muestra la temperatura: con ella se despeja la potencia
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? `${techOf(part.spec) === "metal" ? "metal film" : "carbón"} · máx. ${POWER_LABEL[part.spec.power]}` : `${part.tempC.toFixed(0)} °C${extra}`;
      const repR = row.querySelector<HTMLElement>("[data-replace]");
      if (repR && hidden) repR.hidden = part.state === "ok" && part.drift <= 1.001;
    });
    this.ctx.root.querySelectorAll<HTMLElement>(".diode").forEach((row) => {
      const part = b.diodes.get(row.dataset.did!);
      if (!part) return;
      const def = b.circuit.parts.find((d): d is DiodeDef => d.kind === "diode" && d.id === part.id)!;
      const holes = b.diodeHoles(def);
      const m = part.model;
      row.querySelector<HTMLElement>("[data-where]")!.textContent = `${m.led ? "ánodo (pata larga)" : "ánodo"} ${holes.a} · cátodo ${holes.k}`;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      const lit = m.led && part.brightness > 0.02;
      st.textContent = part.state === "quemado" ? "QUEMADO" : part.tempC > m.tjMax ? "¡MUY CALIENTE!" : part.reversed ? "al revés" : lit ? "encendido" : "ok";
      st.className = `rstate ${part.state === "quemado" || part.tempC > m.tjMax ? "bad" : part.tempC > m.tjMax * 0.7 || part.reversed ? "warm" : "ok"}`;
      const extra = showTruth ? ` · ${formatSI(part.current, "A", 3)} · ${formatSI(part.power, "W", 3)}` : "";
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? `máx. ${formatSI(m.ifMax, "A")}` : `${part.tempC.toFixed(0)} °C · máx. ${formatSI(m.ifMax, "A")}${extra}`;
      const repD = row.querySelector<HTMLElement>("[data-replace]");
      if (repD && hidden) repD.hidden = part.state !== "quemado";
    });
    this.ctx.root.querySelectorAll<HTMLElement>(".cap").forEach((row) => {
      const part = b.caps.get(row.dataset.cid!);
      if (!part) return;
      const def = b.circuit.parts.find((c): c is CapacitorDef => c.kind === "capacitor" && c.id === part.id)!;
      const holes = b.capHoles(def);
      row.querySelector<HTMLElement>("[data-where]")!.textContent = part.polarized ? `+ en ${holes.p} · − en ${holes.n}` : `entre ${def.legs.a} y ${def.legs.b}`;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      st.textContent = part.state === "inflado" ? "INFLADO" : part.tempC > 85 ? "¡MUY CALIENTE!" : part.tempC > 45 ? "caliente" : part.reversed ? "al revés" : "ok";
      st.className = `rstate ${part.state === "inflado" || part.tempC > 85 ? "bad" : part.tempC > 45 || part.reversed ? "warm" : "ok"}`;
      const extra = showTruth ? ` · ${formatCap(part.farads)} reales · ${formatSI(part.volts, "V", 3)}` : "";
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? "" : `${part.tempC.toFixed(0)} °C · ${part.polarized ? `máx. ${part.model.vMax} V` : "50 V"}${extra}`;
      const repC = row.querySelector<HTMLElement>("[data-replace]");
      if (repC && hidden) repC.hidden = part.state !== "inflado";
    });
    this.ctx.root.querySelectorAll<HTMLElement>(".bjt").forEach((row) => {
      const part = b.bjts.get(row.dataset.qid!);
      if (!part) return;
      const m = part.model;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      const hot = part.tempC > m.tjMax;
      st.textContent = part.state === "quemado" ? "QUEMADO" : hot ? "¡MUY CALIENTE!" : part.tempC > 70 ? "caliente" : hidden ? "ok" : Math.abs(part.ic) < 1e-6 ? "en corte" : "conduce";
      st.className = `rstate ${part.state === "quemado" || hot ? "bad" : part.tempC > 70 ? "warm" : "ok"}`;
      const rating = `máx. ${formatSI(m.icMax, "A")} · ${m.vceo} V · ${formatSI(m.pd, "W")}`;
      const extra = showTruth ? ` · Ic ${formatSI(part.ic, "A", 3)} · Ib ${formatSI(part.ib, "A", 3)} · ${formatSI(part.power, "W", 3)}` : "";
      // en un ejercicio no se muestra la temperatura: con ella se despeja la potencia
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? rating : `${part.tempC.toFixed(0)} °C · ${rating}${extra}`;
      const rep = row.querySelector<HTMLElement>("[data-replace]");
      if (rep && hidden) rep.hidden = part.state !== "quemado";
    });
    this.ctx.root.querySelectorAll<HTMLElement>(".pot").forEach((row) => {
      const part = b.pots.get(row.dataset.pid!);
      if (!part) return;
      // el cursor también se mueve desde la mesa (rueda o arrastre sobre la perilla)
      const inp = row.querySelector<HTMLInputElement>("[data-pos]")!;
      const v = Math.round(part.pos * 1000) / 10;
      if (document.activeElement !== inp && Math.abs(inp.valueAsNumber - v) > 0.05) inp.value = v.toFixed(1);
      const out = row.querySelector<HTMLElement>("[data-pct]")!;
      const txt = pct(part.pos);
      if (out.textContent !== txt) out.textContent = txt;
    });
  }
}
