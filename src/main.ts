import "./style.css";
import * as THREE from "three";
import { BenchAudio } from "./audio";
import { Breadboard3D } from "./scene/breadboard3d";
import { Dmm3D, type DmmButton } from "./scene/dmm3d";
import { Fgen3D, type GenButton } from "./scene/fgen3d";
import { Cable, GroundClip3D, Probe3D, ScopeProbe3D, type Holdable } from "./scene/leads";
import { Picker, type PickHit } from "./scene/picker";
import { Psu3D } from "./scene/psu3d";
import { Scope3D, type ScopeButton, type ScopeKnob } from "./scene/scope3d";
import { TRAY_BINS, TRAY_LABEL, Tray3D } from "./scene/tray3d";
import { MM, bncPose, disposeTree, shadows, std, tag } from "./scene/util";
import { BENCH_TOP, VIEWS, createWorld, loadSimReady, swapToLiteModels } from "./scene/world";
import { Bench, PROBE_IDS, type ProbeId, type ProbeTarget, type PsuPost } from "./sim/bench";
import { formatCap } from "./sim/capacitor";
import { flatFaceFront, partsOf } from "./sim/circuits";
import { DIAL_LABEL, type Jack } from "./sim/dmm";
import { WAVE_LABEL, formatFreq } from "./sim/fgen";
import type { Oscilloscope } from "./sim/scope";
import { diodeLabel } from "./ui/ivcurve";
import { colorBands, formatSI, techOf } from "./sim/resistor";
import { EXERCISE_CIRCUITS, ExerciseSession, applyExercise, exerciseKey, generateExercise, parseExerciseKey, type Exercise } from "./sim/exercise";
import { FREE_ID, PSU_PIN, SHARED_ID, clearBoard, copyOfShared, emptyFree, freeFromGuided, snapshot, type FreeCircuit, type TrayBin } from "./sim/freebuild";
import { freeHint } from "./sim/freehint";
import { BROKEN_LINK, ShareError, decodeCircuit, encodeCircuit, parseStartup } from "./sim/share";
import { esc, titleOr } from "./ui/esc";
import { FREE_TITLE, binDefaultLabel } from "./ui/freepanel";
import { Panel, type FreeInfo } from "./ui/panel";
import { Editor, holeLabel } from "./editor";
import { installCapture } from "./capture";
import { IS_TOUCH, TAP } from "./input";
import { AdaptiveResolution, QUALITY, ShadowInvalidator, detectQuality } from "./quality";

const V3 = THREE.Vector3;
const CAPTURE = new URLSearchParams(location.search).has("capture");
if (CAPTURE) document.body.classList.add("capture");
// el video se graba siempre en calidad alta
const quality = CAPTURE ? detectQuality("?calidad=alta") : detectQuality();
const bench = new Bench();
// pasos de simulación por cuadro: si no alcanzan, la simulación va en cámara lenta (solo se nota en señales rápidas)
bench.budget = CAPTURE ? { maxSteps: 40000 } : quality.lite ? { maxSteps: 8000, maxMs: 5 } : { maxSteps: 30000, maxMs: 9 };
const audio = new BenchAudio();
const viewportEl = document.getElementById("viewport")!;
const world = createWorld(viewportEl, quality, { preserveDrawingBuffer: CAPTURE });
const { scene, camera } = world;

// ------------------------------------------------------------------ instrumentos
const dmm3d = new Dmm3D();
dmm3d.group.position.set(0.255, BENCH_TOP, 0.025);
dmm3d.group.rotation.y = -0.38;
scene.add(dmm3d.group);

const psu3d = new Psu3D();
psu3d.group.position.set(-0.36, BENCH_TOP, -0.075);
psu3d.group.rotation.y = 0.3;
scene.add(psu3d.group);

const scope3d = new Scope3D();
// pantalla del osciloscopio: subir una textura de 800×480 cuesta, sobre todo en los celulares, así que
// se redibuja según cuánto se ve (fuera de cuadro, nada; chiquita, pocas veces por segundo)
const SCOPE_FPS = quality.lite ? 15 : 25;
let scopePanelVisible = false;
if (typeof IntersectionObserver === "function")
  new IntersectionObserver((entries) => (scopePanelVisible = entries.some((e) => e.isIntersecting))).observe(scope3d.screen);
const scopeCenter = new THREE.Vector3();
const frustum = new THREE.Frustum();
const projM = new THREE.Matrix4();
function scopeRedrawRate(): number {
  if (CAPTURE || scopePanelVisible) return SCOPE_FPS;
  scope3d.group.getWorldPosition(scopeCenter);
  scopeCenter.y += 0.1;
  projM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projM);
  if (!frustum.containsPoint(scopeCenter)) return 0;
  const d = camera.position.distanceTo(scopeCenter);
  const px = (0.152 * viewportEl.clientHeight) / (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  return px < 260 ? 6 : px < 520 ? Math.min(12, SCOPE_FPS) : SCOPE_FPS;
}
scope3d.group.position.set(-0.035, BENCH_TOP, -0.165);
scope3d.group.rotation.y = 0.05;
scene.add(scope3d.group);

const fgen3d = new Fgen3D();
fgen3d.group.position.set(0.5, BENCH_TOP, -0.13);
fgen3d.group.rotation.y = -0.5;
scene.add(fgen3d.group);

const bb = new Breadboard3D();
bb.group.position.set(-0.02, BENCH_TOP, 0.1);
scene.add(bb.group);
bb.build(bench.circuit, bench);

// bandeja de piezas del armado libre (oculta fuera de él; en el teléfono no se arma, así que ni existe). Va adelante a
// la derecha del protoboard: justo a la derecha la cruzarían los cables del generador y del multímetro, que van por
// detrás, y más adelante quedan las puntas en reposo.
const tray = IS_TOUCH ? null : new Tray3D();
if (tray) {
  tray.group.position.set(0.082, BENCH_TOP, 0.163);
  scene.add(tray.group);
}
/** Editor del armado libre (solo en escritorio, como la bandeja). */
const editor = tray ? new Editor({ bench, bb, tray, toast, changed: freeChanged, hidden: () => valuesHidden() }) : null;
/** Compartimento de la bandeja por id de selección, para no armar cadenas al mover el puntero. */
const TRAY_PICK = new Map<string, TrayBin>(TRAY_BINS.map((b) => [`tray:${b}`, b]));

const probes: Record<ProbeId, Holdable> = {
  red: new Probe3D("red", "#c8261f"),
  black: new Probe3D("black", "#1b1b1b"),
  ch1: new ScopeProbe3D("ch1", "#f2d21b"),
  ch2: new ScopeProbe3D("ch2", "#27d3f5"),
  sgnd: new GroundClip3D(),
};
for (const p of PROBE_IDS) scene.add(probes[p].group);
const cables = {
  red: new Cable("#c8261f", 1.8 * MM, BENCH_TOP),
  black: new Cable("#1b1b1b", 1.8 * MM, BENCH_TOP),
  psuRed: new Cable("#c62a22", 1.6 * MM, BENCH_TOP),
  psuBlack: new Cable("#1b1b1b", 1.6 * MM, BENCH_TOP),
  ch1: new Cable("#2c2f34", 2.1 * MM, BENCH_TOP),
  ch2: new Cable("#2c2f34", 2.1 * MM, BENCH_TOP),
  sgnd: new Cable("#161616", 0.7 * MM, BENCH_TOP),
  genRed: new Cable("#c62a22", 1.4 * MM, BENCH_TOP),
  genBlack: new Cable("#1b1b1b", 1.4 * MM, BENCH_TOP),
};
for (const c of Object.values(cables)) scene.add(c.mesh);

// cables de la fuente al protoboard (terminan en un pin en los rieles)
const UP = new V3(0, 1, 0);
/** Largo del pin con su funda: el cable entra por arriba, a esta distancia de la punta. */
const PIN_TOP = 16.5 * MM;
/** Pin con funda de la punta de un cable: la punta en el origen y la funda hacia +Y. */
function pinGroup(color: string): THREE.Group {
  const g = new THREE.Group();
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.32 * MM, 0.32 * MM, 9 * MM, 8), std("#cfd2d6", 0.3, 0.9));
  pin.position.y = -1 * MM;
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(1.6 * MM, 2.0 * MM, 13 * MM, 16), std(color, 0.5));
  boot.position.y = 10 * MM;
  g.add(pin, boot);
  shadows(g, true, false);
  return g;
}
function makePin(color: string, hole: string): THREE.Vector3 {
  const g = pinGroup(color);
  g.position.copy(bb.holeWorld(hole));
  scene.add(g);
  return g.position.clone().addScaledVector(UP, PIN_TOP);
}
const pinTop = { "psu+": makePin("#c62a22", PSU_PIN["psu+"]), "psu-": makePin("#1b1b1b", PSU_PIN["psu-"]) };

// cable del generador: del BNC a una pinza por cable, clavada en el protoboard o, si el circuito todavía no la usa
// (armado libre), en reposo sobre la mesa delante del generador
const genPins = new THREE.Group();
scene.add(genPins);
/** Cada pinza del generador (su grupo, para poder tomarla desde la escena) y por dónde y hacia dónde le entra el cable. */
const genClips: Record<"pos" | "neg", { group: THREE.Group | null; end: THREE.Vector3; dir: THREE.Vector3 }> = {
  pos: { group: null, end: new V3(), dir: new V3() },
  neg: { group: null, end: new V3(), dir: new V3() },
};
/** Pinza sin colocar: acostada sobre la mesa unos centímetros delante del BNC, con la funda hacia el generador. */
function genClipRest(which: "pos" | "neg"): { at: THREE.Vector3; dir: THREE.Vector3 } {
  const bnc = fgen3d.bncWorld(bncPose());
  const fwd = bnc.dir.setY(0).normalize();
  const side = fwd.clone().cross(UP);
  const at = bnc.pos.addScaledVector(fwd, 0.085).addScaledVector(side, which === "pos" ? -0.011 : 0.011);
  // un poco abiertas, como quedan al soltarlas; la funda (Ø 4 mm) apoyada en la mesa
  const dir = fwd.negate().applyAxisAngle(UP, which === "pos" ? 0.22 : -0.22);
  return { at: at.setY(BENCH_TOP + 2 * MM), dir };
}
function buildGenPins(): void {
  disposeTree(genPins);
  genPins.clear();
  const g = bench.circuit.gen;
  for (const which of ["pos", "neg"] as const) {
    const clip = genClips[which];
    clip.group = null;
    if (!g) continue;
    const pin = pinGroup(which === "pos" ? "#c62a22" : "#1b1b1b");
    const hole = g[which];
    if (hole) {
      pin.position.copy(bb.holeWorld(hole));
      clip.dir.copy(UP);
    } else {
      const rest = genClipRest(which);
      pin.position.copy(rest.at);
      pin.quaternion.setFromUnitVectors(UP, rest.dir);
      clip.dir.copy(rest.dir);
    }
    clip.end.copy(pin.position).addScaledVector(clip.dir, PIN_TOP);
    // se toman con un clic en el armado libre (fuera de él, `skip` las ignora y el rayo sigue hasta el agujero)
    tag(pin, `genclip:${which}`);
    clip.group = pin;
    genPins.add(pin);
  }
  cables.genRed.mesh.visible = !!genClips.pos.group;
  cables.genBlack.mesh.visible = !!genClips.neg.group;
}
buildGenPins();

