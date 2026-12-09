import type { Bench, ProbeId } from "../sim/bench";
import { BJT_MODELS, BJT_TYPES, outputCurve, type BjtType } from "../sim/bjt";
import { CAP_VALUES, formatCap, kindOf } from "../sim/capacitor";
import { CIRCUITS, partsOf, type CapacitorDef, type CircuitGroup, type DiodeDef } from "../sim/circuits";
import { DIODE_TYPES, type DiodeType } from "../sim/diode";
import { DIAL_FUNCTIONS, DIAL_LABEL, type Dial, type Jack } from "../sim/dmm";
import { WAVES, WAVE_LABEL, formatFreq, type Wave } from "../sim/fgen";
import { colorBands, eSeriesValues, formatSI, techOf, type PowerRating, type ResistorSpec } from "../sim/resistor";
import { TDIVS, VDIVS, type Oscilloscope } from "../sim/scope";
import { EXERCISE_CIRCUITS, setupText, type ExerciseSession } from "../sim/exercise";
import { FREE_ID, SHARED_ID } from "../sim/freebuild";
import { POT_VALUES, potAW } from "../sim/pot";
import { initRadioGroups, setPressed, syncRadioGroups } from "./a11y";
import { esc, tasksHtml, titleOr } from "./esc";
import { ExerciseView } from "./exerciseview";
import { FREE_TITLE, SHARED_TITLE, bindFreeSection, freeSectionHtml, showsOutputCurves, syncFreeLinks, type FreeInfo } from "./freepanel";
import { graticuleRect } from "./scopescreen";
import { version } from "../../package.json";

const REPO = "https://github.com/ruizemanuel/mesa-electronica-3d";
import { VIEWS } from "../scene/world";
import { IS_TOUCH } from "../input";
import { DIODE_LABEL, IV_MAX_SERIES, diodeLabel, diodeOptionLabel, ivChartSvg, ivLegend, ivSeries, type IvPoint } from "./ivcurve";
import { BodeCard } from "./bodecard";
import { OC_MAX_SERIES, ocChartSvg, ocJoins, ocLegend, ocSeries, type OcPoint } from "./outcurves";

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

interface Note {
  n: number;
  qty: string;
  text: string;
  value: number | null;
  baseUnit: string;
  red: string;
  black: string;
}

const QTY: Record<Dial, string> = {
  OFF: "—",
  VAC: "Tensión AC",
  VDC: "Tensión DC",
  mVDC: "Tensión DC",
  OHM: "Resistencia",
  DIODE: "Prueba de diodos",
  CONT: "Continuidad",
  mA: "Corriente DC",
  A: "Corriente DC",
};
const JACK_LABEL: Record<Jack, string> = { VOhm: "VΩ", mA: "mA", A: "10A" };
const GROUPS: CircuitGroup[] = ["Resistores", "Diodos y LED", "Capacitores y señales", "Transistores"];
const pinout = (t: BjtType) => BJT_MODELS[t].pinout.map((x) => x.toUpperCase()).join("-");
/** Lo que queda por debajo de esto en un componente sin corriente es el residuo numérico del solver: 0. */
const tiny = (x: number, eps: number) => (Math.abs(x) < eps ? 0 : Math.abs(x));
const pct = (pos: number) => `${(Math.round(pos * 1000) / 10).toFixed(1).replace(".", ",")} %`;
const fmtDiv = (v: number, unit: string) => formatSI(v, unit, 3).replace(" ", "\u00a0");
const POWERS: PowerRating[] = [0.25, 0.5, 1, 2];
const POWER_LABEL: Record<number, string> = { 0.25: "¼ W", 0.5: "½ W", 1: "1 W", 2: "2 W" };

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

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, html = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (html) el.innerHTML = html;
  return el;
};

