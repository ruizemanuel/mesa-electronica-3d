import type { Bench, ProbeId } from "../sim/bench";
import { bjtRegion, type BjtType } from "../sim/bjt";
import { CIRCUITS, partsOf, type CircuitGroup } from "../sim/circuits";
import type { DiodeType } from "../sim/diode";
import { DIAL_FUNCTIONS, DIAL_LABEL, type Dial, type Jack } from "../sim/dmm";
import type { Wave } from "../sim/fgen";
import { formatSI, type ResistorSpec } from "../sim/resistor";
import type { Oscilloscope } from "../sim/scope";
import { EXERCISE_CIRCUITS, setupText, type ExerciseSession } from "../sim/exercise";
import { FREE_ID, SHARED_ID } from "../sim/freebuild";
import { potAW } from "../sim/pot";
import { initRadioGroups, setPressed, syncRadioGroups } from "./a11y";
import { esc, tasksHtml, titleOr } from "./esc";
import { ExerciseView } from "./exerciseview";
import { FREE_TITLE, SHARED_TITLE, bindFreeSection, freeSectionHtml, syncFreeLinks, type FreeInfo } from "./freepanel";
import { QTY, type PanelCtx } from "./panel/ctx";
import { GenCard } from "./panel/gen";
import { Notebook } from "./panel/notebook";
import { PartsList } from "./panel/parts";
import { ScopeCard } from "./panel/scope";
import { version } from "../../package.json";

const REPO = "https://github.com/ruizemanuel/mesa-electronica-3d";
import { VIEWS } from "../scene/world";
import { IS_TOUCH } from "../input";
import { DIODE_LABEL } from "./ivcurve";
import { BodeCard } from "./bodecard";

export type { FreeInfo } from "./freepanel";

export interface PanelActions {
  loadCircuit(id: string): void;
  view(name: string): void;
  toggleJumper(id: string): void;
  setResistor(id: string, spec: ResistorSpec): void;
  replaceResistor(id: string): void;
  setDiode(id: string, type: DiodeType): void;
  flipDiode(id: string): void;
  replaceDiode(id: string): void;
  dmmButton(b: "SELECT" | "RANGE" | "HOLD" | "REL"): void;
  setDial(d: Dial): void;
  setJack(j: Jack): void;
  setPsu(v: number | null, i: number | null): void;
  toggleOutput(): void;
  replaceFuse(which: "mA" | "A"): void;
  stowProbes(): void;
  pickProbe(c: ProbeId): void;
  toggleMute(): boolean;
  /** Cambios en el generador (forma, frecuencia, amplitud, offset, salida). */
  setGen(p: { wave?: Wave; freq?: number; vpp?: number; offset?: number; output?: boolean }): void;
  /** Cualquier ajuste del osciloscopio (con el clic de la perilla o el botón). */
  scope(fn: (s: Oscilloscope) => void): void;
  setCap(id: string, nominal: number): void;
  flipCap(id: string): void;
  dischargeCap(id: string): void;
  replaceCap(id: string): void;
  /** Otro transistor en el mismo lugar y con la cara plana para el mismo lado: de otro tipo, u otra muestra del mismo. */
  setBjt(id: string, type: BjtType): void;
  /** Lo saca y lo vuelve a poner dado vuelta (el colector y el emisor cambian de tira). */
  flipBjt(id: string): void;
  replaceBjt(id: string): void;
  /** Posición del cursor del potenciómetro (0 a 1) y su valor nominal. */
  setPot(id: string, pos: number): void;
  setPotNominal(id: string, nominal?: number): void;
  /** Práctica guiada (valores a la vista) o ejercicio (valores tapados y corrección). */
  setMode(mode: "practice" | "exercise"): void;
  /** Otro ejercicio del mismo circuito. */
  newExercise(): void;
  /** Copia un texto (el resumen de un ejercicio o un link) al portapapeles, o abre la hoja de compartir del celular. */
  share(text: string, what?: "resumen" | "link"): void;
  /** «Editar una copia»: pasa el circuito guía o el práctico a un armado libre nuevo. */
  copyToFree(): void;
  /** Armado libre: título, consignas o tapado de los valores. Se guardan en el circuito y en la URL; el panel no se rearma. */
  setFreeMeta(m: { title?: string; tasks?: string[]; hidden?: boolean }): void;
  /** Arma los dos links (el de compartir y el de seguir editando) y copia el de compartir. */
  shareFree(): void;
  undoFree(): void;
  /** Saca todo del protoboard (se puede deshacer). */
  clearFree(): void;
  /** Saca una pieza del protoboard. */
  removePart(id: string): void;
  /** Toma una pinza del generador para clavarla en el protoboard. */
  pickGenClip(which: "pos" | "neg"): void;
}

