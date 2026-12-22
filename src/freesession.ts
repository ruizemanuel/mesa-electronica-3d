import type { Editor } from "./editor";
import { VIEWS, type World } from "./scene/world";
import type { Bench, ProbeId } from "./sim/bench";
import { exerciseKey, type ExerciseSession } from "./sim/exercise";
import { SHARED_ID, snapshot, type FreeCircuit } from "./sim/freebuild";
import { encodeCircuit } from "./sim/share";
import { esc, titleOr } from "./ui/esc";
import { FREE_TITLE } from "./ui/freepanel";
import type { FreeInfo, Panel } from "./ui/panel";

export interface FreeSessionDeps {
  bench: Bench;
  editor: Editor | null;
  world: World;
  // Getters: desestructurados al crear la sesión libre, `panel` todavía no existe y `session` queda con el valor del arranque.
  readonly panel: Panel;
  readonly session: ExerciseSession | null;
  clearSession(): void;
  setHolding(c: ProbeId | null): void;
  toast(html: string, kind?: "info" | "bad" | "ok"): void;
  shareText(text: string, what: "link"): Promise<void>;
}

export interface FreeSession {
  readonly sharedLink: string;
  rememberSharedLink(link: string): void;
  rememberReplaced(fc: FreeCircuit | null): void;
  syncUrl(): void;
  freeTouched(): void;
  freeInfo(fc: FreeCircuit): FreeInfo;
  shareFree(): Promise<void>;
  enterFree(fc: FreeCircuit): void;
  restoreFree(fc: FreeCircuit): void;
  leaveFree(): void;
}

export function createFreeSession(deps: FreeSessionDeps): FreeSession {
  const { bench, editor, world, setHolding, toast, shareText } = deps;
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
    writeUrl(deps.session ? ["ejercicio", exerciseKey(deps.session.ex)] : bench.circuit.id === SHARED_ID && sharedLink ? ["practico", sharedLink] : null);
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
    deps.panel.setFree(freeInfo(editor.fc));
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
        deps.panel.setFree(freeInfo(editor.fc));
      }
      toast(`<b>No se pudo armar el link.</b> ${esc(e instanceof Error ? e.message : String(e))}`, "bad");
      return;
    }
    if (!editor?.active || !editor.fc) return;
    freeLinks = made.links;
    deps.panel.setFree(freeInfo(editor.fc));
    await shareText(made.links.shareUrl, "link");
  }
  /** Algo de la mesa cambió (instrumentos, puntas, puentes, cursores): en el armado libre la URL lo guarda. */
  function freeTouched(): void {
    if (editor?.active) syncUrl();
  }
  function freeInfo(fc: FreeCircuit): FreeInfo {
    return { title: fc.def.name, tasks: fc.def.tasks, hidden: fc.hidden, ...freeLinks };
  }
  /** Entra al armado libre con este circuito (la mesa se arma desde cero, con la bandeja y la vista «Armado»). */
  function enterFree(fc: FreeCircuit): void {
    if (!editor) return;
    if (deps.session) {
      deps.clearSession();
      deps.panel.setExercise(null);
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

  return {
    get sharedLink() {
      return sharedLink;
    },
    rememberSharedLink(link) {
      sharedLink = link;
    },
    rememberReplaced(fc) {
      prevFree = fc;
    },
    syncUrl,
    freeTouched,
    freeInfo,
    shareFree,
    enterFree,
    restoreFree,
    leaveFree,
  };
}