// posición de reposo de las puntas sobre la mesa
const REST: Record<ProbeId, { tip: THREE.Vector3; dir: THREE.Vector3 }> = {
  red: { tip: new V3(0.125, BENCH_TOP + 0.0035, 0.228), dir: new V3(0.62, 0.06, -0.36).normalize() },
  black: { tip: new V3(0.14, BENCH_TOP + 0.0035, 0.206), dir: new V3(0.66, 0.06, -0.3).normalize() },
  ch1: { tip: new V3(-0.16, BENCH_TOP + 0.0045, 0.2), dir: new V3(0.25, 0.05, -0.97).normalize() },
  ch2: { tip: new V3(-0.125, BENCH_TOP + 0.0045, 0.212), dir: new V3(0.3, 0.05, -0.95).normalize() },
  sgnd: { tip: new V3(-0.185, BENCH_TOP + 0.003, 0.17), dir: new V3(0.2, 0.08, -0.97).normalize() },
};

function probePose(c: ProbeId, t: ProbeTarget, hover = false): { tip: THREE.Vector3; dir: THREE.Vector3 } {
  if (!t) return REST[c];
  const side = c === "red" || c === "ch2" ? 1 : -1;
  if (t.kind === "hole") {
    const tip = bb.holeWorld(t.hole, hover ? -3 : c === "sgnd" ? 0.5 : 1.5);
    // mangos inclinados hacia atrás y hacia afuera para no tapar el protoboard; los del osciloscopio, hacia él
    // las del osciloscopio, inclinadas hacia atrás y a la derecha, del lado de los BNC (paradas, o hacia
    // la izquierda, taparían la pantalla)
    if (c === "ch1" || c === "ch2") return { tip, dir: (c === "ch1" ? new V3(0.42, 0.62, -0.66) : new V3(0.62, 0.6, -0.5)).normalize() };
    if (c === "sgnd") return { tip, dir: new V3(0, 1, -0.25).normalize() };
    return { tip, dir: new V3(0.5 * side, 1, -0.6).normalize() };
  }
  const { pos, dir } = psu3d.postWorld(t.post);
  if (hover) pos.addScaledVector(dir, 3 * MM);
  return { tip: pos, dir: dir.clone().add(new V3(0.12 * side, 0.55, 0)).normalize() };
}

// ------------------------------------------------------------------ UI
const toasts = document.getElementById("toasts")!;
/**
 * Aviso que se va solo. Con `action` suma un botón (el texto se escapa acá) que corre `run` y cierra el aviso, y `ms`
 * es cuánto dura: tiene que dar tiempo a leer y decidir.
 */
function toast(html: string, kind: "info" | "bad" | "ok" = "info", opts: { ms?: number; action?: { label: string; run: () => void } } = {}): void {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = opts.action ? `${html} <button class="toast-act">${esc(opts.action.label)}</button>` : html;
  const { action } = opts;
  if (action)
    el.querySelector(".toast-act")!.addEventListener("click", () => {
      el.remove();
      action.run();
    });
  toasts.appendChild(el);
  const ms = opts.ms ?? 4200;
  setTimeout(() => el.classList.add("out"), ms);
  setTimeout(() => el.remove(), ms + 600);
}

let holding: ProbeId | null = null;
let preview: ProbeTarget = null;
const HOLD_NAME: Record<ProbeId, string> = { red: "la punta roja", black: "la punta negra", ch1: "la punta CH1", ch2: "la punta CH2", sgnd: "la pinza de masa" };

function setHolding(c: ProbeId | null): void {
  // tomar una punta suelta lo que se tenga del armado libre
  if (c) editor?.cancel();
  holding = c;
  preview = null;
  bb.showMarker(null);
  syncHoldClass();
}
/** El cursor en cruz mientras se sostiene una punta o algo del armado libre. */
function syncHoldClass(): void {
  document.body.classList.toggle("holding", holding !== null || !!editor?.hold);
}

function placeProbe(c: ProbeId, t: ProbeTarget): void {
  bench.probes[c] = t;
  bench.refreshDmm();
  audio.click();
  freeTouched();
}

/** Ajuste del osciloscopio desde el panel, las perillas o los botones. */
function scopeDo(fn: (s: Oscilloscope) => void): void {
  fn(bench.scope);
  audio.click();
  freeTouched();
}

/** Dónde quedaron el colector, la base y el emisor de un transistor, y si la cara plana mira hacia el alumno. */
function bjtPlacement(id: string): { c: string; b: string; e: string; front: boolean } {
  const def = partsOf(bench.circuit, "bjt").find((q) => q.id === id)!;
  const holes = bench.bjtHoles(def);
  return { ...holes, front: flatFaceFront(bench.bjts.get(id)!.model.pinout, holes) };
}

// ------------------------------------------------------------------ ejercicios
/** Ejercicio en curso: valores tapados y corrección automática (null en la práctica guiada). */
let session: ExerciseSession | null = null;
/** Práctico compartido abierto desde un link: sigue en memoria aunque se elija otro circuito del selector. */
let shared: FreeCircuit | null = null;
/** Si la mesa tapa los valores (cinta, carteles, panel): en un ejercicio o en un práctico compartido con los valores tapados. */
function valuesHidden(): boolean {
  return session !== null || (bench.circuit.id === SHARED_ID && shared?.hidden === true);
}
const randomSeed = () => 1000 + Math.floor(Math.random() * 9000);
/** Semilla de un circuito libre nuevo (sus valores reales; viaja en el link). */
const freeSeed = () => Math.floor(Math.random() * 1e9);
const exerciseUrl = (ex: Exercise) => `${location.origin}${location.pathname}?ejercicio=${exerciseKey(ex)}`;
/** Texto del link del práctico abierto, para que la URL lo vuelva a llevar al elegirlo de nuevo en el selector. */
let sharedLink = "";
/** Links del armado libre en curso (los de la última URL sincronizada). */
let freeLinks = { shareUrl: "", editUrl: "" };
let urlTimer = 0;
/** Cada sincronización anula las pendientes: un link libre que termina de armarse tarde no pisa otro estado. */
let urlSeq = 0;
/**
 * La URL de la página lleva lo que hay en la mesa, así recargar o compartirla arma lo mismo: el ejercicio
 * (`?ejercicio=`), el práctico abierto (`?practico=`, con el texto del link original) o el armado libre (`?armado=`,
 * que se arma comprimido un rato después del último cambio). Un circuito guía no lleva ninguno.
 */
function syncUrl(): void {
  clearTimeout(urlTimer);
  const seq = ++urlSeq;
  if (editor?.active) {
    urlTimer = window.setTimeout(() => void writeFreeUrl(seq), 300);
    return;
  }
  writeUrl(session ? ["ejercicio", exerciseKey(session.ex)] : bench.circuit.id === SHARED_ID && sharedLink ? ["practico", sharedLink] : null);
}
function writeUrl(param: [string, string] | null): void {
  const q = new URLSearchParams(location.search);
  for (const k of ["ejercicio", "practico", "armado"]) q.delete(k);
  if (param) q.set(param[0], param[1]);
  const qs = q.toString();
  history.replaceState(null, "", `${location.pathname}${qs ? `?${qs}` : ""}${location.hash}`);
}
/** El circuito libre como está en la mesa, con los instrumentos; con algo tomado de la mesa, como estaba antes de tomarlo. */
function freeAsBuilt(): FreeCircuit | null {
  if (!editor?.fc) return null;
  const h = editor.hold;
  return snapshot(bench, h && h.kind !== "bin" ? h.before : editor.fc);
}
/** El link del circuito y los dos que salen de él: el que se comparte (`?practico=`) y el de seguir editando (`?armado=`). Tira si no valida. */
async function freeLinksOf(fc: FreeCircuit): Promise<{ payload: string; links: typeof freeLinks }> {
  const payload = await encodeCircuit(fc);
  const base = `${location.origin}${location.pathname}`;
  return { payload, links: { shareUrl: `${base}?practico=${payload}`, editUrl: `${base}?armado=${payload}` } };
}
const NO_LINKS = { shareUrl: "", editUrl: "" };
async function writeFreeUrl(seq: number): Promise<void> {
  const fc = freeAsBuilt();
  if (!fc) return;
  let made: Awaited<ReturnType<typeof freeLinksOf>> | null = null;
  try {
    made = await freeLinksOf(fc);
  } catch (e) {
    // un circuito que no valida no da link: queda la URL anterior y el panel no muestra links (el motivo, solo al compartir)
    if (import.meta.env.DEV) console.warn("armado libre sin link:", e);
  }
  if (seq !== urlSeq || !editor?.active || !editor.fc) return;
  if (made) writeUrl(["armado", made.payload]);
  freeLinks = made?.links ?? NO_LINKS;
  panel.setFree(freeInfo(editor.fc));
}
/** «Compartir»: arma los dos links del circuito como está ahora y copia el de compartir. Si no valida, avisa por qué (es del autor) y no muestra links. */
async function shareFree(): Promise<void> {
  const fc = freeAsBuilt();
  if (!fc) return;
  let made: Awaited<ReturnType<typeof freeLinksOf>>;
  try {
    made = await freeLinksOf(fc);
  } catch (e) {
    // el motivo describe el circuito del que arma (un tope pasado, por ejemplo) y lo ayuda a corregirlo; es texto de la
    // app, pero se escapa igual. Del lado que abre un link, en cambio, el motivo no se muestra nunca.
    if (editor?.active && editor.fc) {
      freeLinks = NO_LINKS;
      panel.setFree(freeInfo(editor.fc));
    }
    toast(`<b>No se pudo armar el link.</b> ${esc(e instanceof Error ? e.message : String(e))}`, "bad");
    return;
  }
  if (!editor?.active || !editor.fc) return;
  freeLinks = made.links;
  panel.setFree(freeInfo(editor.fc));
  await shareText(made.links.shareUrl, "link");
}
/** Algo de la mesa cambió (instrumentos, puntas, puentes, cursores): en el armado libre la URL lo guarda. */
function freeTouched(): void {
  if (editor?.active) syncUrl();
}
function freeInfo(fc: FreeCircuit): FreeInfo {
  return { title: fc.def.name, tasks: fc.def.tasks, hidden: fc.hidden, ...freeLinks };
}
/** El editor aplicó una edición (o entró al armado libre): pinzas, panel y URL. */
function freeChanged(fc: FreeCircuit): void {
  buildGenPins();
  panel.setFree(freeInfo(fc));
  panel.render();
  // la pista enseguida: si la sección queda vacía hasta el próximo cuadro, al llenarse el panel se corre (se edita seguido)
  panel.setHint(computeHint());
  syncHoldClass();
  syncUrl();
}
/** Entra al armado libre con este circuito (la mesa se arma desde cero, con la bandeja y la vista «Armado»). */
function enterFree(fc: FreeCircuit): void {
  if (!editor) return;
  if (session) {
    session = null;
    panel.setExercise(null);
  }
  setHolding(null);
  editor.start(fc);
  world.goTo(VIEWS.armado);
}
/** El circuito libre que reemplazó la última «Editar una copia» (una sola ranura): el aviso de la copia trae un botón para volver a él. */
let prevFree: FreeCircuit | null = null;
function restoreFree(fc: FreeCircuit): void {
  // el botón vale una sola vez, y solo para el reemplazo más reciente
  if (prevFree !== fc) return;
  prevFree = null;
  enterFree(fc);
  toast(`Volviste a «${esc(titleOr(fc.def.name, FREE_TITLE))}».`, "info");
}
/** Sale del armado libre antes de armar otra cosa (el circuito libre queda en memoria para volver). */
function leaveFree(): void {
  if (editor?.active) editor.stop();
}
function rebuildBoard(hidden = valuesHidden()): void {
  bb.build(bench.circuit, bench, hidden);
  buildGenPins();
  setHolding(null);
}
function startExercise(circuit: string, seed: number): void {
  leaveFree();
  const ex = generateExercise(circuit, seed);
  applyExercise(bench, ex);
  session = new ExerciseSession(ex);
  rebuildBoard();
  panel.setExercise(session, exerciseUrl(ex));
  panel.render();
  syncUrl();
}
function exitExercise(): void {
  session = null;
  bench.loadCircuit(bench.circuit.id);
  rebuildBoard();
  panel.setExercise(null);
  panel.render();
  syncUrl();
}
/**
 * Arma el práctico de un link con los instrumentos como venían (sus valores reales salen de la semilla del link).
 * `link` es el texto del link, para que la URL lo siga llevando.
 */