export class Panel {
  readonly root: HTMLElement;
  private notes: Note[] = [];
  private noteSeq = 1;
  private showTheory = false;
  private showTruth = false;
  private els: Record<string, HTMLElement> = {};
  private selectedPart: string | null = null;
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
  /** Canvas de la pantalla del osciloscopio (el mismo que usa el modelo 3D como textura). */
  scopeCanvas: HTMLCanvasElement | null = null;
  private dragCursor: 0 | 1 | null = null;
  /** Ejercicio en curso (valores tapados) o null en la práctica guiada. */
  private session: ExerciseSession | null = null;
  private exerciseUrl = "";
  /** Práctico compartido abierto desde un link (el título viene del link: se escapa al armar el HTML). */
  private shared: { title: string; hidden: boolean } | null = null;
  /** Armado libre en curso (null si todavía no se empezó ninguno). */
  private free: FreeInfo | null = null;
  /** Tarjeta del diagrama de Bode (sus puntos sobreviven a los re-render). */
  private readonly bode: BodeCard;

  constructor(
    private readonly bench: Bench,
    private readonly act: PanelActions,
    scopeCanvas: HTMLCanvasElement | null = null,
  ) {
    this.scopeCanvas = scopeCanvas;
    this.bode = new BodeCard(bench);
    this.root = document.getElementById("panel")!;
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
        <div class="seg mode" aria-label="Modo"><button data-mode="practice" class="${ex ? "" : "on"}">Práctica guiada</button><button data-mode="exercise" class="${ex ? "on" : ""}" ${EXERCISE_CIRCUITS.includes(c.id) ? "" : 'disabled title="Este circuito es solo de práctica guiada"'}>Ejercicio</button></div>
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
${c.gen ? this.genHtml() : ""}
${this.scopeHtml()}

${inFree ? freeSectionHtml(this.free!) : ""}
      <section>
        <h2>Componentes</h2>
        <div id="resistors"></div>
        <div id="diodes"></div>
        <div id="caps"></div>
        <div id="bjts"></div>
        <div id="pots"></div>
        <h3>Puentes <small>(quitá uno para abrir el circuito y medir corriente en serie)</small></h3>
        <div class="jumpers" id="jumpers">${c.jumpers.map((j) => `<button data-jumper="${j.id}" style="--wire:${j.color}">${j.id}</button>`).join("")}</div>
      </section>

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
          <p class="small">La línea punteada (con «Ver valores teóricos») es el modelo nominal del componente.</p>
        </div>`
            : ""
        }
        ${c.analysis === "lowpass" ? this.bode.html() : ""}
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
          <p class="small">Cada curva junta los puntos con la misma Ib (±10 %). La línea punteada (con «Ver valores teóricos») es el modelo nominal del transistor con esa Ib, a 25 °C.</p>
        </div>`
            : ""
        }
      </section>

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
        <ol class="tasks">${tasksHtml(c.tasks)}</ol>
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
    for (const id of ["hint", "dmmReadout", "psuReadout", "probeWhere", "fuses", "resistors", "diodes", "caps", "bjts", "pots", "notes", "calcV", "calcI", "calcP", "theory", "output", "vset", "iset", "dial", "mute", "scopeScreen", "scopeWhere", "scopeStatus"]) this.els[id] = $(id);