const JACK_LABEL: Record<Jack, string> = { VOhm: "VΩ", mA: "mA", A: "10A" };
const GROUPS: CircuitGroup[] = ["Resistores", "Diodos y LED", "Capacitores y señales", "Transistores"];
/** Lo que queda por debajo de esto en un componente sin corriente es el residuo numérico del solver: 0. */
const tiny = (x: number, eps: number) => (Math.abs(x) < eps ? 0 : Math.abs(x));

const MOUSE_HELP = `
          <li><b>Rotar</b>: arrastrar · <b>Desplazar</b>: botón derecho · <b>Zoom</b>: rueda</li>
          <li><b>Llave del multímetro</b>: clic izq./der. o rueda</li>
          <li><b>Perillas de la fuente</b>: rueda o arrastrar (Shift ×10, Alt ×0,1)</li>
          <li><b>Puntas</b>: clic en la punta y luego en un agujero, una pata o un borne. <kbd>Esc</kbd> cancela.</li>
          <li><b>Puentes</b>: clic para quitar/poner</li>
          <li><b>SELECT</b> (multímetro): en la posición Ω alterna Ω → ▶︎| diodos → ·))) continuidad</li>
          <li><b>Osciloscopio y generador</b>: perillas con rueda o arrastrando; los cursores se arrastran sobre la pantalla (también la del panel)</li>`;
const TOUCH_HELP = `
          <li><b>Rotar</b>: arrastrar con un dedo · <b>Zoom y desplazar</b>: dos dedos</li>
          <li><b>Llave del multímetro</b>: tocá a la izquierda o a la derecha de la llave</li>
          <li><b>Perillas de la fuente</b>: arrastrá hacia arriba o abajo (o escribí el valor en el panel)</li>
          <li><b>Puntas</b>: tomá una punta, apoyá el dedo y arrastrá; la mira va por encima del dedo y la punta se apoya al soltar</li>
          <li><b>Puentes</b>: tocalos para quitarlos o ponerlos</li>
          <li><b>SELECT</b> (multímetro): en la posición Ω alterna Ω → ▶︎| diodos → ·))) continuidad</li>
          <li><b>Osciloscopio</b>: los cursores se arrastran con el dedo sobre la pantalla del panel</li>`;

export class Panel {
  readonly root: HTMLElement;
  private showTheory = false;
  private showTruth = false;
  private els: Record<string, HTMLElement> = {};
  /** Canvas de la pantalla del osciloscopio (el mismo que usa el modelo 3D como textura). */
  scopeCanvas: HTMLCanvasElement | null = null;
  /** Ejercicio en curso (valores tapados) o null en la práctica guiada. */
  private session: ExerciseSession | null = null;
  private exerciseUrl = "";
  /** Práctico compartido abierto desde un link (el título viene del link: se escapa al armar el HTML). */
  private shared: { title: string; hidden: boolean } | null = null;
  /** Armado libre en curso (null si todavía no se empezó ninguno). */
  private free: FreeInfo | null = null;
  private readonly gen: GenCard;
  private readonly scope: ScopeCard;
  private readonly parts: PartsList;
  private readonly notebook: Notebook;
  /** Tarjeta del diagrama de Bode (sus puntos sobreviven a los re-render). */
  private readonly bode: BodeCard;