function openShared(fc: FreeCircuit, link: string): void {
  leaveFree();
  if (session) {
    session = null;
    panel.setExercise(null);
  }
  bench.loadCircuit({ ...fc.def, id: SHARED_ID });
  rebuildBoard(fc.hidden);
  // recién con la mesa armada: si algo fallara antes, el práctico anterior sigue siendo el de la memoria
  shared = fc;
  sharedLink = link;
  panel.setShared({ title: fc.def.name, hidden: fc.hidden });
  panel.render();
  syncUrl();
}
const COPIED = {
  resumen: { done: "Resumen copiado: pegalo donde quieras.", fail: "No pude copiarlo: abrí «Ver el resumen» y copialo a mano." },
  link: { done: "Link para compartir copiado: pegalo donde quieras.", fail: "No pude copiarlo: elegilo en el campo de la sección «Armado» y copialo a mano." },
};
/** En el celular, la hoja de compartir del sistema; si no, al portapapeles. `what` dice qué se copia, para el aviso. */
async function shareText(text: string, what: keyof typeof COPIED = "resumen"): Promise<void> {
  if (IS_TOUCH && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Mesa de electrónica 3D", text });
      return;
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast(COPIED[what].done, "ok");
  } catch {
    toast(COPIED[what].fail, "info");
  }
}

const panel = new Panel(
  bench,
  {
  loadCircuit(id) {
    if (id === FREE_ID && editor) {
      enterFree(editor.fc ?? emptyFree(freeSeed()));
      return;
    }
    if (id === SHARED_ID && shared) {
      openShared(shared, sharedLink);
      return;
    }
    leaveFree();
    if (session) {
      if (EXERCISE_CIRCUITS.includes(id)) {
        startExercise(id, randomSeed());
        return;
      }
      // sin ejercicio para ese circuito: vuelve a la práctica guiada
      session = null;
      panel.setExercise(null);
      toast("Ese circuito es solo de práctica guiada: volviste a los valores a la vista.", "info");
    }
    bench.loadCircuit(id);
    rebuildBoard();
    panel.render();
    syncUrl();
  },
  setMode(mode) {
    if (mode === "exercise") startExercise(bench.circuit.id, randomSeed());
    else exitExercise();
  },
  newExercise() {
    if (session) startExercise(session.ex.circuit, randomSeed());
  },
  share(text, what) {
    void shareText(text, what);
  },
  copyToFree() {
    if (!editor || session) return;
    // lo que la copia reemplaza se guarda un rato (sin ventana que frene la mesa): el aviso trae un botón para volver
    const old = editor.fc;
    prevFree = old && old.def.parts.length + old.def.jumpers.length > 0 ? old : null;
    const replaced = prevFree;
    const fromShared = bench.circuit.id === SHARED_ID ? shared : null;
    const fc = fromShared ? copyOfShared(fromShared, freeSeed()) : freeFromGuided(bench, freeSeed());
    enterFree(fc);
    const what = !fromShared
      ? "Copia lista para editar. Sus valores reales son otros: cada pieza es otra muestra del lote."
      : fromShared.hidden
        ? "Copia lista para editar, con los valores a la vista. Los valores reales son otros: se sortearon de nuevo."
        : "Copia lista para editar, con los mismos valores reales del práctico.";
    if (!replaced) {
      toast(what, "ok");
      return;
    }
    const name = titleOr(replaced.def.name, FREE_TITLE);
    toast(`${what}<br>Reemplazó a «${esc(name)}» en el armado libre.`, "ok", { ms: 12000, action: { label: `Volver a «${name}»`, run: () => restoreFree(replaced) } });
  },
  setFreeMeta(m) {
    if (!editor?.active) return;
    // no es una edición del protoboard: no se rearma nada ni el panel (el campo que se escribe no se pierde); la URL, con la demora de siempre
    editor.setMeta(m);
    panel.setFree(freeInfo(editor.fc!));
    freeTouched();
  },
  shareFree() {
    void shareFree();
  },
  undoFree() {
    if (!editor?.active) return;
    if (!editor.canUndo) {
      toast("No hay nada para deshacer.", "info");
      return;
    }
    audio.click();
    editor.undo();
    syncHoldClass();
  },
  clearFree() {
    if (!editor?.active) return;
    const before = editor.fc;
    editor.edit(clearBoard);
    if (editor.fc === before) toast("El protoboard ya está vacío.", "info");
    else {
      audio.click();
      toast("Protoboard vacío. <kbd>Ctrl</kbd>+<kbd>Z</kbd> lo trae de vuelta.", "ok");
    }
    syncHoldClass();
  },
  removePart(id) {
    if (!editor?.active) return;
    audio.click();
    editor.remove(id);
  },
  pickGenClip(which) {
    if (!editor?.active) return;
    audio.unlock();
    // con una punta del multímetro en la mano, los clics de la mesa serían de ella
    setHolding(null);
    editor.pickGen(which);
    audio.click();
    syncHoldClass();
  },
  view(name) {
    world.goTo(VIEWS[name]);
  },
  toggleJumper(id) {
    toggleJumper(id);
  },
  setResistor(id, spec) {
    if (editor?.active) editor.setValue(id, { ...spec });
    else bench.setResistor(id, spec);
  },
  replaceResistor(id) {
    if (editor?.active) editor.replace(id);
    else bench.setResistor(id, { ...bench.parts.get(id)!.spec });
    toast(`${id} reemplazado por otro del mismo valor (otra muestra del lote).`, "ok");
  },
  setDiode(id, type) {
    if (editor?.active) editor.setValue(id, { type });
    else {
      bench.setDiode(id, type);
      bench.refreshDmm();
    }
  },
  flipDiode(id) {
    audio.click();
    if (editor?.active) {
      // en el armado libre la orientación está en las patas
      editor.flip(id);
      const { a, k } = bench.diodeHoles(partsOf(bench.circuit, "diode").find((d) => d.id === id)!);
      toast(`${id} dado vuelta: ahora el ánodo está en ${a} y el cátodo en ${k}.`, "info");
      return;
    }
    bench.flipDiode(id);
    bench.refreshDmm();
    const d = bench.diodes.get(id)!;
    toast(`${id} dado vuelta: ahora está ${d.reversed ? "en <b>inversa</b> (el cátodo hacia el +)" : "en <b>directa</b> (como estaba)"}.`, "info");
  },
  replaceDiode(id) {
    if (editor?.active) editor.replace(id);
    else {
      bench.setDiode(id);
      bench.refreshDmm();
    }
    toast(`${id} reemplazado por uno nuevo (otra muestra del lote).`, "ok");
  },
  dmmButton(b) {
    pressDmm(b);
  },
  setDial(d) {
    bench.dmm.setDial(d);
    bench.refreshDmm();
  },
  setJack(j) {
    bench.dmm.red = j;
    bench.refreshDmm();
  },
  setPsu(v, i) {
    if (v !== null && isFinite(v)) bench.psu.setVoltage(v, bench.time);
    if (i !== null && isFinite(i)) bench.psu.setCurrent(i, bench.time);
    panel.syncPsuInputs();
    freeTouched();
  },
  toggleOutput() {
    toggleOutput();
  },
  replaceFuse(which) {
    (which === "mA" ? bench.dmm.fuseMa : bench.dmm.fuseA).replace();
    toast(`Fusible de ${which === "mA" ? "mA (440 mA)" : "10 A (11 A)"} reemplazado.`, "ok");
  },
  stowProbes() {
    bench.probes.red = null;
    bench.probes.black = null;
    setHolding(null);
  },
  setGen(p) {
    const g = bench.gen;
    if (p.wave) {
      g.setWave(p.wave);
      fgen3d.pressButton(p.wave === "sine" ? "SINE" : p.wave === "square" ? "SQUARE" : "TRI");
    }
    if (p.freq !== undefined) g.setFreq(p.freq);
    if (p.vpp !== undefined) g.setVpp(p.vpp);
    if (p.offset !== undefined) g.setOffset(p.offset);
    if (p.output !== undefined) {
      g.setOutput(p.output);
      fgen3d.pressButton("OUTPUT");
    }
    bench.refreshDmm();
    audio.click();
    freeTouched();
  },
  scope(fn) {
    scopeDo(fn);
  },
  setCap(id, nominal) {
    if (editor?.active) editor.setValue(id, { nominal });
    else {
      bench.setCapacitor(id, nominal);
      bench.refreshDmm();
    }
  },
  flipCap(id) {
    if (editor?.active) {
      editor.flip(id);
      audio.click();
      const { p, n } = bench.capHoles(partsOf(bench.circuit, "capacitor").find((c) => c.id === id)!);
      toast(`${id} dado vuelta: la pata <b>+</b> quedó en ${p} y la <b>−</b> en ${n}.`, "info");
      return;
    }
    bench.flipCapacitor(id);
    bench.refreshDmm();
    audio.click();
    const c = bench.caps.get(id)!;
    toast(c.reversed ? `${id} dado vuelta: la pata <b>−</b> quedó del lado positivo. Un electrolítico al revés conduce y se calienta.` : `${id} otra vez con la polaridad correcta.`, c.reversed ? "bad" : "info");
  },
  dischargeCap(id) {
    bench.dischargeCapacitor(id);
    audio.click();
    toast(`${id} descargado (un corto entre las patas con el destornillador).`, "ok");
  },
  replaceCap(id) {
    if (editor?.active) editor.replace(id);
    else {
      bench.setCapacitor(id);
      bench.refreshDmm();
    }
    toast(`${id} reemplazado por uno nuevo (descargado, otra muestra del lote).`, "ok");
  },
  setBjt(id, type) {
    // en el armado libre el cambio de pinout cambia las patas C y E del circuito (ver setPartValue)
    if (editor?.active) editor.setValue(id, { type });
    else {
      bench.setBjt(id, type);
      bench.refreshDmm();
    }
    const order = bench.bjts.get(id)!.model.pinout.map((x) => x.toUpperCase()).join("-");
    const { c, e } = bjtPlacement(id);
    toast(`${id} cambiado por un ${type} en los mismos agujeros, con la cara plana para el mismo lado. Su pinout es ${order}: ahora C está en ${c} y E en ${e}.`, "info");
  },
  flipBjt(id) {
    if (editor?.active) editor.flip(id);
    else {
      bench.flipBjt(id);
      bench.refreshDmm();
    }
    audio.click();
    const { c, b, e, front } = bjtPlacement(id);
    toast(`${id} dado vuelta: la cara plana quedó ${front ? "hacia vos" : "para atrás"}. Ahora C está en ${c}, B en ${b} y E en ${e}.`, "info");
  },
  replaceBjt(id) {
    if (editor?.active) editor.replace(id);
    else {
      bench.setBjt(id);
      bench.refreshDmm();
    }
    toast(`${id} reemplazado por otro ${bench.bjts.get(id)!.type} (otra muestra del lote: otro β).`, "ok");
  },
  setPot(id, pos) {
    // la posición del cursor no es una edición: la toma `snapshot` al armar el link
    bench.setPot(id, pos);
    bench.refreshDmm();
    freeTouched();
  },
  setPotNominal(id, nominal) {
    if (editor?.active) {
      if (nominal === undefined) editor.replace(id);
      else editor.setValue(id, { nominal });
    } else {
      bench.setPotNominal(id, nominal);
      bench.refreshDmm();
    }
    if (nominal === undefined) toast(`${id} reemplazado por otro del mismo valor (otra muestra: ±20 %).`, "ok");
  },
  pickProbe(c) {
    audio.unlock();
    setHolding(c);
  },
  toggleMute() {
    audio.muted = !audio.muted;
    return audio.muted;
  },
  },
  scope3d.screen,
);