    $("circuit").addEventListener("change", (e) => this.act.loadCircuit((e.target as HTMLSelectElement).value));
    this.root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => btn.addEventListener("click", () => this.act.view(btn.dataset.view!)));
    (this.els.dial as HTMLSelectElement).addEventListener("change", (e) => this.act.setDial((e.target as HTMLSelectElement).value as Dial));
    this.root.querySelectorAll<HTMLButtonElement>("[data-jack]").forEach((btn) => btn.addEventListener("click", () => this.act.setJack(btn.dataset.jack as Jack)));
    this.root.querySelectorAll<HTMLButtonElement>("[data-dmm]").forEach((btn) => btn.addEventListener("click", () => this.act.dmmButton(btn.dataset.dmm as "RANGE")));
    this.root.querySelectorAll<HTMLButtonElement>("[data-probe]").forEach((btn) => btn.addEventListener("click", () => this.act.pickProbe(btn.dataset.probe as "red")));
    this.root.querySelectorAll<HTMLButtonElement>("[data-jumper]").forEach((btn) => btn.addEventListener("click", () => this.act.toggleJumper(btn.dataset.jumper!)));
    $("stow").addEventListener("click", () => this.act.stowProbes());
    this.els.output.addEventListener("click", () => this.act.toggleOutput());
    this.els.mute.addEventListener("click", () => (this.els.mute.textContent = this.act.toggleMute() ? "🔇" : "🔊"));
    const vset = this.els.vset as HTMLInputElement;
    const iset = this.els.iset as HTMLInputElement;
    vset.value = b.psu.vset.toFixed(2);
    iset.value = b.psu.iset.toFixed(3);
    vset.addEventListener("change", () => this.act.setPsu(Number(vset.value), null));
    iset.addEventListener("change", () => this.act.setPsu(null, Number(iset.value)));
    $("note").addEventListener("click", () => this.noteReading());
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
        this.renderIv();
        this.renderOc();
        this.bode.setTheory(st.checked);
      });
      sr.addEventListener("change", () => {
        this.showTruth = sr.checked;
        this.updateTheory();
      });
    }
    this.els.calcV.addEventListener("change", () => this.updateCalc());
    this.els.calcI.addEventListener("change", () => this.updateCalc());

    const ivAdd = this.root.querySelector("#ivAdd");
    const ivIds = ["ivV", "ivI", "ivR", "ivMsg", "ivLegend", "ivChart", "ivPts"];
    for (const id of ivIds) delete this.els[id]; // los del circuito anterior ya no están en la página
    if (ivAdd) {
      for (const id of ivIds) this.els[id] = $(id);
      // con los valores tapados el valor de R no se muestra: hay que medirlo
      const r1 = partsOf(c, "resistor")[0]?.spec.nominal;
      if (r1 && !this.hidden) (this.els.ivR as HTMLInputElement).value = String(r1);
      ivAdd.addEventListener("click", () => this.addIvPoint());
    }
    const ocAdd = this.root.querySelector("#ocAdd");
    const ocIds = ["ocV", "ocI", "ocB", "ocRc", "ocRb", "ocMsg", "ocLegend", "ocChart", "ocPts"];
    for (const id of ocIds) delete this.els[id];
    if (ocAdd) {
      for (const id of ocIds) this.els[id] = $(id);
      // con los valores tapados no se muestran: hay que medirlos
      const nom = (id: string) => partsOf(c, "resistor").find((r) => r.id === id)?.spec.nominal;
      if (!this.hidden) {
        (this.els.ocRc as HTMLInputElement).value = String(nom("RC") ?? "");
        (this.els.ocRb as HTMLInputElement).value = String(nom("RB") ?? "");
      }
      ocAdd.addEventListener("click", () => this.addOcPoint());
    }

    if (inFree) {
      bindFreeSection(this.root, this.act);
      syncFreeLinks(this.root, this.free!);
    }
    this.bindGen();
    this.bindScope();
    this.renderResistors();
    this.renderDiodes();
    this.renderCaps();
    this.renderBjts();
    this.renderPots();
    this.renderNotes();
    this.renderIv();
    this.renderOc();
    this.bode.mount(this.root.querySelector<HTMLElement>("#bode"), this.showTheory);
    if (this.session) {
      const view = new ExerciseView(b, this.session, c.name, this.exerciseUrl, { newExercise: () => this.act.newExercise(), share: (t) => this.act.share(t) });
      view.mount($("exercise"));
    }
    initRadioGroups(this.root, () => this.update());
    this.update();
  }

  // ---------------------------------------------------------------- generador

  private genHtml(): string {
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
          this.inFree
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

  private bindGen(): void {
    const r = this.root;
    for (const id of ["genReadout", "genFreq", "genVpp", "genOff", "genOutput", "genClipWhere"]) {
      const el = r.querySelector<HTMLElement>(`#${id}`);
      if (el) this.els[id] = el;
      else delete this.els[id];
    }
    if (!this.els.genOutput) return;
    r.querySelectorAll<HTMLButtonElement>("[data-wave]").forEach((b) => b.addEventListener("click", () => this.act.setGen({ wave: b.dataset.wave as Wave })));
    const num = (id: string, key: "freq" | "vpp" | "offset") =>
      this.els[id].addEventListener("change", () => {
        const v = Number((this.els[id] as HTMLInputElement).value);
        if (isFinite(v)) this.act.setGen({ [key]: v });
      });
    num("genFreq", "freq");
    num("genVpp", "vpp");
    num("genOff", "offset");
    this.els.genOutput.addEventListener("click", () => this.act.setGen({ output: !this.bench.gen.output }));
    r.querySelectorAll<HTMLButtonElement>("[data-genclip]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.act.pickGenClip(btn.dataset.genclip as "pos");
        // si la pinza estaba clavada el panel se rearmó sin ella: el foco vuelve al botón nuevo
        r.querySelector<HTMLElement>(`[data-genclip="${btn.dataset.genclip}"]`)?.focus();
      }),
    );
  }

  // ---------------------------------------------------------------- osciloscopio

  private scopeHtml(): string {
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

  private bindScope(): void {
    const r = this.root;
    const S = (fn: (s: Oscilloscope) => void) => this.act.scope(fn);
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
    meas.checked = this.bench.scope.measure;
    meas.addEventListener("change", () => S((s) => (s.measure = meas.checked)));
    this.mountScopeScreen();
  }

  /** Pone la pantalla del osciloscopio en el panel y permite arrastrar los cursores sobre ella. */
  private mountScopeScreen(): void {
    const slot = this.els.scopeScreen;
    const cv = this.scopeCanvas;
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
      const s = this.bench.scope;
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
    const s = this.bench.scope;
    if (which === null || s.cursor.mode === "off") return;
    const v = Math.max(0, Math.min(1, s.cursor.mode === "time" ? f.x : f.y));
    if (which === 0) s.cursor.a = v;
    else s.cursor.b = v;
  }

  private updateScope(): void {
    const b = this.bench;
    const s = b.scope;
    const r = this.root;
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

  // ---------------------------------------------------------------- transistores y potenciómetros

  private renderBjts(): void {
    const wrap = this.els.bjts;
    wrap.innerHTML = "";
    for (const q of partsOf(this.bench.circuit, "bjt")) {
      const part = this.bench.bjts.get(q.id)!;
      const row = h("div", { class: "part bjt", "data-qid": q.id });
      const holes = this.bench.bjtHoles(q);
      const where = `<span class="small">C ${holes.c} · B ${holes.b} · E ${holes.e}</span>`;
      if (this.hidden) {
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
          this.act.setBjt(q.id, (e.target as HTMLSelectElement).value as BjtType);
          this.renderBjts();
        });
      }
      row.querySelector("[data-flip]")!.addEventListener("click", () => {
        this.act.flipBjt(q.id);
        this.renderBjts(); // los agujeros del renglón cambiaron
        wrap.querySelector<HTMLElement>(`[data-qid="${q.id}"] [data-flip]`)?.focus();
      });
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceBjt(q.id));
      this.bindRemove(row, q.id);
      if (q.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderPots(): void {
    const wrap = this.els.pots;
    wrap.innerHTML = "";
    for (const p of partsOf(this.bench.circuit, "pot")) {
      const part = this.bench.pots.get(p.id)!;
      const row = h("div", { class: "part pot", "data-pid": p.id });
      const value = this.hidden
        ? `<span class="tape">valor tapado</span>`
        : `<select data-k="nominal" aria-label="Valor de ${p.id}">${POT_VALUES.map((v) => `<option value="${v}" ${v === part.nominal ? "selected" : ""}>${formatSI(v, "Ω")} lineal</option>`).join("")}</select>`;
      row.innerHTML = `
        <div class="rhead"><b>${p.id}</b><span class="psym" title="Potenciómetro"></span><span class="small">extremos ${p.legs.a} y ${p.legs.b} · cursor ${p.legs.w}</span></div>
        <div class="dctl">${value}${this.hidden ? "" : `<span><button class="ghost small" data-replace>Reemplazar</button>${this.removeBtn(p.id)}</span>`}</div>
        <label class="potctl"><span>Cursor</span><input type="range" min="0" max="100" step="0.1" value="${(Math.round(part.pos * 1000) / 10).toFixed(1)}" data-pos aria-label="Cursor de ${p.id}: 0 % junto a ${p.legs.a}, 100 % junto a ${p.legs.b}"><span class="mono" data-pct>${pct(part.pos)}</span></label>`;
      row.querySelector("select")?.addEventListener("change", (e) => {
        this.act.setPotNominal(p.id, Number((e.target as HTMLSelectElement).value));
        this.renderPots();
      });
      row.querySelector("[data-replace]")?.addEventListener("click", () => this.act.setPotNominal(p.id));
      this.bindRemove(row, p.id);
      const inp = row.querySelector<HTMLInputElement>("[data-pos]")!;
      inp.addEventListener("input", () => {
        this.act.setPot(p.id, inp.valueAsNumber / 100);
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
    for (const c of partsOf(this.bench.circuit, "capacitor")) {
      const part = this.bench.caps.get(c.id)!;
      const row = h("div", { class: "part cap", "data-cid": c.id });
      if (this.hidden) {
        row.innerHTML = `
        <div class="rhead"><b>${c.id}</b><span class="csym ${part.polarized ? "elec" : ""}"></span><span class="tape">${part.polarized ? "electrolítico" : "cerámico"} · valor tapado</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span class="small" data-where></span><span>${part.polarized ? `<button class="ghost small" data-flip>Dar vuelta</button> ` : ""}<button class="ghost small" data-dis title="Un corto con el destornillador">Descargar</button> <button class="ghost small" data-replace hidden>Reemplazar</button></span></div>
        <div class="rinfo"><span data-temp></span></div>`;
        row.querySelector("[data-flip]")?.addEventListener("click", () => this.act.flipCap(c.id));
        row.querySelector("[data-dis]")!.addEventListener("click", () => this.act.dischargeCap(c.id));
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceCap(c.id));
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
        this.act.setCap(c.id, Number((e.target as HTMLSelectElement).value));
        this.renderCaps();
      });
      row.querySelector("[data-flip]")?.addEventListener("click", () => this.act.flipCap(c.id));
      row.querySelector("[data-dis]")!.addEventListener("click", () => this.act.dischargeCap(c.id));
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceCap(c.id));
      this.bindRemove(row, c.id);
      if (c.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderDiodes(): void {
    const wrap = this.els.diodes;
    wrap.innerHTML = "";
    for (const d of partsOf(this.bench.circuit, "diode")) {
      const part = this.bench.diodes.get(d.id)!;
      const m = part.model;
      const row = h("div", { class: "part diode", "data-did": d.id });
      if (this.hidden) {
        row.innerHTML = `
        <div class="rhead"><b>${d.id}</b><span class="dsym${m.led ? " led" : ""}" style="--c:${m.light ?? "#1b1b1d"}" title="${diodeLabel(part.type, true)}"></span><span class="small">${diodeLabel(part.type, true)}</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span class="small" data-where></span><span><button class="ghost small" data-flip>Dar vuelta</button> <button class="ghost small" data-replace hidden>Reemplazar</button></span></div>
        <div class="rinfo"><span data-temp></span></div>`;
        row.querySelector("[data-flip]")!.addEventListener("click", () => this.act.flipDiode(d.id));
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceDiode(d.id));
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
        this.act.setDiode(d.id, (e.target as HTMLSelectElement).value as DiodeType);
        this.renderDiodes();
      });
      row.querySelector("[data-flip]")!.addEventListener("click", () => this.act.flipDiode(d.id));
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceDiode(d.id));
      this.bindRemove(row, d.id);
      if (d.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  private renderResistors(): void {
    const values = eSeriesValues(10, 1e7);
    const wrap = this.els.resistors;
    wrap.innerHTML = "";
    for (const r of partsOf(this.bench.circuit, "resistor")) {
      const part = this.bench.parts.get(r.id)!;
      const s = part.spec;
      const row = h("div", { class: "resistor", "data-id": r.id });
      if (this.hidden) {
        row.innerHTML = `
        <div class="rhead"><b>${r.id}</b><span class="tape">valor tapado con cinta</span><span class="rstate" data-state></span></div>
        <div class="rinfo"><span data-temp></span><button class="ghost small" data-replace hidden>Reemplazar</button></div>`;
        row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceResistor(r.id));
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
          this.act.setResistor(r.id, read());
          this.renderResistors();
        }),
      );
      row.querySelector("[data-replace]")!.addEventListener("click", () => this.act.replaceResistor(r.id));
      this.bindRemove(row, r.id);
      if (r.id === this.selectedPart) row.classList.add("selected");
      wrap.appendChild(row);
    }
  }

  /** En el Armado libre cada pieza se puede sacar desde el panel (también sin mouse): el botón «Quitar», con un espacio antes. */
  private removeBtn(id: string): string {
    return this.inFree ? ` <button class="ghost small" data-remove aria-label="Quitar ${esc(id)} del protoboard" title="Sacar ${esc(id)} del protoboard (Ctrl+Z la trae)">Quitar</button>` : "";
  }
  private bindRemove(row: HTMLElement, id: string): void {
    row.querySelector<HTMLButtonElement>("[data-remove]")?.addEventListener("click", (e) => {
      const all = [...this.root.querySelectorAll<HTMLElement>("[data-remove]")];
      const at = all.indexOf(e.currentTarget as HTMLElement);
      this.act.removePart(id);
      // el panel se rearmó sin esa pieza: el foco pasa a la que quedó en su lugar (o, sin piezas, a «Deshacer»)
      const rest = this.root.querySelectorAll<HTMLElement>("[data-remove]");
      (rest[Math.min(at, rest.length - 1)] ?? this.root.querySelector<HTMLElement>("#freeUndo"))?.focus();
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
    this.root
      .querySelector(`.resistor[data-id="${id}"], .diode[data-did="${id}"], .cap[data-cid="${id}"], .bjt[data-qid="${id}"], .pot[data-pid="${id}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /** Lleva el panel a la sección del osciloscopio o del generador. */
  scrollTo(which: "scope" | "gen"): void {
    const el = which === "scope" ? this.root.querySelector(".scope-sec") : this.els.genReadout?.closest("section");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  syncPsuInputs(): void {
    (this.els.vset as HTMLInputElement).value = this.bench.psu.vset.toFixed(2);
    (this.els.iset as HTMLInputElement).value = this.bench.psu.iset.toFixed(3);
  }

  noteReading(): void {
    const b = this.bench;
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
    const q = [...this.bench.bjts.values()][0];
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
    const diode = [...this.bench.diodes.values()][0];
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
    // región de trabajo de libro: corte sin corriente, saturación con Vce por debajo de ≈ 0,3 V
    const region = (r: { vce: number; ic: number }) => (Math.abs(r.ic) < 1e-6 ? "en corte" : r.vce < 0.3 ? "saturado" : "activo");
    const bjtRows = partsOf(b.circuit, "bjt")
      .map((q) => {
        const t = th.bjts.find((x) => x.id === q.id)!;
        const s = tr.bjts.find((x) => x.id === q.id)!;
        const part = b.bjts.get(q.id)!;
        return `<tr><td><b>${q.id}</b> <small>C-E</small></td>
          <td>${cell(`${part.model.name} · ${region(t)}`, part.state === "quemado" ? "abierto" : region(s))}</td>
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
    const hidden = this.hidden;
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
    this.root.querySelectorAll<HTMLButtonElement>("[data-jumper]").forEach((btn) => {
      const present = !!b.jumperPresent.get(btn.dataset.jumper!);
      btn.classList.toggle("off", !present);
      setPressed(btn, present);
    });

    this.root.querySelectorAll<HTMLElement>(".resistor").forEach((row) => {
      const part = b.parts.get(row.dataset.id!)!;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      const label = part.state === "quemado" ? "QUEMADO" : part.state === "humo" ? "¡HUMO!" : part.drift > 1.001 ? "dañado" : part.tempC > 80 ? "caliente" : "ok";
      st.textContent = label;
      st.className = `rstate ${part.state === "ok" && part.drift <= 1.001 ? (part.tempC > 80 ? "warm" : "ok") : "bad"}`;
      // la potencia disipada solo se muestra con la solución visible (es lo que hay que medir)
      const p = b.power.get(part.id) ?? 0;
      const extra = this.showTruth ? ` · disipa ${formatSI(p, "W", 3)} de ${POWER_LABEL[part.spec.power]}` : ` · máx. ${POWER_LABEL[part.spec.power]}`;
      // en un ejercicio no se muestra la temperatura: con ella se despeja la potencia
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? `${techOf(part.spec) === "metal" ? "metal film" : "carbón"} · máx. ${POWER_LABEL[part.spec.power]}` : `${part.tempC.toFixed(0)} °C${extra}`;
      const repR = row.querySelector<HTMLElement>("[data-replace]");
      if (repR && hidden) repR.hidden = part.state === "ok" && part.drift <= 1.001;
    });
    this.root.querySelectorAll<HTMLElement>(".diode").forEach((row) => {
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
      const extra = this.showTruth ? ` · ${formatSI(part.current, "A", 3)} · ${formatSI(part.power, "W", 3)}` : "";
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? `máx. ${formatSI(m.ifMax, "A")}` : `${part.tempC.toFixed(0)} °C · máx. ${formatSI(m.ifMax, "A")}${extra}`;
      const repD = row.querySelector<HTMLElement>("[data-replace]");
      if (repD && hidden) repD.hidden = part.state !== "quemado";
    });
    this.root.querySelectorAll<HTMLElement>(".cap").forEach((row) => {
      const part = b.caps.get(row.dataset.cid!);
      if (!part) return;
      const def = b.circuit.parts.find((c): c is CapacitorDef => c.kind === "capacitor" && c.id === part.id)!;
      const holes = b.capHoles(def);
      row.querySelector<HTMLElement>("[data-where]")!.textContent = part.polarized ? `+ en ${holes.p} · − en ${holes.n}` : `entre ${def.legs.a} y ${def.legs.b}`;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      st.textContent = part.state === "inflado" ? "INFLADO" : part.tempC > 85 ? "¡MUY CALIENTE!" : part.tempC > 45 ? "caliente" : part.reversed ? "al revés" : "ok";
      st.className = `rstate ${part.state === "inflado" || part.tempC > 85 ? "bad" : part.tempC > 45 || part.reversed ? "warm" : "ok"}`;
      const extra = this.showTruth ? ` · ${formatCap(part.farads)} reales · ${formatSI(part.volts, "V", 3)}` : "";
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? "" : `${part.tempC.toFixed(0)} °C · ${part.polarized ? `máx. ${part.model.vMax} V` : "50 V"}${extra}`;
      const repC = row.querySelector<HTMLElement>("[data-replace]");
      if (repC && hidden) repC.hidden = part.state !== "inflado";
    });
    this.root.querySelectorAll<HTMLElement>(".bjt").forEach((row) => {
      const part = b.bjts.get(row.dataset.qid!);
      if (!part) return;
      const m = part.model;
      const st = row.querySelector<HTMLElement>("[data-state]")!;
      const hot = part.tempC > m.tjMax;
      st.textContent = part.state === "quemado" ? "QUEMADO" : hot ? "¡MUY CALIENTE!" : part.tempC > 70 ? "caliente" : hidden ? "ok" : Math.abs(part.ic) < 1e-6 ? "en corte" : "conduce";
      st.className = `rstate ${part.state === "quemado" || hot ? "bad" : part.tempC > 70 ? "warm" : "ok"}`;
      const rating = `máx. ${formatSI(m.icMax, "A")} · ${m.vceo} V · ${formatSI(m.pd, "W")}`;
      const extra = this.showTruth ? ` · Ic ${formatSI(part.ic, "A", 3)} · Ib ${formatSI(part.ib, "A", 3)} · ${formatSI(part.power, "W", 3)}` : "";
      // en un ejercicio no se muestra la temperatura: con ella se despeja la potencia
      row.querySelector<HTMLElement>("[data-temp]")!.textContent = hidden ? rating : `${part.tempC.toFixed(0)} °C · ${rating}${extra}`;
      const rep = row.querySelector<HTMLElement>("[data-replace]");
      if (rep && hidden) rep.hidden = part.state !== "quemado";
    });
    this.root.querySelectorAll<HTMLElement>(".pot").forEach((row) => {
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
      this.root.querySelectorAll<HTMLElement>("[data-wave]").forEach((el) => el.classList.toggle("on", el.dataset.wave === g.wave));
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
    this.updateScope();
    if (this.showTheory || this.showTruth) this.updateTheory();
    setPressed(this.els.mute, this.els.mute.textContent === "🔇");
    syncRadioGroups(this.root);
  }
}