  constructor(
    private readonly bench: Bench,
    private readonly act: PanelActions,
    scopeCanvas: HTMLCanvasElement | null = null,
  ) {
    this.scopeCanvas = scopeCanvas;
    this.root = document.getElementById("panel")!;
    const ctx: PanelCtx = { bench, act, root: this.root, hidden: () => this.hidden, inFree: () => this.inFree };
    this.gen = new GenCard(ctx);
    this.scope = new ScopeCard(ctx);
    this.parts = new PartsList(ctx);
    this.notebook = new Notebook(ctx);
    this.bode = new BodeCard(bench);
    this.render();
  }

  /** Pasa a un ejercicio (o vuelve a la práctica con null). Hay que llamar a render() después. */
  setExercise(session: ExerciseSession | null, url = ""): void {
    this.session = session;
    this.exerciseUrl = url;
    this.bode.reset(); // los puntos de otro circuito armado no sirven
    if (session) {
      this.showTheory = false;
      this.showTruth = false;
    }
  }
  /** Recuerda el práctico compartido (o lo olvida con null). Hay que llamar a render() después. */
  setShared(info: { title: string; hidden: boolean } | null): void {
    this.shared = info;
    if (info?.hidden) {
      // los valores tapados no se piden: ni los nominales ni la solución real
      this.showTheory = false;
      this.showTruth = false;
    }
  }
  /**
   * Recuerda el armado libre en curso (o lo olvida con null) y pone al día, en el lugar, lo que se ve de él: el título
   * en el selector y en la descripción, y los links. No rearma el panel: el que escribe el título o las consignas no
   * puede perder el campo ni el cursor en cada tecla. Los campos de texto, en cambio, los arma `render()`.
   */
  setFree(info: FreeInfo | null): void {
    this.free = info;
    if (!info) return;
    const title = titleOr(info.title, FREE_TITLE);
    const opt = this.root.querySelector<HTMLOptionElement>(`#circuit option[value="${FREE_ID}"]`);
    if (opt && opt.textContent !== title) opt.textContent = title;
    const name = this.root.querySelector<HTMLElement>("#descName");
    if (name && this.bench.circuit.id === FREE_ID && name.textContent !== title) name.textContent = title;
    syncFreeLinks(this.root, info);
  }
  /** ¿Se ve el Armado libre? Solo en escritorio y con el circuito libre en la mesa (el que quedó en memoria no cuenta). */
  private get inFree(): boolean {
    return !IS_TOUCH && this.free !== null && this.bench.circuit.id === FREE_ID;
  }
  /** Si los valores de los componentes van tapados: en un ejercicio, o en el práctico compartido que se pidió tapado. */
  get hidden(): boolean {
    return this.session !== null || (this.shared?.hidden === true && this.bench.circuit.id === SHARED_ID);
  }