function toggleJumper(id: string): void {
  const now = !bench.jumperPresent.get(id);
  bench.jumperPresent.set(id, now);
  bench.refreshDmm();
  audio.click();
  freeTouched();
}
function toggleOutput(): void {
  bench.psu.output = !bench.psu.output;
  psu3d.pressOutput();
  audio.click();
}
function pressDmm(b: DmmButton): void {
  if (b === "SELECT") bench.dmm.pressSelect();
  else if (b === "RANGE") bench.dmm.pressRange();
  else if (b === "HOLD") bench.dmm.pressHold();
  else bench.dmm.pressRel();
  dmm3d.pressButton(b);
  bench.refreshDmm();
  audio.click();
}

bench.on((e) => {
  if (e.kind === "fuse") {
    audio.pop(1);
    toast(`<b>¡Se quemó el fusible de ${e.which === "mA" ? "mA" : "10 A"}!</b> Pasó demasiada corriente por la borna ${e.which === "mA" ? "mA" : "10A"}. Cambialo en el panel.`, "bad");
  } else if (e.kind === "burn") {
    audio.pop(0.7);
    toast(`<b>${e.id} se quemó</b> (circuito abierto). Superó largamente su potencia nominal.`, "bad");
  } else if (e.kind === "diodeBurn") {
    audio.pop(e.led ? 0.5 : 0.8);
    const part = bench.diodes.get(e.id)!;
    toast(
      e.led
        ? `<b>${e.id} se quemó</b> (circuito abierto): llegó a ${formatSI(e.peak, "A", 2)} y aguanta ${formatSI(part.model.ifMax, "A")}. Sin resistencia en serie, la corriente la limita solo la fuente. Reemplazalo en el panel.`
        : `<b>${e.id} se quemó</b> (circuito abierto): la juntura pasó su temperatura máxima con ${formatSI(e.peak, "A", 2)}.`,
      "bad",
    );
  } else if (e.kind === "bjtBurn") {
    audio.pop(0.7);
    const part = bench.bjts.get(e.id)!;
    toast(
      `<b>${e.id} se quemó</b> (quedó abierto): disipó más de lo que aguanta la cápsula TO-92 (${formatSI(part.model.pd, "W")} a 25 °C) y la juntura pasó los ${part.model.tjMax} °C. Llegó a ${formatSI(e.peak, "A", 2)} de colector.`,
      "bad",
    );
  } else if (e.kind === "capBurst") {
    audio.pop(0.9);
    toast(`<b>${e.id} se infló</b>: la fuga con la polaridad invertida lo calentó hasta abrir la válvula de seguridad. Quedó abierto: reemplazalo en el panel.`, "bad");
  } else if (e.kind === "smoke") {
    toast(`<b>${e.id} está humeando</b>: disipa más potencia de la que soporta.`, "bad");
  } else if (e.kind === "cc" && e.on) {
    toast("La fuente entró en <b>CC</b> (limitación de corriente).", "info");
  }
});

