import * as THREE from "three";
import { IS_TOUCH } from "./input";
import type { Breadboard3D } from "./scene/breadboard3d";
import type { Dmm3D, DmmButton } from "./scene/dmm3d";
import type { Holdable } from "./scene/leads";
import type { Psu3D } from "./scene/psu3d";
import { MM } from "./scene/util";
import { VIEWS, type CameraView, type World } from "./scene/world";
import type { Bench, ProbeId, ProbeTarget } from "./sim/bench";
import { TOUR_HOLE, TourRun, type TourState } from "./sim/tour";
import { markSeen, shouldOffer } from "./tourseen";
import { TourCard, readingText, tourText, tourView } from "./ui/tourcard";

export interface TourDeps {
  bench: Bench;
  world: World;
  viewport: HTMLElement;
  bb: Breadboard3D;
  dmm3d: Dmm3D;
  psu3d: Psu3D;
  probes: Record<ProbeId, Holdable>;
  // Getters: cambian después de crear el recorrido.
  readonly holding: ProbeId | null;
  readonly exercise: boolean;
  setHolding(c: ProbeId | null): void;
  placeProbe(c: ProbeId, t: ProbeTarget): void;
  toggleJumper(id: string): void;
  toggleOutput(): void;
  pressDmm(b: DmmButton): void;
  setMeter(): void;
  setPsu(v: number, i: number): void;
  toGuide(): void;
}

export interface Tour {
  offer(search: string, capture: boolean): void;
  start(): void;
  focus(): void;
  hint(): string | null;
  /** Unas veces por segundo, junto con el panel. */
  update(dt: number): void;
  /** En cada cuadro, después de mover la cámara. */
  place(dt: number): void;
}

const PROBES_VIEW: CameraView = { name: "Puntas", pos: [0.095, 0.95, 0.42], target: [0.095, 0.67, 0.155], width: 0.34 };
const VIEW_DELAY = 0.6;
/** En ms: el segundo toque de un doble clic no puede hacer el paso siguiente ni cerrar el final. */
const REPEAT_GUARD = 600;
const PROBE_GRIP = 55 * MM;
const store = () => localStorage;

function viewOf(st: TourState): CameraView {
  switch (st.kind) {
    case "take":
      return st.where?.kind === "post" ? VIEWS.fuente : PROBES_VIEW;
    case "place":
    case "jumper":
      return VIEWS.protoboard;
    case "output":
    case "wait":
    case "noReading":
      return VIEWS.fuente;
    default:
      return VIEWS.multimetro;
  }
}