  /** Re-renderiza la estructura (al cambiar de circuito). */
  render(): void {
    const b = this.bench;
    const c = b.circuit;
    const ex = this.session?.ex;
    const desc = ex
      ? `Los valores de los componentes están tapados: medilos con los instrumentos y respondé las consignas. ${setupText(ex)}`
      : c.id === SHARED_ID
        ? `<b>${esc(titleOr(c.name, SHARED_TITLE))}</b><br>Práctico compartido. Los valores reales son los mismos para todos los que abren este link.`
        : c.id === FREE_ID
          ? `<b id="descName">${esc(titleOr(this.free?.title ?? c.name, FREE_TITLE))}</b><br>Armado libre: tomá una pieza de la bandeja y clavala pata por pata en el protoboard. El título, las consignas y el link para compartir están en la sección «Armado», más abajo.`
          : c.description;
    // el grupo «Armado libre»: el circuito libre (en el teléfono no se arma) y el práctico abierto desde un link
    const freeOpts = [
      ...(IS_TOUCH ? [] : [`<option value="${FREE_ID}" ${c.id === FREE_ID ? "selected" : ""}>${esc(this.free ? titleOr(this.free.title, FREE_TITLE) : "Protoboard vacío")}</option>`]),
      ...(this.shared ? [`<option value="${SHARED_ID}" ${c.id === SHARED_ID ? "selected" : ""}>${esc(titleOr(this.shared.title, SHARED_TITLE))}</option>`] : []),
    ].join("");
    const canCopy = !IS_TOUCH && !ex && c.id !== FREE_ID;
    // el armado libre y el práctico compartido no tienen modo: no son circuitos guía ni hay ejercicio para ellos
    const hasMode = c.id !== FREE_ID && c.id !== SHARED_ID;
    const inFree = this.inFree;
    this.root.innerHTML = `
      <header class="brand">
        <div>
          <h1>Mesa de electrónica</h1>
          <p>Assets 3D: <a href="https://huggingface.co/datasets/nvidia/simready-assets" target="_blank" rel="noopener">NVIDIA SimReady</a> (CC-BY-4.0) · <a href="${REPO}" target="_blank" rel="noopener">código en GitHub</a> · <a href="${REPO}/releases" target="_blank" rel="noopener" title="Novedades de cada versión">v${version}</a></p>
        </div>
        <button class="icon" id="mute" title="Sonido" aria-label="Silenciar">🔊</button>
      </header>

      <section>
        <label class="lbl" for="circuit">Circuito</label>
        <select id="circuit">${GROUPS.map(
          (g) => `<optgroup label="${g}">${CIRCUITS.filter((x) => x.group === g)
            .map((x) => `<option value="${x.id}" ${x.id === c.id ? "selected" : ""}>${x.name}</option>`)
            .join("")}</optgroup>`,
        ).join("")}${freeOpts ? `<optgroup label="Armado libre">${freeOpts}</optgroup>` : ""}</select>
        ${hasMode ? `<div class="seg mode" aria-label="Modo"><button data-mode="practice" class="${ex ? "" : "on"}">Práctica guiada</button><button data-mode="exercise" class="${ex ? "on" : ""}" ${EXERCISE_CIRCUITS.includes(c.id) ? "" : 'disabled title="Este circuito es solo de práctica guiada"'}>Ejercicio</button></div>` : ""}
        ${canCopy ? `<button id="copyFree" class="ghost" title="Pasa este circuito al armado libre: mover, agregar y quitar piezas">Editar una copia</button>` : ""}
        <p class="desc">${desc}</p>
        <div class="views">${Object.entries(VIEWS)
          .filter(([k]) => k !== "armado" || inFree)
          .map(([k, v]) => `<button data-view="${k}">${v.name}</button>`)
          .join("")}</div>
      </section>

      <section class="hint" id="hint"></section>
${ex ? `<section class="exercise" id="exercise" aria-label="Ejercicio"></section>` : ""}

      <section>
        <h2>Multímetro</h2>
        <div class="readout" id="dmmReadout">—</div>
        <div class="row">
          <label class="lbl">Llave</label>
          <select id="dial">${DIAL_FUNCTIONS.map((d) => `<option value="${d}">${DIAL_LABEL[d]}${d === "OFF" ? "" : " — " + QTY[d]}</option>`).join("")}</select>
        </div>
        <div class="row">
          <label class="lbl">Punta roja en</label>
          <div class="seg" id="jack" aria-label="Borna de la punta roja">${(["VOhm", "mA", "A"] as Jack[]).map((j) => `<button data-jack="${j}">${JACK_LABEL[j]}</button>`).join("")}</div>
        </div>
        <div class="row buttons">
          <button data-dmm="SELECT" class="select">SELECT</button><button data-dmm="RANGE">RANGE</button><button data-dmm="HOLD">HOLD</button><button data-dmm="REL">REL Δ</button>
        </div>
        <div class="row probes">
          <button data-probe="red" class="probe red">Tomar punta roja <kbd>R</kbd></button>
          <button data-probe="black" class="probe black">Tomar punta negra <kbd>N</kbd></button>
        </div>
        <div class="row small" id="probeWhere"></div>
        <div class="row small" id="fuses"></div>
        <button id="stow" class="ghost">Guardar las puntas</button>
      </section>

      <section>
        <h2>Fuente</h2>
        <div class="readout psu" id="psuReadout">—</div>
        <div class="row two">
          <label>Tensión <input id="vset" type="number" min="0" max="30" step="0.01"> V</label>
          <label>Límite I <input id="iset" type="number" min="0" max="3" step="0.001"> A</label>
        </div>
        <button id="output" class="output">OUTPUT</button>
      </section>
${c.gen ? this.gen.html() : ""}
${this.scope.html()}

${inFree ? freeSectionHtml(this.free!) : ""}${this.parts.html()}
${this.notebook.html(c.analysis === "lowpass" ? this.bode.html(this.hidden) : "")}

      ${
        ex
          ? `<section>
        <h2>Cómo se corrige</h2>
        <ul class="tasks rules">
          <li>La respuesta sale de la física del circuito real, no de la fórmula: con la carga del voltímetro, la caída del amperímetro, los 50 Ω del generador y lo que cambian los resistores al calentarse.</li>
          <li>Se acepta el error propio del instrumento: ±(% + dígitos) del rango que elige el autorango del multímetro, o los niveles del conversor y la separación de los puntos del osciloscopio con escalas razonables.</li>
          <li>Tres intentos por consigna (10, 7 y 4 puntos). Si te equivocás, te dice qué pudo haber pasado.</li>
          <li>El link del ejercicio arma exactamente el mismo circuito: sirve para compartirlo o repetirlo.</li>
        </ul>
        <div id="theory" hidden></div>
      </section>`
          : `<section>
        <h2>Guía</h2>
        ${c.id === FREE_ID ? "" : `<ol class="tasks">${tasksHtml(c.tasks)}</ol>`}
        ${
          this.hidden
            ? `<div id="theory" hidden></div>`
            : `<label class="check"><input type="checkbox" id="showTheory"> Ver valores teóricos (nominales, instrumento ideal)</label>
        <label class="check"><input type="checkbox" id="showTruth"> Ver solución real del circuito (sin el multímetro)</label>
        <div id="theory"></div>`
        }
      </section>`
      }

      <section class="help">
        <h2>Controles</h2>
        <ul>
          ${IS_TOUCH ? TOUCH_HELP : MOUSE_HELP}
        </ul>
      </section>`;

    const $ = (id: string) => this.root.querySelector<HTMLElement>(`#${id}`)!;
    for (const id of ["hint", "dmmReadout", "psuReadout", "probeWhere", "fuses", "theory", "output", "vset", "iset", "dial", "mute"]) this.els[id] = $(id);

    $("circuit").addEventListener("change", (e) => this.act.loadCircuit((e.target as HTMLSelectElement).value));
    this.root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => btn.addEventListener("click", () => this.act.view(btn.dataset.view!)));
    (this.els.dial as HTMLSelectElement).addEventListener("change", (e) => this.act.setDial((e.target as HTMLSelectElement).value as Dial));
    this.root.querySelectorAll<HTMLButtonElement>("[data-jack]").forEach((btn) => btn.addEventListener("click", () => this.act.setJack(btn.dataset.jack as Jack)));
    this.root.querySelectorAll<HTMLButtonElement>("[data-dmm]").forEach((btn) => btn.addEventListener("click", () => this.act.dmmButton(btn.dataset.dmm as "RANGE")));
    this.root.querySelectorAll<HTMLButtonElement>("[data-probe]").forEach((btn) => btn.addEventListener("click", () => this.act.pickProbe(btn.dataset.probe as "red")));
    $("stow").addEventListener("click", () => this.act.stowProbes());
    this.els.output.addEventListener("click", () => this.act.toggleOutput());
    this.els.mute.addEventListener("click", () => (this.els.mute.textContent = this.act.toggleMute() ? "🔇" : "🔊"));
    const vset = this.els.vset as HTMLInputElement;
    const iset = this.els.iset as HTMLInputElement;
    vset.value = b.psu.vset.toFixed(2);
    iset.value = b.psu.iset.toFixed(3);
    vset.addEventListener("change", () => this.act.setPsu(Number(vset.value), null));
    iset.addEventListener("change", () => this.act.setPsu(null, Number(iset.value)));
    this.root.querySelector("#copyFree")?.addEventListener("click", () => this.act.copyToFree());
    this.root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (!btn.classList.contains("on")) this.act.setMode(btn.dataset.mode as "practice");
      }),
    );
    const st = this.root.querySelector<HTMLInputElement>("#showTheory");
    const sr = this.root.querySelector<HTMLInputElement>("#showTruth");
    if (st && sr) {
      st.checked = this.showTheory;
      sr.checked = this.showTruth;
      st.addEventListener("change", () => {
        this.showTheory = st.checked;
        this.updateTheory();
        this.notebook.setTheory(st.checked);
        this.bode.setTheory(st.checked);
      });
      sr.addEventListener("change", () => {
        this.showTruth = sr.checked;
        this.updateTheory();
      });
    }

    if (inFree) {
      bindFreeSection(this.root, this.act);
      syncFreeLinks(this.root, this.free!);
    }
    this.gen.mount();
    // El osciloscopio engancha todo [data-pos] del panel: se monta antes que las piezas, que lo usan en los potes.
    this.scope.mount(this.scopeCanvas);
    this.parts.mount();
    this.notebook.mount(this.showTheory);
    this.bode.mount(this.root.querySelector<HTMLElement>("#bode"), this.showTheory);
    if (this.session) {
      const view = new ExerciseView(b, this.session, c.name, this.exerciseUrl, { newExercise: () => this.act.newExercise(), share: (t) => this.act.share(t) });
      view.mount($("exercise"));
    }
    initRadioGroups(this.root, () => this.update());
    this.update();
  }

  moveCursor(f: { x: number; y: number }, which?: 0 | 1 | null): void {
    this.scope.moveCursor(f, which);
  }

  selectPart(id: string): void {
    this.parts.selectPart(id);
  }

  /** Lleva el panel a la sección del osciloscopio o del generador. */
  scrollTo(which: "scope" | "gen"): void {
    const el = which === "scope" ? this.root.querySelector(".scope-sec") : this.root.querySelector("#genReadout")?.closest("section");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  syncPsuInputs(): void {
    (this.els.vset as HTMLInputElement).value = this.bench.psu.vset.toFixed(2);
    (this.els.iset as HTMLInputElement).value = this.bench.psu.iset.toFixed(3);
  }

  noteReading(): void {
    this.notebook.noteReading();
  }

  updateTheory(): void {
    const el = this.els.theory;
    if (!this.showTheory && !this.showTruth) {
      el.innerHTML = "";
      return;
    }
    const b = this.bench;
    const an = b.circuit.analysis ? b.analysis() : [];
    if (an.length) {
      const rows = an
        .map((r) => `<tr><td>${r.label}</td><td>${this.showTheory ? r.theory : ""}</td><td>${this.showTruth ? `<span class="truth">${r.real}</span>` : ""}</td></tr>`)
        .join("");
      el.innerHTML = `<table class="theory analysis"><thead><tr><th></th><th>${this.showTheory ? "teórico (nominal)" : ""}</th><th>${this.showTruth ? '<span class="truth">con los valores reales</span>' : ""}</th></tr></thead><tbody>${rows}</tbody></table>`;
      return;
    }
    const th = b.theory();
    const tr = b.truth();
    const rows = partsOf(b.circuit, "resistor")
      .map((r) => {
        const t = th.parts.find((p) => p.id === r.id)!;
        const s = tr.parts.find((p) => p.id === r.id)!;
        const part = b.parts.get(r.id)!;
        const cell = (a: string, z: string) => `${this.showTheory ? `<span>${a}</span>` : ""}${this.showTruth ? `<span class="truth">${z}</span>` : ""}`;
        return `<tr><td><b>${r.id}</b></td>
          <td>${cell(formatSI(part.spec.nominal, "Ω"), formatSI(part.ohms, "Ω", 5))}</td>
          <td>${cell(formatSI(tiny(t.v, 1e-6), "V", 4), formatSI(tiny(s.v, 1e-6), "V", 5))}</td>
          <td>${cell(formatSI(tiny(t.i, 1e-9), "A", 4), formatSI(tiny(s.i, 1e-9), "A", 5))}</td>
          <td>${cell(formatSI(tiny(t.p, 1e-12), "W", 3), formatSI(tiny(s.p, 1e-12), "W", 4))}</td></tr>`;
      })
      .join("");
    const diodeRows = partsOf(b.circuit, "diode")
      .map((d) => {
        const t = th.diodes.find((p) => p.id === d.id)!;
        const s = tr.diodes.find((p) => p.id === d.id)!;
        const part = b.diodes.get(d.id)!;
        const cell = (a: string, z: string) => `${this.showTheory ? `<span>${a}</span>` : ""}${this.showTruth ? `<span class="truth">${z}</span>` : ""}`;
        return `<tr><td><b>${d.id}</b></td>
          <td>${cell(DIODE_LABEL[part.type], part.state === "quemado" ? "abierto" : part.reversed ? "en inversa" : "en directa")}</td>
          <td>${cell(formatSI(t.v, "V", 3), formatSI(s.v, "V", 4))}</td>
          <td>${cell(formatSI(t.i, "A", 3), formatSI(s.i, "A", 4))}</td>
          <td>${cell(formatSI(t.p, "W", 3), formatSI(s.p, "W", 3))}</td></tr>`;
      })
      .join("");
    const cell = (a: string, z: string) => `${this.showTheory ? `<span>${a}</span>` : ""}${this.showTruth ? `<span class="truth">${z}</span>` : ""}`;
    const bjtRows = partsOf(b.circuit, "bjt")
      .map((q) => {
        const t = th.bjts.find((x) => x.id === q.id)!;
        const s = tr.bjts.find((x) => x.id === q.id)!;
        const part = b.bjts.get(q.id)!;
        return `<tr><td><b>${q.id}</b> <small>C-E</small></td>
          <td>${cell(`${part.model.name} · ${bjtRegion(t)}`, part.state === "quemado" ? "abierto" : bjtRegion(s))}</td>
          <td>${cell(formatSI(t.vce, "V", 3), formatSI(s.vce, "V", 4))}</td>
          <td>${cell(formatSI(t.ic, "A", 3), formatSI(s.ic, "A", 4))}</td>
          <td>${cell(formatSI(t.p, "W", 3), formatSI(s.p, "W", 3))}</td></tr>
          <tr><td><b>${q.id}</b> <small>B-E</small></td><td></td>
          <td>${cell(formatSI(t.vbe, "V", 3), formatSI(s.vbe, "V", 4))}</td>
          <td>${cell(formatSI(t.ib, "A", 3), formatSI(s.ib, "A", 4))}</td><td></td></tr>`;
      })
      .join("");
    const potRows = partsOf(b.circuit, "pot")
      .map((q) => {
        const t = th.pots.find((x) => x.id === q.id)!;
        const s = tr.pots.find((x) => x.id === q.id)!;
        const part = b.pots.get(q.id)!;
        const awN = potAW(part.nominal, part.pos);
        const awR = potAW(part.r25, part.pos);
        const half = (label: string, rn: number, rr: number, vt: number, vs: number, it: number, is: number) => `<tr><td><b>${q.id}</b> <small>${label}</small></td>
          <td>${cell(formatSI(rn, "Ω", 3), formatSI(rr, "Ω", 4))}</td>
          <td>${cell(formatSI(tiny(vt, 1e-6), "V", 4), formatSI(tiny(vs, 1e-6), "V", 5))}</td>
          <td>${cell(formatSI(tiny(it, 1e-9), "A", 4), formatSI(tiny(is, 1e-9), "A", 5))}</td>
          <td>${cell(formatSI(tiny(vt, 1e-6) * tiny(it, 1e-9), "W", 3), formatSI(tiny(vs, 1e-6) * tiny(is, 1e-9), "W", 4))}</td></tr>`;
        return half("a–cursor", awN, awR, t.vaw, s.vaw, t.iaw, s.iaw) + half("cursor–b", part.nominal - awN, part.r25 - awR, t.vwb, s.vwb, t.iwb, s.iwb);
      })
      .join("");
    const legend = `${this.showTheory ? "<span>teórico</span>" : ""}${this.showTruth ? '<span class="truth">real</span>' : ""}`;
    el.innerHTML = `<table class="theory"><thead><tr><th></th><th>R</th><th>V</th><th>I</th><th>P</th></tr></thead><tbody>${rows}${diodeRows}${bjtRows}${potRows}</tbody></table>
      <p class="small">${legend} · I total: ${this.showTheory ? formatSI(th.itotal, "A", 4) : ""} ${this.showTruth ? `<span class="truth">${formatSI(tr.itotal, "A", 5)} (${tr.mode})</span>` : ""}</p>
      ${this.showTheory && b.psu.iset < th.itotal ? `<p class="warn">Con ${formatSI(b.psu.iset, "A")} de límite la fuente va a entrar en CC (limitación de corriente).</p>` : ""}`;
  }

  setHint(html: string): void {
    if (this.els.hint.innerHTML !== html) this.els.hint.innerHTML = html;
  }

  /** Refresco periódico de los valores dinámicos. */
  update(): void {
    const b = this.bench;
    const d = b.dmm.display;
    this.els.dmmReadout.innerHTML = d.on
      ? `<span class="mono">${d.text}</span> <span>${d.unit}</span> <small>${[d.acdc, d.auto ? "AUTO" : "", d.hold ? "HOLD" : "", d.rel ? "Δ" : ""].filter(Boolean).join(" · ")}</small>`
      : `<span class="muted">apagado</span>`;
    (this.els.dial as HTMLSelectElement).value = b.dmm.dial;
    this.root.querySelectorAll<HTMLButtonElement>("[data-jack]").forEach((btn) => btn.classList.toggle("on", btn.dataset.jack === b.dmm.red));
    this.els.probeWhere.innerHTML = `<span class="dot red"></span> ${b.describeTarget(b.probes.red)} &nbsp; <span class="dot black"></span> ${b.describeTarget(b.probes.black)}`;
    const fuse = (label: string, f: { blown: boolean; label: string }, which: "mA" | "A") =>
      `<span class="${f.blown ? "bad" : "ok"}">${label}: ${f.blown ? "QUEMADO" : "ok"}</span>${f.blown ? ` <button class="ghost small" data-fuse="${which}">Cambiar</button>` : ""}`;
    const fz = `Fusibles · ${fuse("mA", b.dmm.fuseMa, "mA")} · ${fuse("10A", b.dmm.fuseA, "A")}`;
    if (this.els.fuses.dataset.k !== fz) {
      this.els.fuses.dataset.k = fz;
      this.els.fuses.innerHTML = fz;
      this.els.fuses.querySelectorAll<HTMLButtonElement>("[data-fuse]").forEach((btn) => btn.addEventListener("click", () => this.act.replaceFuse(btn.dataset.fuse as "mA")));
    }
    for (const [id, val] of [
      ["vset", b.psu.vset.toFixed(2)],
      ["iset", b.psu.iset.toFixed(3)],
    ] as const) {
      const inp = this.els[id] as HTMLInputElement;
      if (document.activeElement !== inp && inp.value !== val) inp.value = val;
    }
    const pd = b.psu.display(b.time);
    this.els.psuReadout.innerHTML = `<span class="mono v">${pd.v}</span> V &nbsp; <span class="mono a">${pd.a}</span> A <small>${b.psu.output ? b.psu.mode : "OFF"}${pd.showingSet && b.psu.output ? " · SET" : ""}</small>`;
    this.els.output.classList.toggle("on", b.psu.output);
    this.els.output.textContent = b.psu.output ? "OUTPUT: ENCENDIDA" : "OUTPUT: APAGADA";
    setPressed(this.els.output, b.psu.output);
    this.parts.update(this.showTruth);
    this.gen.update();
    this.scope.update();
    if (this.showTheory || this.showTruth) this.updateTheory();
    setPressed(this.els.mute, this.els.mute.textContent === "🔇");
    syncRadioGroups(this.root);
  }
}