// ------------------------------------------------------------------ picking
function nearestOf(holes: string[], point: THREE.Vector3): string {
  let best = holes[0];
  let bd = Infinity;
  for (const h of holes) {
    const d = bb.holeWorld(h).distanceTo(point);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

const boardPlane = new THREE.Plane();
function holeUnderRay(maxMM = 1.3): string | null {
  const top = bb.holeWorld("1a");
  boardPlane.setFromNormalAndCoplanarPoint(new V3(0, 1, 0), top);
  const hit = picker.lastRay.intersectPlane(boardPlane, new V3());
  return hit ? bb.nearestHole(hit, maxMM) : null;
}

// ------------------------------------------------------------------ armado libre: clics y carteles
/** Agujero apuntado con algo del armado libre en la mano: el que está bajo el cursor (detrás de las piezas, incluso). */
function editHole(p: PickHit | null): string | null {
  // sobre un instrumento no hay agujero; 1,8 mm cubre todo el protoboard (la mitad de la diagonal entre agujeros)
  if (onInstrument(p)) return null;
  return holeUnderRay(1.8);
}
/** ¿Apunta a un instrumento? (a algo que no es el protoboard ni una pieza o un puente puestos en él) */
function onInstrument(p: PickHit | null): boolean {
  return p !== null && p.id !== "breadboard" && !/^(resistor|diode|cap|bjt|pot|jumper):/.test(p.id);
}
/** El último agujero que vio `move`: el cartel que se pide enseguida es el del mismo puntero. */
let editHoleNow: string | null = null;
/** Lo que da cada compartimento (de la pieza que se toma, ver `binDefaultLabel`). */
const BIN_DEFAULT = Object.fromEntries(TRAY_BINS.map((b) => [b, binDefaultLabel(b)])) as Record<TrayBin, string>;
/** Cartel de la bandeja con algo en la mano: qué pasa si se hace clic ahí. */
function trayDropLabel(): string {
  const h = editor!.hold!;
  if (h.kind === "bin") return `<span class="k">Clic: devolverla a la bandeja</span>`;
  if (h.kind === "gen") return `<span class="k">Clic: dejar la pinza sin colocar</span>`;
  // un puente es «lo» y una pieza, «la»
  const jumper = h.before.def.jumpers.some((j) => j.id === h.id);
  return `<span class="k">Clic: descartar ${h.id} (sale del circuito; <kbd>Ctrl</kbd>+<kbd>Z</kbd> ${jumper ? "lo" : "la"} trae)</span>`;
}
/** Carteles propios del armado libre sin nada en la mano (null: el de siempre). */
function freeLabel(p: PickHit): string | null {
  const id = p.id;
  const bin = TRAY_PICK.get(id);
  if (bin) return `<b>${TRAY_LABEL[bin]}</b> · ${BIN_DEFAULT[bin]}<br><span class="k">Clic: tomar ${bin === "jumper" ? "un cable" : "una pieza"} (el valor se cambia después en el panel)</span>`;
  if (id === "tray:body") return `Bandeja de piezas<br><span class="k">Clic en un compartimento para tomar una pieza</span>`;
  if (id.startsWith("genclip:")) {
    const which = id.slice(8) as "pos" | "neg";
    const hole = bench.circuit.gen?.[which];
    return `Pinza ${which === "pos" ? "roja" : "negra"} del generador${hole ? ` en ${hole}` : " (sin colocar)"}<br><span class="k">Clic: tomarla</span>`;
  }
  if (id.startsWith("jumper:")) {
    const j = id.slice(7);
    return `Puente <b>${j}</b>${bench.jumperPresent.get(j) ? "" : " (quitado)"}<br><span class="k">Clic: tomarlo para moverlo · en el panel se quita y se pone</span>`;
  }
  return null;
}
/** Un clic en el armado libre. Devuelve false si no es del editor (instrumentos, puntas). */
function freeClick(p: PickHit | null): boolean {
  const e = editor!;
  if (e.hold) {
    if (p && (TRAY_PICK.has(p.id) || p.id === "tray:body")) e.discard();
    // un clic en un instrumento no es un error de colocación: no avisa y lo que se tiene en la mano sigue ahí
    else if (onInstrument(p)) return true;
    else e.click(editHole(p));
    if (!e.hold) audio.click();
    syncHoldClass();
    return true;
  }
  if (!p) return false;
  const id = p.id;
  const bin = TRAY_PICK.get(id);
  const placed = /^(resistor|diode|cap|bjt|pot|jumper):(.+)$/.exec(id);
  if (bin) e.pickBin(bin);
  else if (placed) e.pickPlaced(placed[2]);
  else if (id.startsWith("genclip:")) e.pickGen(id.slice(8) as "pos" | "neg");
  else return id === "tray:body";
  audio.click();
  syncHoldClass();
  return true;
}

function targetFromPick(p: PickHit | null): ProbeTarget {
  if (!p) return null;
  if (p.id === "breadboard") {
    const hole = bb.nearestHole(p.hit.point, 1.6);
    return hole ? { kind: "hole", hole } : null;
  }
  if (/^(resistor|jumper|diode|cap|bjt|pot):/.test(p.id)) {
    // primero el agujero que está realmente bajo el cursor (el rayo cortando la superficie)
    const onBoard = holeUnderRay();
    if (onBoard) return { kind: "hole", hole: onBoard };
    const holes = p.id.startsWith("resistor:")
      ? bb.resistorHoles(p.id.slice(9))
      : p.id.startsWith("diode:")
        ? bb.diodeHoles(p.id.slice(6))
        : p.id.startsWith("cap:")
          ? bb.capHoles(p.id.slice(4))
          : p.id.startsWith("bjt:")
            ? bb.bjtHoles(p.id.slice(4))
            : p.id.startsWith("pot:")
              ? bb.potHoles(p.id.slice(4))
              : (() => {
            const o = bb.jumperObjs.get(p.id.slice(7));
            return o ? [o.def.a, o.def.b] : null;
          })();
    return holes ? { kind: "hole", hole: nearestOf(holes, p.hit.point) } : null;
  }
  if (p.id.startsWith("psu:post:")) return { kind: "post", post: p.id.slice(9) as PsuPost };
  return null;
}

const KNOB_HELP = IS_TOUCH ? "Arrastrá hacia arriba o abajo" : "Rueda o arrastrar · Shift ×10 · Alt ×0,1";
const POST_LABEL: Record<PsuPost, string> = { "psu+": "Borne + (rojo)", "psu-": "Borne − (negro)", psuGnd: "Borne GND (tierra, aislado de la salida)" };
const JACK_INFO: Record<Jack, string> = {
  VOhm: "Borna VΩ·))) — tensión, resistencia y continuidad",
  mA: "Borna mA — corriente hasta 600 mA (fusible 440 mA)",
  A: "Borna 10A — corriente hasta 10 A (fusible 11 A)",
};

const SCOPE_BTN: Record<ScopeButton, string> = {
  RUN: "RUN/STOP: congela la pantalla o vuelve a adquirir",
  SINGLE: "SINGLE: espera un disparo, lo muestra y para",
  AUTO: "AUTOSET: busca escalas y base de tiempo para la señal",
  CH1: "CH1: encender/apagar el canal 1",
  CH2: "CH2: encender/apagar el canal 2",
  CPL1: "Acoplamiento de CH1: DC → AC → GND",
  CPL2: "Acoplamiento de CH2: DC → AC → GND",
  MEASURE: "MEASURE: mostrar u ocultar las mediciones automáticas",
  CURSOR: "CURSOR: cursores de tiempo → de tensión → apagados",
  CURSEL: "A/B: elige qué cursor mueve la perilla multifunción",
  TSRC: "Fuente del disparo: CH1 / CH2",
  SLOPE: "Flanco del disparo: subida / bajada",
  TMODE: "Modo de disparo: AUTO → NORMAL → SINGLE",
};
const SCOPE_KNOB: Record<ScopeKnob, (s: Oscilloscope) => string> = {
  tdiv: (s) => `Base de tiempo: <b>${formatSI(s.tdiv, "s")}/div</b>`,
  hpos: (s) => `Posición horizontal: disparo a <b>${formatSI(s.hpos, "s")}</b> del centro`,
  vdiv1: (s) => `CH1: <b>${formatSI(s.ch[0].vdiv, "V")}/div</b>`,
  vdiv2: (s) => `CH2: <b>${formatSI(s.ch[1].vdiv, "V")}/div</b>`,
  pos1: (s) => `Posición vertical CH1: <b>${s.ch[0].pos.toFixed(1).replace(".", ",")} div</b>`,
  pos2: (s) => `Posición vertical CH2: <b>${s.ch[1].pos.toFixed(1).replace(".", ",")} div</b>`,
  level: (s) => `Nivel de disparo: <b>${formatSI(s.trig.level, "V")}</b>`,
  cursor: (s) => (s.cursor.mode === "off" ? "Perilla multifunción (mueve los cursores; encendelos con CURSOR)" : `Mueve el cursor <b>${s.cursor.sel === 0 ? "A" : "B"}</b> (A/B para cambiar)`),
};
const GEN_BTN: Record<GenButton, string> = {
  SINE: "Senoidal",
  SQUARE: "Cuadrada",
  TRI: "Triangular",
  FREQ: "La perilla ajusta la frecuencia",
  AMPL: "La perilla ajusta la amplitud (Vpp a circuito abierto)",
  OFFSET: "La perilla ajusta el offset (nivel de continua)",
  OUTPUT: "OUTPUT: conecta o desconecta la salida",
};

/** Un paso de perilla del osciloscopio (dir > 0: sentido horario). */
function turnScopeKnob(k: ScopeKnob, dir: number): void {
  const s = bench.scope;
  if (k === "tdiv") s.stepTdiv(-dir);
  else if (k === "vdiv1") s.stepVdiv(0, -dir);
  else if (k === "vdiv2") s.stepVdiv(1, -dir);
  else if (k === "pos1" || k === "pos2") {
    const c = s.ch[k === "pos1" ? 0 : 1];
    c.pos = Math.max(-4, Math.min(4, Math.round((c.pos + 0.2 * dir) * 10) / 10));
  } else if (k === "hpos") s.hpos = Math.max(-5 * s.tdiv, Math.min(5 * s.tdiv, s.hpos - 0.2 * s.tdiv * dir));
  else if (k === "level") s.trig.level = Math.round((s.trig.level + 0.1 * s.ch[s.trig.src].vdiv * dir) * 1e4) / 1e4;
  else if (s.cursor.mode !== "off") {
    const key = s.cursor.sel === 0 ? "a" : "b";
    s.cursor[key] = Math.max(0, Math.min(1, s.cursor[key] + 0.004 * dir));
  }
  scope3d.turnKnob(k, dir);
}
function pressScopeButton(b: ScopeButton): void {
  const s = bench.scope;
  const cycle = <T,>(list: T[], v: T): T => list[(list.indexOf(v) + 1) % list.length];
  if (b === "RUN") s.toggleRun();
  else if (b === "SINGLE") s.single();
  else if (b === "AUTO") s.autoset();
  else if (b === "CH1") s.ch[0].on = !s.ch[0].on;
  else if (b === "CH2") s.ch[1].on = !s.ch[1].on;
  else if (b === "CPL1") s.ch[0].coupling = cycle(["DC", "AC", "GND"] as const as unknown as ("DC" | "AC" | "GND")[], s.ch[0].coupling);
  else if (b === "CPL2") s.ch[1].coupling = cycle(["DC", "AC", "GND"] as const as unknown as ("DC" | "AC" | "GND")[], s.ch[1].coupling);
  else if (b === "MEASURE") s.measure = !s.measure;
  else if (b === "CURSOR") s.cursor.mode = cycle(["off", "time", "volt"] as ("off" | "time" | "volt")[], s.cursor.mode);
  else if (b === "CURSEL") s.cursor.sel = s.cursor.sel === 0 ? 1 : 0;
  else if (b === "TSRC") s.trig.src = s.trig.src === 0 ? 1 : 0;
  else if (b === "SLOPE") s.trig.slope = s.trig.slope === "rise" ? "fall" : "rise";
  else if (b === "TMODE") {
    if (s.trig.mode === "NORMAL") s.single();
    else {
      s.trig.mode = s.trig.mode === "AUTO" ? "NORMAL" : "AUTO";
      if (!s.running) s.toggleRun();
    }
  }
  scope3d.pressButton(b);
  audio.click();
  freeTouched();
}
function pressGenButton(b: GenButton): void {
  const g = bench.gen;
  if (b === "SINE") g.setWave("sine");
  else if (b === "SQUARE") g.setWave("square");
  else if (b === "TRI") g.setWave("triangle");
  else if (b === "FREQ") g.param = "freq";
  else if (b === "AMPL") g.param = "vpp";
  else if (b === "OFFSET") g.param = "offset";
  else g.setOutput(!g.output);
  fgen3d.pressButton(b);
  bench.refreshDmm();
  audio.click();
  freeTouched();
}
/** Acumulador del arrastre de perillas de paso (osciloscopio y generador): un paso cada 12 px. */
let knobDrag = 0;

const picker = new Picker(camera, world.renderer.domElement, world.controls, [dmm3d.group, psu3d.group, scope3d.group, fgen3d.group, bb.group, genPins, ...PROBE_IDS.map((p) => probes[p].group), ...(tray ? [tray.group] : [])], {
  label(p) {
    const id = p.id;
    if (holding) {
      const t = targetFromPick(p);
      if (t) return `${t.kind === "hole" ? holeLabel(t.hole) : POST_LABEL[t.post]}<br><span class="k">${IS_TOUCH ? "Soltá" : "Clic"}: apoyar ${HOLD_NAME[holding]}</span>`;
      return IS_TOUCH ? `<span class="k">Mové la mira sobre un agujero, una pata o un borne</span>` : `<span class="k">Clic en un agujero, una pata o un borne · Esc cancela</span>`;
    }
    if (editor?.active) {
      if (editor.hold) return TRAY_PICK.has(id) || id === "tray:body" ? trayDropLabel() : editor.label(editHoleNow);
      const free = freeLabel(p);
      if (free) return free;
    }
    // en el armado libre un clic sobre una pieza la toma
    const take = editor?.active ? `<br><span class="k">Clic: tomarla para moverla</span>` : "";
    if (id === "breadboard") {
      const h = bb.nearestHole(p.hit.point, 1.6);
      return h ? holeLabel(h) : "Protoboard 400 puntos";
    }
    if (id.startsWith("resistor:")) {
      const part = bench.parts.get(id.slice(9))!;
      const s = part.spec;
      if (valuesHidden())
        return `<b>${part.id}</b> · valor tapado con cinta<br><span class="k">${techOf(s) === "metal" ? "metal film" : "carbón"} · ${s.power} W</span>${part.state !== "ok" ? ` · <b>${part.state.toUpperCase()}</b>` : ""}`;
      const bands = colorBands(s.nominal, s.tolerance)
        .map((b) => b.name)
        .join(" · ");
      return `<b>${part.id}</b> ${formatSI(s.nominal, "Ω")} ±${s.tolerance * 100} % · ${s.power} W<br><span class="k">${bands}</span><br>${part.tempC.toFixed(0)} °C${part.state !== "ok" ? ` · <b>${part.state.toUpperCase()}</b>` : ""}${take}`;
    }
    if (id.startsWith("diode:")) {
      const part = bench.diodes.get(id.slice(6))!;
      const [ha, hk] = bb.diodeHoles(part.id) ?? ["", ""];
      const m = part.model;
      const legs = m.led ? `Ánodo (pata larga) en ${ha} · cátodo (lado plano) en ${hk}` : `Ánodo en ${ha} · cátodo (banda) en ${hk}`;
      const state = part.state === "quemado" ? " · <b>QUEMADO</b>" : part.reversed ? " · <b>al revés</b>" : "";
      const temp = valuesHidden() ? "" : `${part.tempC.toFixed(0)} °C · `;
      const label = diodeLabel(part.type, valuesHidden());
      const rating = m.led ? " 5 mm" : m.zener ? " · 500 mW" : " · 1 A / 1000 V";
      return `<b>${part.id}</b> ${label}${rating}${state}<br><span class="k">${legs}</span><br>${temp}máx. ${formatSI(m.ifMax, "A")}${take}`;
    }
    if (id.startsWith("bjt:")) {
      const part = bench.bjts.get(id.slice(4))!;
      const [hc, hb, he] = bb.bjtHoles(part.id) ?? ["", "", ""];
      const m = part.model;
      const order = m.pinout.map((x) => x.toUpperCase()).join("-");
      const front = flatFaceFront(m.pinout, { c: hc, b: hb, e: he });
      const state = part.state === "quemado" ? " · <b>QUEMADO</b>" : part.reversed ? " · <b>dado vuelta</b>" : "";
      const temp = valuesHidden() ? "" : `${part.tempC.toFixed(0)} °C · `;
      return `<b>${part.id}</b> ${m.name} · NPN TO-92${state}<br><span class="k">C en ${hc} · B en ${hb} · E en ${he} · cara plana ${front ? "hacia vos" : "para atrás"} · mirando la cara plana: ${order}</span><br>${temp}máx. ${formatSI(m.icMax, "A")} · ${m.vceo} V · ${formatSI(m.pd, "W")}${take}`;
    }
    if (id.startsWith("pot:")) {
      const part = bench.pots.get(id.slice(4))!;
      const [ha, hw, hb] = bb.potHoles(part.id) ?? ["", "", ""];
      const value = valuesHidden() ? "valor tapado" : `${formatSI(part.nominal, "Ω")} lineal`;
      return `<b>${part.id}</b> potenciómetro ${value} · cursor al ${Math.round(part.pos * 100)} %<br><span class="k">Extremos en ${ha} y ${hb} · cursor en ${hw}</span><br><span class="k">${KNOB_HELP}</span>${take}`;
    }
    if (id.startsWith("cap:")) {
      const part = bench.caps.get(id.slice(4))!;
      const [hp, hn] = bb.capHoles(part.id) ?? ["", ""];
      const kind = part.polarized ? `electrolítico ${part.model.vMax} V · + en ${hp}, − (franja) en ${hn}` : `cerámico${valuesHidden() ? "" : ` «${part.model.marking}»`} · 50 V`;
      const state = part.state === "inflado" ? " · <b>INFLADO</b>" : part.reversed ? " · <b>al revés</b>" : "";
      if (valuesHidden()) return `<b>${part.id}</b> · valor tapado${state}<br><span class="k">${kind}</span>`;
      return `<b>${part.id}</b> ${formatCap(part.nominal)} ±${part.model.tolerance * 100} %${state}<br><span class="k">${kind}</span><br>${part.tempC.toFixed(0)} °C${take}`;
    }
    if (id.startsWith("scope:btn:")) return SCOPE_BTN[id.slice(10) as ScopeButton];
    if (id.startsWith("scope:knob:")) return `${SCOPE_KNOB[id.slice(11) as ScopeKnob](bench.scope)}<br><span class="k">${KNOB_HELP.split(" · ")[0]}</span>`;
    if (id === "scope:screen")
      return bench.scope.cursor.mode === "off"
        ? `Osciloscopio · ${formatSI(bench.scope.tdiv, "s")}/div<br><span class="k">CURSOR enciende los cursores; después se arrastran sobre la pantalla</span>`
        : `<span class="k">Arrastrá sobre la pantalla para mover el cursor más cercano</span>`;
    if (id.startsWith("scope:bnc:")) return `Entrada CH${id.slice(10)} · 1 MΩ (10 MΩ con la punta ×10)`;
    if (id === "scope:body") return "Osciloscopio digital de 2 canales · 8 bits · disparo por flanco";
    if (id.startsWith("fgen:btn:")) return GEN_BTN[id.slice(9) as GenButton];
    if (id === "fgen:knob") {
      const g = bench.gen;
      const what = g.param === "freq" ? `Frecuencia: <b>${formatFreq(g.freq)}</b>` : g.param === "vpp" ? `Amplitud: <b>${formatSI(g.vpp, "Vpp")}</b>` : `Offset: <b>${formatSI(g.offset, "V")}</b>`;
      return `${what}<br><span class="k">${KNOB_HELP}</span>`;
    }
    if (id === "fgen:display" || id === "fgen:body" || id === "fgen:bnc") {
      const g = bench.gen;
      return `Generador de funciones · ${WAVE_LABEL[g.wave]} ${formatFreq(g.freq)} · ${formatSI(g.vpp, "Vpp")}<br><span class="k">Salida de 50 Ω · OUTPUT ${g.output ? "encendida" : "apagada"}</span>`;
    }
    if (id.startsWith("jumper:")) {
      const j = id.slice(7);
      return bench.jumperPresent.get(j) ? `Puente <b>${j}</b><br><span class="k">${TAP}: quitarlo (abre el circuito)</span>` : `Puente <b>${j}</b> (quitado)<br><span class="k">${TAP}: volver a ponerlo</span>`;
    }
    if (id === "dmm:dial") return `Llave: <b>${DIAL_LABEL[bench.dmm.dial]}</b><br><span class="k">${IS_TOUCH ? "Tocá a la izquierda o a la derecha para girarla" : "Clic izq./der. o rueda para girar"}</span>`;
    if (id.startsWith("dmm:btn:")) {
      const b = id.slice(8);
      const d: Record<string, string> = {
        RANGE: "RANGE: rango manual (cada pulsación sube un rango; al final vuelve a AUTO)",
        HOLD: "HOLD: congela la lectura",
        REL: "REL Δ: medición relativa (resta la lectura actual, útil para anular la resistencia de las puntas)",
        SELECT: "SELECT: en la posición Ω alterna Ω → ▶︎| prueba de diodos → ·))) continuidad",
      };
      return d[b];
    }
    if (id.startsWith("dmm:jack:")) return `${JACK_INFO[id.slice(9) as Jack]}<br><span class="k">${TAP}: pasar la punta roja aquí</span>`;
    if (id === "dmm:plug:red") return `Ficha roja en <b>${bench.dmm.red === "VOhm" ? "VΩ" : bench.dmm.red === "mA" ? "mA" : "10A"}</b><br><span class="k">${TAP}: cambiar de borna</span>`;
    if (id === "dmm:plug:black") return "Ficha negra en COM";
    if (id === "dmm:lcd" || id === "dmm:body") return "Multímetro digital DM-6000 · 6000 cuentas";
    if (id === "psu:knob:V") return `Tensión programada: <b>${bench.psu.vset.toFixed(2)} V</b><br><span class="k">${KNOB_HELP}</span>`;
    if (id === "psu:knob:A") return `Límite de corriente: <b>${bench.psu.iset.toFixed(3)} A</b><br><span class="k">${KNOB_HELP}</span>`;
    if (id === "psu:output") return `OUTPUT ${bench.psu.output ? "<b>encendida</b>" : "apagada"}<br><span class="k">${TAP} para ${bench.psu.output ? "apagar" : "encender"} la salida</span>`;
    if (id.startsWith("psu:post:")) return POST_LABEL[id.slice(9) as PsuPost];
    if (id === "psu:display" || id === "psu:body") return "Fuente de laboratorio 0–30 V / 0–3 A";
    if (id.startsWith("probe:")) {
      const which = id.slice(6) as ProbeId;
      const name = which === "red" ? "Punta roja" : which === "black" ? "Punta negra" : which === "sgnd" ? "Pinza de masa del osciloscopio (va a la tierra del enchufe)" : `Punta ×10 del ${which.toUpperCase()}`;
      return `${name}<br><span class="k">${TAP} para tomarla</span>`;
    }
    return null;
  },
  click(p, ev) {
    audio.unlock();
    if (holding) {
      const t = targetFromPick(p);
      if (p?.id === `probe:${holding}`) return; // clic sobre la misma punta: seguir sosteniendo
      placeProbe(holding, t);
      setHolding(null);
      return;
    }
    if (editor?.active && freeClick(p)) return;
    if (!p) return;
    const id = p.id;
    if (id.startsWith("probe:")) setHolding(id.slice(6) as ProbeId);
    else if (id.startsWith("scope:btn:")) pressScopeButton(id.slice(10) as ScopeButton);
    else if (id.startsWith("fgen:btn:")) pressGenButton(id.slice(9) as GenButton);
    else if (id.startsWith("scope:") && id !== "scope:screen") panel.scrollTo("scope");
    else if (id.startsWith("fgen:") && id !== "fgen:knob") panel.scrollTo("gen");
    else if (id.startsWith("cap:")) panel.selectPart(id.slice(4));
    else if (id === "dmm:dial") {
      bench.dmm.rotate(dmm3d.dialSide(p.hit.point));
      bench.refreshDmm();
      audio.click();
    } else if (id.startsWith("dmm:btn:")) pressDmm(id.slice(8) as DmmButton);
    else if (id.startsWith("dmm:jack:")) {
      bench.dmm.red = id.slice(9) as Jack;
      bench.refreshDmm();
      audio.click();
    } else if (id === "dmm:plug:red") {
      const order: Jack[] = ["VOhm", "mA", "A"];
      bench.dmm.red = order[(order.indexOf(bench.dmm.red) + 1) % 3];
      bench.refreshDmm();
      audio.click();
    } else if (id === "psu:output") toggleOutput();
    else if (id.startsWith("jumper:")) toggleJumper(id.slice(7));
    else if (id.startsWith("resistor:")) panel.selectPart(id.slice(9));
    else if (id.startsWith("diode:")) panel.selectPart(id.slice(6));
    else if (id.startsWith("bjt:")) panel.selectPart(id.slice(4));
    else if (id.startsWith("pot:")) panel.selectPart(id.slice(4));
    void ev;
  },
  wantsWheel(p) {
    return p.id === "dmm:dial" || p.id.startsWith("psu:knob:") || p.id.startsWith("scope:knob:") || p.id === "fgen:knob" || p.id.startsWith("pot:");
  },
  wheel(p, delta, ev) {
    freeTouched();
    if (p.id === "dmm:dial") {
      bench.dmm.rotate(delta > 0 ? 1 : -1);
      bench.refreshDmm();
      audio.click();
      return true;
    }
    if (p.id === "psu:knob:V") {
      const step = ev.shiftKey ? 1 : ev.altKey ? 0.01 : 0.1;
      bench.psu.setVoltage(bench.psu.vset - delta * step, bench.time);
      panel.syncPsuInputs();
      return true;
    }
    if (p.id === "psu:knob:A") {
      const step = ev.shiftKey ? 0.1 : ev.altKey ? 0.001 : 0.01;
      bench.psu.setCurrent(bench.psu.iset - delta * step, bench.time);
      panel.syncPsuInputs();
      return true;
    }
    if (p.id.startsWith("scope:knob:")) {
      turnScopeKnob(p.id.slice(11) as ScopeKnob, -delta * (ev.shiftKey ? 5 : 1));
      audio.click();
      return true;
    }
    if (p.id === "fgen:knob") {
      bench.gen.nudge(-delta, ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1);
      fgen3d.turnKnob(-delta);
      audio.click();
      return true;
    }
    if (p.id.startsWith("pot:")) {
      const pot = bench.pots.get(p.id.slice(4));
      if (pot) bench.setPot(pot.id, pot.pos - delta * (ev.shiftKey ? 0.1 : ev.altKey ? 0.002 : 0.02));
      return true;
    }
    return false;
  },
  canDrag(p) {
    knobDrag = 0;
    if (p.id === "scope:screen") {
      const s = bench.scope;
      if (s.cursor.mode === "off") return false;
      const f = scope3d.screenFraction(p.hit.point);
      if (f) {
        const v = s.cursor.mode === "time" ? f.x : f.y;
        s.cursor.sel = Math.abs(v - s.cursor.a) <= Math.abs(v - s.cursor.b) ? 0 : 1;
        panel.moveCursor(f, s.cursor.sel);
      }
      return true;
    }
    return p.id.startsWith("psu:knob:") || p.id.startsWith("scope:knob:") || p.id === "fgen:knob" || p.id.startsWith("pot:");
  },
  drag(p, dy, ev) {
    freeTouched();
    if (p.id === "scope:screen") {
      const hit = picker.pick(ev);
      const f = hit && hit.id === "scope:screen" ? scope3d.screenFraction(hit.hit.point) : null;
      if (f) panel.moveCursor(f, bench.scope.cursor.sel);
      return;
    }
    if (p.id.startsWith("scope:knob:") || p.id === "fgen:knob") {
      knobDrag += dy;
      while (Math.abs(knobDrag) >= 12) {
        const d = Math.sign(knobDrag);
        knobDrag -= d * 12;
        if (p.id === "fgen:knob") {
          bench.gen.nudge(d, ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1);
          fgen3d.turnKnob(d);
        } else turnScopeKnob(p.id.slice(11) as ScopeKnob, d);
        audio.click();
      }
      return;
    }
    const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
    if (p.id.startsWith("pot:")) {
      const pot = bench.pots.get(p.id.slice(4));
      if (pot) bench.setPot(pot.id, pot.pos + dy * 0.004 * mult);
      return;
    }
    if (p.id === "psu:knob:V") bench.psu.setVoltage(bench.psu.vset + dy * 0.02 * mult, bench.time);
    else bench.psu.setCurrent(bench.psu.iset + dy * 0.002 * mult, bench.time);
    panel.syncPsuInputs();
  },
  move(p) {
    if (editor?.active) {
      tray!.setHighlight((p && TRAY_PICK.get(p.id)) ?? null);
      if (editor.hold) {
        editHoleNow = editHole(p);
        editor.hover(editHoleNow);
        return;
      }
    }
    if (!holding) return;
    preview = targetFromPick(p);
    bb.showMarker(preview?.kind === "hole" ? preview.hole : null);
  },
  contextMenu() {
    if (holding) setHolding(null);
    editor?.cancel();
    syncHoldClass();
  },
  aiming() {
    return holding !== null;
  },
  skip(id) {
    // con una punta o una pieza en la mano, las puntas no se pueden tocar y taparían el agujero apuntado
    if ((holding !== null || editor?.hold) && id.startsWith("probe:")) return true;
    // las pinzas del generador se toman solo en el armado libre y con la mano vacía; si no, el rayo sigue al agujero
    if (id.startsWith("genclip:")) return !editor?.active || holding !== null || !!editor.hold;
    // el rayo de three.js también toca lo oculto: la bandeja, fuera del armado libre, no está
    return id.startsWith("tray:") && !tray?.group.visible;
  },
  aimEmptyLabel() {
    return `<span class="k">Soltar acá devuelve la punta a la mesa</span>`;
  },
});

// los desplegables del panel sueltan el foco al cambiar, así los atajos de teclado siguen andando
document.addEventListener("change", (e) => {
  if (e.target instanceof HTMLSelectElement) e.target.blur();
});

window.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  // en los campos de texto las teclas son del campo (Ctrl+Z incluido: deshace lo escrito)
  if (target.closest("input, select, textarea") || target.isContentEditable) return;
  audio.unlock();
  if (editor?.active) {
    if (e.key === "Delete" || e.key === "Backspace") {
      editor.discard();
      syncHoldClass();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      editor.undo();
      syncHoldClass();
      return;
    }
    if (e.key === "Escape") {
      editor.cancel();
      syncHoldClass();
    }
  }
  if (e.key === "Escape") setHolding(null);
  else if (e.key === "r" || e.key === "R") setHolding("red");
  else if (e.key === "n" || e.key === "N") setHolding("black");
  else if (e.key === " ") {
    e.preventDefault();
    panel.noteReading();
  } else if (e.key === "o" || e.key === "O") toggleOutput();
  else if (/^[1-6]$/.test(e.key)) world.goTo(Object.values(VIEWS)[Number(e.key) - 1]);
});