export function createTour(deps: TourDeps): Tour {
  const { bench, world, viewport, bb, dmm3d, psu3d, probes } = deps;
  const run = new TourRun(bench);
  const card = new TourCard(viewport, { main, alt });
  const ring = document.createElement("div");
  ring.className = "tour-ring";
  ring.hidden = true;
  ring.innerHTML = "<i></i>";
  viewport.append(ring);

  let view: CameraView | null = null;
  let viewIn = 0;
  let width = 0;
  let lastMain = -Infinity;
  const anchor = new THREE.Vector3();
  const p = new THREE.Vector3();
  let ringX = NaN;
  let ringY = NaN;

  function aim(st: TourState): void {
    if (st.kind === "dial") dmm3d.dialWorld(anchor);
    else if (st.kind === "jack") dmm3d.jackWorld("VOhm", anchor);
    else if (st.kind === "output") psu3d.outputWorld(anchor);
    else if (st.kind === "place") anchor.copy(bb.holeWorld(TOUR_HOLE[st.side]));
    else if (st.kind === "jumper") anchor.copy(bb.jumperMidWorld(st.ring) ?? anchor);
  }

  function render(delay = VIEW_DELAY): void {
    const { phase, state } = run;
    if (phase === "closed") {
      card.hide();
      ring.hidden = true;
      view = null;
      viewIn = 0;
      return;
    }
    const st = state;
    card.show(tourView(phase, st, readingText(bench.dmm.display), IS_TOUCH), st ? `${phase} ${JSON.stringify(st)}` : phase);
    if (!st) return;
    aim(st);
    const next = viewOf(st);
    if (next !== view) {
      view = next;
      viewIn = delay;
      if (!delay) go(next);
    }
  }
  /** Centra el encuadre en lo que la tarjeta deja libre: arriba de ella o, si va al costado, a su derecha. */
  function go(v: CameraView): void {
    width = viewport.clientWidth;
    const c = card.root;
    const beside = c.offsetLeft + c.offsetWidth < width * 0.6;
    world.goTo(v, beside ? { x: (c.offsetLeft + c.offsetWidth) / 2 / width, y: 0 } : { x: 0, y: (viewport.clientHeight - c.offsetTop) / 2 / viewport.clientHeight });
  }

  function start(): void {
    markSeen(store);
    run.start();
    view = null;
    render(0);
  }

  function doStep(st: TourState): void {
    deps.setHolding(null);
    switch (st.kind) {
      case "jumper":
        deps.toggleJumper(st.ring);
        break;
      case "jack":
      case "dial":
        deps.setMeter();
        break;
      case "take":
      case "place":
        deps.placeProbe(st.probe, { kind: "hole", hole: TOUR_HOLE[st.side] });
        break;
      case "output":
        deps.toggleOutput();
        break;
      case "noReading":
        if (bench.dmm.hold) deps.pressDmm("HOLD");
        if (bench.dmm.relRef !== null) deps.pressDmm("REL");
        deps.setPsu(bench.circuit.vset, bench.circuit.iset);
    }
  }

  function main(): void {
    const now = performance.now();
    if (now - lastMain < REPEAT_GUARD) return;
    lastMain = now;
    if (run.phase === "offer") start();
    else if (run.phase === "fin") {
      run.close();
      render();
      deps.toGuide();
    } else if (run.state) {
      doStep(run.state);
      update(0);
    }
  }
  function alt(): void {
    if (run.phase === "offer") markSeen(store);
    run.close();
    render();
  }

  function update(dt: number): void {
    const before = run.phase;
    if (before === "closed") return;
    run.tick(dt, deps.holding, deps.exercise);
    // Usar la mesa sin contestar también es una respuesta.
    if (before === "offer" && run.phase === "closed") markSeen(store);
    if (before === "steps" && run.phase === "fin") lastMain = performance.now();
    render();
  }

  function place(dt: number): void {
    const st = run.state;
    if (!st) return;
    // Al girar el teléfono la tarjeta cambia de lugar; el alto solo cambia también con la barra del navegador.
    if (width && viewport.clientWidth !== width) {
      width = viewport.clientWidth;
      viewIn = 0.3;
    }
    if (viewIn > 0) {
      viewIn -= dt;
      if (viewIn <= 0 && view) go(view);
    }
    if (st.ring === null) {
      ring.hidden = true;
      return;
    }
    if (st.kind === "take") {
      const g = probes[st.probe].group;
      anchor.set(0, PROBE_GRIP, 0).applyQuaternion(g.quaternion).add(g.position);
    }
    const { camera } = world;
    camera.updateMatrixWorld();
    p.copy(anchor).project(camera);
    const seen = Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1;
    if (ring.hidden === seen) ring.hidden = !seen;
    if (!seen) return;
    const x = ((p.x + 1) / 2) * viewport.clientWidth;
    const y = ((1 - p.y) / 2) * viewport.clientHeight;
    if (Math.abs(x - ringX) < 0.25 && Math.abs(y - ringY) < 0.25) return;
    ringX = x;
    ringY = y;
    ring.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  return {
    offer(search, capture) {
      if (!shouldOffer(search, capture, store)) return;
      run.offer();
      render();
    },
    start,
    focus: () => card.focus(),
    hint: () => (run.phase === "steps" && run.state ? `<span class="i">💡</span> ${tourText(run.state, IS_TOUCH)}` : null),
    update,
    place,
  };
}
