import type { ProbeColor, ProbeTarget } from "../sim/bench";
import type { DmmDisplay } from "../sim/dmm";
import type { TourPhase, TourSide, TourState } from "../sim/tour";

const PROBE: Record<ProbeColor, string> = { red: "<b>punta roja</b>", black: "<b>punta negra</b>" };
const SIDE: Record<TourSide, string> = { top: "tira de arriba", bottom: "tira de abajo" };
const STRIP: Record<TourSide, string> = { top: "14a–e", bottom: "14f–j" };
const TIMES = ["", "una vez", "dos veces", "tres veces", "cuatro veces"];

function placeName(t: NonNullable<ProbeTarget>): string {
  if (t.kind === "post") return t.post === "psuGnd" ? "el borne GND de la fuente" : `el borne ${t.post === "psu+" ? "+" : "−"} de la fuente`;
  if (!t.hole.startsWith("R")) return `el agujero ${t.hole}`;
  return `el riel ${t.hole[2] === "+" ? "+" : "−"} ${t.hole[1] === "T" ? "superior" : "inferior"}`;
}

export function tourText(st: TourState, touch: boolean): string {
  switch (st.kind) {
    case "jumper":
      return `Falta el puente <b>${st.ring}</b>, y sin él a R1 no le llega tensión. ${touch ? "Tocalo" : "Hacé clic en él"} para volver a ponerlo.`;
    case "jack":
      return `La ficha roja del multímetro está en una borna de corriente. Pasala a <b>VΩ</b>: ${touch ? "tocá" : "hacé clic en"} esa borna.`;
    case "dial": {
      const times = TIMES[Math.abs(st.turns)];
      const dir = st.turns > 0 ? "derecha" : "izquierda";
      // Dos posiciones a la derecha solo hay desde OFF.
      const off = st.turns === 2;
      if (touch) return `${off ? "Encendé el multímetro: tocá" : "Tocá"} ${times} a la ${dir} de la llave, hasta <b>V⎓</b>.`;
      return `${off ? "Encendé el multímetro: girá" : "Girá"} la llave hasta <b>V⎓</b> (clic a la ${dir} de la llave, ${times}).`;
    }
    case "take":
      if (st.where) return `La ${PROBE[st.probe]} quedó en ${placeName(st.where)}. Tomala de nuevo y apoyala en la ${SIDE[st.side]} de <b>R1</b> (${STRIP[st.side]}).`;
      if (touch) return `Tocá la ${PROBE[st.probe]} para tomarla.`;
      return st.step === 2 ? `Tomá la ${PROBE[st.probe]}: hacé clic en ella.` : `Lo mismo con la ${PROBE[st.probe]} y la ${SIDE[st.side]}.`;
    case "place":
      return touch ? `Apoyá el dedo y arrastrá: soltá cuando la mira esté en la ${SIDE[st.side]} de <b>R1</b>.` : `Hacé clic en la ${SIDE[st.side]} de <b>R1</b>.`;
    case "output":
      return "Prendé la fuente: botón <b>OUTPUT</b>.";
    case "wait":
      return "La fuente está prendida: mirá lo que marca el multímetro.";
    case "noReading":
      return "La fuente está prendida, pero el multímetro no marca la tensión. Revisá que <b>HOLD</b> y <b>REL</b> estén apagados, que la fuente no esté en 0 V y que no esté limitando la corriente (luz <b>CC</b>).";
    case "done":
      return `Es una medición real: el resistor, las puntas y el multímetro tienen sus errores.${st.reversed ? " El signo menos dice que la punta roja quedó del lado negativo." : ""}`;
  }
}

export function readingText(d: Pick<DmmDisplay, "on" | "text" | "unit">): string {
  if (!d.on) return "apagado";
  return /\d/.test(d.text) ? `${d.text.replace("-", "−").replace(".", ",")} ${d.unit}` : d.text;
}

export interface TourView {
  title: string;
  html: string;
  reading: string | null;
  main: string;
  alt: string;
}

export function tourView(phase: Exclude<TourPhase, "closed">, st: TourState | null, reading: string, touch: boolean): TourView {
  if (phase === "offer" || !st)
    return {
      title: "Primera medición",
      html: "Esta mesa se usa como una de verdad. ¿Hacemos la primera medición? Lleva un minuto.",
      reading: null,
      main: "Empezar",
      alt: "Explorar por mi cuenta",
    };
  if (st.step === "fin") return { title: "Listo", html: `Medís <b>${reading}</b> sobre R1. ${tourText(st, touch)}`, reading: null, main: "Seguir con la corriente", alt: "Cerrar" };
  return { title: `Paso ${st.step} de 4`, html: tourText(st, touch), reading: st.step >= 3 ? reading : null, main: "Hacelo por mí", alt: "Saltar" };
}

export interface TourCardActions {
  main(): void;
  alt(): void;
}

export class TourCard {
  readonly root = document.createElement("section");
  private readonly title: HTMLElement;
  private readonly text: HTMLElement;
  private readonly reading: HTMLElement;
  private readonly value: HTMLElement;
  private readonly mainBtn: HTMLButtonElement;
  private readonly altBtn: HTMLButtonElement;
  private readonly status: HTMLElement;
  private shown = "";
  private html = "";

  constructor(parent: HTMLElement, act: TourCardActions) {
    this.root.className = "tour";
    this.root.setAttribute("aria-label", "Recorrido de la primera medición");
    this.root.hidden = true;
    // La lectura cambia varias veces por segundo: el lector de pantalla escucha un texto aparte, que cambia con el paso.
    this.root.innerHTML = `<div class="tour-head"><p class="tour-title"></p><p class="tour-reading" hidden>Multímetro: <b></b></p></div><p class="tour-text"></p>
      <div class="tour-acts"><button type="button" class="primary"></button><button type="button" class="ghost"></button></div>`;
    const $ = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    this.title = $(".tour-title");
    this.text = $(".tour-text");
    this.reading = $(".tour-reading");
    this.value = $(".tour-reading b");
    this.mainBtn = $<HTMLButtonElement>("button.primary");
    this.altBtn = $<HTMLButtonElement>("button.ghost");
    this.mainBtn.addEventListener("click", () => act.main());
    this.altBtn.addEventListener("click", () => act.alt());
    // Con Enter apretado, el navegador repite el clic y haría un paso tras otro.
    this.root.addEventListener("keydown", (e) => {
      if (e.repeat && e.key === "Enter") e.preventDefault();
    });
    this.status = document.createElement("p");
    this.status.className = "sr-only";
    this.status.setAttribute("role", "status");
    parent.append(this.root, this.status);
  }

  /** `key` cambia con el paso y no con la lectura: decide cuándo se anuncia. */
  show(v: TourView, key: string): void {
    this.root.hidden = false;
    if (this.title.textContent !== v.title) this.title.textContent = v.title;
    if (v.html !== this.html) {
      this.html = v.html;
      this.text.innerHTML = v.html;
    }
    this.reading.hidden = v.reading === null;
    if (v.reading !== null && this.value.textContent !== v.reading) this.value.textContent = v.reading;
    if (this.mainBtn.textContent !== v.main) this.mainBtn.textContent = v.main;
    if (this.altBtn.textContent !== v.alt) this.altBtn.textContent = v.alt;
    if (key !== this.shown) {
      this.shown = key;
      this.status.textContent = `${v.title}. ${this.text.textContent}`;
    }
  }

  focus(): void {
    this.mainBtn.focus({ preventScroll: true });
  }

  hide(): void {
    this.root.hidden = true;
    this.shown = "";
    this.status.textContent = "";
  }
}