// ------------------------------------------------------------------ pistas contextuales
/** La pista del circuito libre, calculada solo cuando cambia el circuito (cada edición da un objeto nuevo): no aloca en el resto de los ciclos. */
let hintFc: FreeCircuit | null = null;
let hintText: string | null = null;
function freeHintOf(fc: FreeCircuit): string | null {
  if (fc !== hintFc) {
    hintFc = fc;
    hintText = freeHint(fc.def);
  }
  return hintText;
}
function computeHint(): string {
  const b = bench;
  const d = b.dmm;
  // en el armado libre el generador está siempre, pero cuenta recién cuando tiene alguna pinza clavada
  const gen = b.circuit.gen?.pos || b.circuit.gen?.neg ? b.circuit.gen : undefined;
  const t = (s: string) => `<span class="i">💡</span> ${s}`;
  const w = (s: string) => `<span class="i">⚠️</span> ${s}`;
  if (holding)
    return t(
      IS_TOUCH
        ? `Sosteniendo <b>${HOLD_NAME[holding]}</b>: apoyá el dedo sobre la mesa y arrastrá. La mira va un poco más arriba del dedo; al soltar, se apoya donde está la mira. Soltar en un lugar vacío la devuelve a la mesa.`
        : `Sosteniendo <b>${HOLD_NAME[holding]}</b>: hacé clic en un agujero del protoboard, en la pata de un componente o en un borne de la fuente. <kbd>Esc</kbd> cancela.`,
    );
  if (b.groundLoop())
    return w(
      "<b>Lazo de masa</b>: la pinza de masa del osciloscopio y la del generador van las dos a la tierra del enchufe. Al apoyarla en otro nodo, ese nodo queda en corto con la masa del generador. Usá un solo punto de masa (el riel −) y medí las diferencias con dos canales.",
    );
  const swollen = [...b.caps.values()].find((c) => c.state === "inflado");
  if (swollen) return w(`<b>${swollen.id}</b> está inflado (abierto). Reemplazalo en el panel de componentes.`);
  const hotCap = [...b.caps.values()].find((c) => c.reversed && c.tempC > 40);
  if (hotCap) return w(`<b>${hotCap.id}</b> está al revés y se calienta (${hotCap.tempC.toFixed(0)} °C): la fuga inversa lo hace conducir como un diodo. Dalo vuelta.`);
  if (d.leadAlert) return w("<b>LEAd</b>: la punta roja está en una borna de corriente pero la llave no está en ese modo. Así el multímetro es un <b>cortocircuito</b> entre las puntas.");
  if ((d.dial === "mA" && d.fuseMa.blown) || (d.dial === "A" && d.fuseA.blown)) return w("El fusible de esa borna está quemado: el multímetro va a marcar 0. Cambialo en el panel.");
  const hot = [...b.diodes.values()].find((p) => p.state === "ok" && p.model.led && p.current > p.model.ifMax);
  if (hot) return w(`<b>${hot.id}</b> conduce ${formatSI(hot.current, "A", 2)} y su máximo es ${formatSI(hot.model.ifMax, "A")}: se está calentando (${hot.tempC.toFixed(0)} °C).`);
  const burnt = [...b.diodes.values()].find((p) => p.state === "quemado");
  if (burnt) return w(`<b>${burnt.id}</b> está quemado (abierto). Reemplazalo en el panel de componentes.`);
  // las pistas del protoboard van después de los avisos de lo que pasa en el circuito (lazo de masa, calor, humo, un fusible, el LEAd):
  // un riel suelto no puede esconder un LED que se quema. Son solo de quien arma: un práctico compartido no las muestra (delatarían las fallas puestas a propósito)
  if (editor?.active && editor.fc) {
    const hint = freeHintOf(editor.fc);
    if (hint) return t(esc(hint));
  }
  if (gen && !b.gen.output) return t(`La salida del generador está apagada: presioná <b>OUTPUT</b> en el generador (o en el panel).`);
  if ((d.dial === "mA" || d.dial === "A") && d.red === "VOhm") return t(`Para medir corriente pasá la punta roja a la borna <b>${d.dial === "A" ? "10A" : "mA"}</b>.`);
  if ((d.dial === "mA" || d.dial === "A") && !b.jumperRemoved())
    return t(`El amperímetro va en <b>serie</b>: quitá un puente (${TAP.toLowerCase()} sobre él) y apoyá las puntas en los dos agujeros que quedaron sueltos.`);
  if ((d.dial === "OHM" || d.dial === "CONT") && b.psu.output) return w("Estás midiendo resistencia con la fuente encendida: la lectura no es válida. Apagá la salida (OUTPUT).");
  if (d.dial === "DIODE" && b.psu.output) return w("La prueba de diodos se hace con el circuito <b>sin alimentar</b>: apagá la salida (OUTPUT).");
  if (d.dial === "DIODE")
    return t(
      "<b>▶︎| Prueba de diodos</b>: el multímetro inyecta 1 mA. Punta roja en el ánodo y negra en el cátodo: marca la caída en directa (≈ 0,55 V un diodo de silicio, 1,6–2,7 V un LED, que además se prende apenas). Al revés marca <b>OL</b>.",
    );
  if (d.dial === "OHM" && b.probes.red && b.probes.black && b.jumpersAsBuilt())
    return t("Medir un resistor <b>en el circuito</b> incluye los caminos en paralelo. Para medirlo solo, abrí los puentes que lo conectan al resto.");
  if (d.dial === "VAC" && !b.transient) return t("En V~ (alterna) una tensión continua se lee ≈ 0: el instrumento bloquea la componente DC.");
  if (d.dial === "VAC") return t("En V~ el multímetro mide el valor eficaz verdadero (TRUE RMS) de la parte alterna, con un ancho de banda de unos pocos kHz: a frecuencias altas lee de menos.");
  if (d.dial === "VDC" && b.transient && gen) return t("Con una señal que varía, en V⎓ el multímetro muestra el <b>promedio</b>: integra durante ≈ 0,3 s. Para ver la forma de onda está el osciloscopio.");
  if (gen && d.dial === "OFF") {
    const sc = b.scope;
    if (b.speed < 0.95) return t(`La señal es rápida para este equipo: la simulación va en cámara lenta (×${b.speed.toFixed(2).replace(".", ",")}). En el osciloscopio no se nota: la traza es la misma.`);
    if (sc.measures.every((m) => m?.clipped)) return t("La señal no entra en la pantalla: girá VOLTS/DIV (o usá <b>AUTOSET</b>) hasta que ocupe unas 6 divisiones.");
    if (sc.cursor.mode === "off")
      return t(`Para medir tiempos y tensiones encendé los cursores con <b>CURSOR</b> y arrastralos sobre la pantalla${IS_TOUCH ? " del panel" : " (la del osciloscopio o la del panel)"}. <b>AUTOSET</b> acomoda las escalas solo.`);
    return t(`Cursores de ${sc.cursor.mode === "time" ? "tiempo: ΔT es el tiempo entre A y B, y 1/ΔT la frecuencia si abarcan un período" : "tensión: ΔV es la diferencia entre A y B"}. El cursor que se mueve es el más cercano a donde ${IS_TOUCH ? "apoyás el dedo" : "hacés clic"}.`);
  }
  if (d.dial === "OFF") return t(IS_TOUCH ? "Encendé el multímetro: tocá la llave del lado derecho para girarla (o elegí la función en el panel)." : "Encendé el multímetro girando la llave (clic o rueda sobre ella).");
  if (!b.psu.output && !gen && (d.dial === "VDC" || d.dial === "mA" || d.dial === "A")) return t(`La salida de la fuente está apagada: presioná <b>OUTPUT</b>${IS_TOUCH ? "" : " (o la tecla <kbd>O</kbd>)"}.`);
  if (!b.probes.red || !b.probes.black) return t(IS_TOUCH ? "Tomá una punta (botones del panel o tocándola en la mesa) y apoyala en el circuito." : "Tomá las puntas (clic en ellas, o teclas <kbd>R</kbd> y <kbd>N</kbd>) y apoyalas en el circuito.");
  if (b.psu.output && b.psu.mode === "CC") return t("La fuente está en <b>CC</b>: limita la corriente y baja la tensión. Subí el límite de corriente si querés que vuelva a CV.");
  return t(`Anotá las lecturas en el cuaderno${IS_TOUCH ? "" : " (<kbd>Espacio</kbd>)"} para calcular la potencia.`);
}

// el link de un ejercicio (?ejercicio=serie-4821) o de un práctico (?practico=…) lo abre directamente
{
  const start = CAPTURE ? null : parseStartup(location.search, IS_TOUCH);
  if (start?.kind === "ejercicio") {
    const ex = parseExerciseKey(start.key);
    if (ex) startExercise(ex.circuit, ex.seed);
  } else if (start) {
    // `armado` entra al armado libre; en el teléfono ya llega como `practico` (ahí no se arma)
    const broken = (e: unknown) => toast(e instanceof ShareError ? e.message : BROKEN_LINK, "bad");
    // la mesa por defecto queda armada y la URL deja de llevar el link roto (si no, recargar lo vuelve a intentar); el
    // aviso espera a que se vaya la pantalla de carga, que lo taparía
    decodeCircuit(start.payload)
      .then((fc) => (start.kind === "armado" && editor ? enterFree(fc) : openShared(fc, start.payload)))
      .catch((e: unknown) => {
        syncUrl();
        void assetsReady.then(() => broken(e), () => broken(e));
      });
  }
}

// ------------------------------------------------------------------ carga de assets
let simready: Map<string, THREE.Object3D> | null = null;
const loading = document.getElementById("loading")!;
const bar = loading.querySelector<HTMLElement>(".bar i")!;
const label = loading.querySelector<HTMLElement>(".label")!;
const assetsReady = loadSimReady(scene, quality, (n, total, id) => {
  bar.style.width = `${(n / total) * 100}%`;
  label.textContent = n < total ? `Cargando SimReady · ${id}` : "Listo";
}).then((objs) => {
  simready = objs;
  const lamp = objs.get("lamp_table_bedside_a01");
  lamp?.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && /emissive/i.test(m.name)) {
      m.emissive = new THREE.Color("#ffe2b8");
      m.emissiveIntensity = 1.4;
    }
  });
  shadowInvalidator.invalidate();
  if (CAPTURE) loading.classList.add("done");
  else setTimeout(() => loading.classList.add("done"), 300);
});

// ------------------------------------------------------------------ loop
// sombras: solo se recalculan si se movió o cambió algo que proyecta sombra
const shadowInvalidator = new ShadowInvalidator(world.renderer, [
  dmm3d.group,
  psu3d.group,
  scope3d.group,
  fgen3d.group,
  bb.group,
  genPins,
  ...PROBE_IDS.map((p) => probes[p].group),
  ...Object.values(cables).map((c) => c.mesh),
  ...(tray ? [tray.group] : []),
]);
let acc = 0;
let uiTimer = 0;
const SIM_DT = 0.02;
const scopeBnc = { ch1: bncPose(), ch2: bncPose() };
const fgenBnc = bncPose();
function stepFrame(dt: number): void {
  acc = Math.min(0.25, acc + dt);
  while (acc >= SIM_DT) {
    bench.step(SIM_DT);
    acc -= SIM_DT;
  }

  dmm3d.update(bench.dmm.display, bench.dmm.dial, bench.dmm.red, dt, bench.time);
  psu3d.update(bench.psu, bench.time);
  scope3d.maxFps = scopeRedrawRate();
  scope3d.update(bench.scope, CAPTURE ? bench.time : performance.now() / 1000, bench.speed);
  fgen3d.update(bench.gen, bench.time);
  for (const part of bench.parts.values()) bb.syncResistor(part);
  for (const part of bench.diodes.values()) bb.syncDiode(part);
  for (const part of bench.caps.values()) bb.syncCap(part);
  for (const part of bench.bjts.values()) bb.syncBjt(part);
  for (const part of bench.pots.values()) bb.syncPot(part);
  bb.updateLeds(bench.diodes);
  for (const [id, present] of bench.jumperPresent) bb.setJumper(id, present);
  bb.setSmoke([
    ...[...bench.parts.values()].filter((p) => p.state === "humo" || (p.state === "quemado" && p.tempC > 120)).map((p) => bb.resistorCenterWorld(p.id)!),
    ...[...bench.diodes.values()].filter((p) => p.state === "quemado" && p.tempC > 90).map((p) => bb.diodeCenterWorld(p.id)!),
    ...[...bench.caps.values()].filter((p) => p.state === "inflado" && p.tempC > 90).map((p) => bb.capCenterWorld(p.id)!),
    ...[...bench.bjts.values()].filter((p) => p.state === "quemado" && p.tempC > 90).map((p) => bb.bjtCenterWorld(p.id)!),
  ]);
  bb.tick(dt);

  for (const c of PROBE_IDS) {
    const pose = holding === c && preview ? probePose(c, preview, true) : probePose(c, bench.probes[c]);
    probes[c].setTarget(pose.tip, pose.dir);
    probes[c].tick(dt);
  }
  for (const c of ["red", "black"] as const) {
    const exit = dmm3d.plugExit(c);
    cables[c].update(exit.pos, exit.dir, probes[c].tail(), probes[c].dir, 1.1);
  }
  for (const [c, n] of [
    ["ch1", 1],
    ["ch2", 2],
  ] as const) {
    const bnc = scope3d.bncWorld(n, scopeBnc[c]);
    cables[c].update(bnc.pos, bnc.dir, probes[c].tail(), probes[c].dir, 1.0);
  }
  // el cablecito de masa sale del cuerpo de la punta CH1, a unos centímetros de la punta
  const gndFrom = (probes.ch1 as ScopeProbe3D).along(26);
  cables.sgnd.update(gndFrom, probes.ch1.dir, probes.sgnd.tail(), probes.sgnd.dir, 0.6, 0.008);
  if (genClips.pos.group || genClips.neg.group) {
    const bnc = fgen3d.bncWorld(fgenBnc);
    if (genClips.pos.group) cables.genRed.update(bnc.pos, bnc.dir, genClips.pos.end, genClips.pos.dir, 0.9, 0.012);
    if (genClips.neg.group) cables.genBlack.update(bnc.pos, bnc.dir, genClips.neg.end, genClips.neg.dir, 0.9, 0.012);
  }
  for (const [post, cable] of [
    ["psu+", cables.psuRed],
    ["psu-", cables.psuBlack],
  ] as const) {
    const s = psu3d.postCableStart(post);
    const fwd = psu3d.postWorld(post).dir;
    cable.update(s, fwd.clone().add(new V3(0, -0.4, 0)).normalize(), pinTop[post], new V3(0, 1, 0), 0.9, 0.012);
  }

  const d = bench.dmm.display;
  audio.setBeep(d.leadAlert ? Math.floor(bench.time * 4) % 2 === 0 : d.beep);

  uiTimer -= dt;
  if (uiTimer <= 0) {
    uiTimer = 0.2;
    panel.update();
    panel.setHint(computeHint());
  }
  world.tick(dt);
  shadowInvalidator.check();
  world.renderer.render(scene, camera);
}

if (CAPTURE) {
  // modo captura: el tiempo avanza solo cuando el grabador pide un cuadro (ver tools/record-showcase.mjs)
  installCapture({ world, bench, bb, stepFrame, ready: assetsReady });
} else {
  const adaptive = new AdaptiveResolution(
    world.renderer,
    () => ({ w: viewportEl.clientWidth, h: viewportEl.clientHeight }),
    quality.minPixelRatio,
    Math.min(window.devicePixelRatio, quality.maxPixelRatio),
  );
  // si ni en la resolución mínima anda fluido (equipo de gama baja que no se detectó al arrancar),
  // pasa a la versión liviana sin recargar: mesa simplificada y sombras de 2048
  adaptive.onStruggle = () => {
    if (quality.lite || !simready || new URLSearchParams(location.search).get("calidad") === "alta") return;
    Object.assign(quality, QUALITY.baja);
    world.setShadowMapSize(quality.shadowMapSize);
    adaptive.setMax(Math.min(window.devicePixelRatio, quality.maxPixelRatio));
    void swapToLiteModels(scene, simready).then(() => shadowInvalidator.invalidate());
    toast("El equipo iba lento: pasé a la <b>calidad liviana</b> (mesa simplificada y sombras más chicas). Para volver, entrá con <code>?calidad=alta</code>.", "info");
  };
  if (import.meta.env.DEV) Object.assign(window, { adaptive });
  let last = performance.now();
  const loop = (now: number) => {
    const raw = (now - last) / 1000;
    last = now;
    adaptive.tick(raw);
    stepFrame(Math.min(0.1, raw));
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// para depurar desde la consola
if (import.meta.env.DEV || CAPTURE) {
  Object.assign(window, {
    bench,
    world,
    bb,
    panel,
    dmm3d,
    psu3d,
    scope3d,
    fgen3d,
    tray,
    editor,
    VIEWS,
    THREE,
    quality,
    exercise: () => session,
    /** El link de práctico de la mesa que se ve ahora (valores con semilla 1234), para probar sin el botón de compartir. */
    async shareCurrent(): Promise<string> {
      const link = `${location.origin}${location.pathname}?practico=${await encodeCircuit(freeFromGuided(bench, 1234))}`;
      console.log(link);
      return link;
    },
    /** Abre un práctico por su payload sin recargar (con ?capture la mesa ignora los links al arrancar; el grabador lo usa). */
    async openPractico(payload: string): Promise<void> {
      openShared(await decodeCircuit(payload), payload);
    },
  });
}
