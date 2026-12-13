import type { Breadboard3D } from "./scene/breadboard3d";
import type { Tray3D } from "./scene/tray3d";
import type { Bench } from "./sim/bench";
import { kindOf } from "./sim/capacitor";
import { netOfHole, type JumperDef, type PartDef } from "./sim/circuits";
import {
  addJumper,
  addPart,
  checkPlacement,
  defaultPart,
  flipPart,
  footprint,
  holePitch,
  jumperArc,
  jumperColor,
  nextId,
  removeItem,
  replacePart,
  setGenClip,
  setMeta,
  setPartValue,
  snapshot,
  stripName,
  potLegHoles,
  threeLegHoles,
  type FreeCircuit,
  type PartValue,
  type TrayBin,
} from "./sim/freebuild";

/**
 * Editor del armado libre: lo que se tiene en la mano, los clics sobre el protoboard y la pila de deshacer. La
 * física y el modelo de edición son de src/sim (`freebuild`, `Bench.editCircuit`); acá solo se decide qué edición
 * sale de cada clic y se la aplica al banco y a la escena. No toca el DOM: main.ts le pasa los agujeros apuntados.
 */

/** Lo que se tiene en la mano: una pieza de la bandeja, una pieza o un puente tomados de la mesa, o una pinza del generador. */
export type Hold =
  | { kind: "bin"; bin: TrayBin; first: string | null }
  | { kind: "move"; id: string; before: FreeCircuit; first: string | null }
  | { kind: "gen"; which: "pos" | "neg"; before: FreeCircuit };

export interface EditorHost {
  bench: Bench;
  bb: Breadboard3D;
  tray: Tray3D;
  toast(html: string, kind?: "info" | "bad" | "ok"): void;
  /** Se llama después de cada edición aplicada (main reconstruye, re-renderiza y sincroniza la URL). */
  changed(fc: FreeCircuit): void;
  hidden(): boolean;
}

/** Cuántas ediciones recuerda Ctrl+Z (las más viejas se olvidan primero). */
export const UNDO_MAX = 50;

const OUTSIDE = "Fuera del protoboard.";
/** Agujeros de relleno para pedirle a `defaultPart` solo el id que va a tener la pieza. */
const NO_HOLES = ["", "", ""];

/** Cartel de un agujero: el riel o el agujero con su tira. */
export function holeLabel(hole: string): string {
  const net = netOfHole(hole);
  if (net.startsWith("R")) {
    const pos = net.endsWith("+") ? "+" : "−";
    return `Riel <b>${pos}</b> ${net[1] === "T" ? "superior" : "inferior"}`;
  }
  return `Agujero <b>${hole}</b> · tira ${stripName(hole)}`;
}

/** Forma del fantasma de una pieza ya colocada (el LED tiene la suya; el zener usa la del diodo). */
function binOf(p: PartDef): TrayBin {
  if (p.kind === "diode") return p.type.startsWith("led") ? "led" : "diode";
  return p.kind;
}

/** Nombres de las dos patas, en el orden en que se clavan. */
function legNames(kind: PartDef["kind"] | "jumper", electrolytic = false): [string, string] {
  if (kind === "diode") return ["ánodo", "cátodo"];
  if (kind === "jumper") return ["una punta", "la otra punta"];
  if (electrolytic) return ["pata +", "pata −"];
  return ["primera pata", "segunda pata"];
}

/**
 * La misma pieza en otros agujeros. Las de dos patas van en el orden en que se clavan (a y b, ánodo y cátodo); el
 * TO-92 y el pote conservan su orientación: la pata que estaba en la columna menor va al primero de los tres.
 */
function withLegs(p: PartDef, holes: string[]): PartDef {
  const q = structuredClone(p);
  if (q.kind === "diode") q.legs = { a: holes[0], k: holes[1] };
  else if (q.kind === "resistor" || q.kind === "capacitor") q.legs = { a: holes[0], b: holes[1] };
  else {
    const legs = q.legs as Record<string, string>;
    const pins = Object.keys(legs).sort((x, y) => holePitch(legs[x]).x - holePitch(legs[y]).x);
    pins.forEach((pin, i) => (legs[pin] = holes[i]));
  }
  return q;
}

/** Lo que hay en la mano, para el cartel y el fantasma. */
interface Held {
  /** Id de la pieza o del puente (el que va a tener, si sale de la bandeja); "" para una pinza. */
  id: string;
  /** Forma del fantasma; null para una pinza, que solo marca el agujero. */
  bin: TrayBin | null;
  legs: 1 | 2 | 3;
  names: [string, string];
  jumper: boolean;
  /** La pieza que se está moviendo (con sus valores), o null si sale de la bandeja o es un puente o una pinza. */
  part: PartDef | null;
}

export class Editor {
  /** El circuito libre que está en el banco (durante un "move" o un "gen", sin lo que se tiene en la mano). */
  fc: FreeCircuit | null = null;
  hold: Hold | null = null;
  private on = false;
  private readonly undoStack: FreeCircuit[] = [];
  /** Cursor de cada pote antes de una edición (se reusa: `setFc` lo devuelve a los potes que siguen). */
  private readonly cursors = new Map<string, number>();
  // lo calculado para el agujero apuntado: se rehace solo si cambian el agujero, lo que hay en la mano o el circuito
  private seenHole: string | null = null;
  private seenHold: Hold | null = null;
  private seenFc: FreeCircuit | null = null;
  private seenMsg: string | null = null;
  private seenFirst = false;
  private seenLabel = "";

  constructor(private readonly host: EditorHost) {}

  get active(): boolean {
    return this.on;
  }
  /** Ediciones que se pueden deshacer. */
  get undoDepth(): number {
    return this.undoStack.length;
  }
  /** ¿Hace algo `undo`? Sí con pasos apilados o con una pieza o una pinza tomada de la mesa (la devuelve a su lugar). */
  get canUndo(): boolean {
    return this.undoStack.length > 0 || (this.hold !== null && this.hold.kind !== "bin");
  }

  /** Arma el circuito libre desde cero en el banco (instrumentos incluidos), muestra la bandeja y avisa. */
  start(fc: FreeCircuit): void {
    this.cancel();
    // otro circuito: sus piezas pueden tener los mismos ids y muestras con otra semilla, así que no se mezclan
    if (fc !== this.fc) this.undoStack.length = 0;
    this.fc = fc;
    this.on = true;
    const b = this.host.bench;
    b.loadCircuit(fc.def);
    this.host.bb.build(b.circuit, b, this.host.hidden());
    this.host.tray.setVisible(true);
    this.host.changed(fc);
  }

  /** Sale del armado libre: suelta lo que tenga, guarda el estado de la mesa en el circuito y oculta la bandeja. */
  stop(): void {
    if (!this.on) return;
    this.cancel();
    if (this.fc) this.fc = snapshot(this.host.bench, this.fc);
    this.on = false;
    this.host.tray.setVisible(false);
    this.clearGhost();
  }

  /**
   * Una edición calculada sobre el circuito, que se apila para deshacer (máx. `UNDO_MAX`): con algo tomado de la mesa,
   * primero lo devuelve a su lugar (como Esc). `fn` recibe el circuito con el cursor de cada pote donde está en la mesa
   * (una pieza nueva sale con él) y devuelve ese mismo objeto si no cambia nada. Es la única forma de editar desde
   * afuera: así nada apila una edición con una pieza o una pinza en la mano.
   */
  edit(fn: (fc: FreeCircuit) => FreeCircuit): void {
    if (!this.on || !this.fc) return;
    if (this.hold && this.hold.kind !== "bin") this.cancel();
    const base = this.withLive(this.fc, false);
    const next = fn(base);
    if (next === base) return;
    this.push(this.withLive(base));
    this.setFc(next);
  }

  /** Deshace la última edición. Con una pieza o una pinza tomada de la mesa, solo la devuelve a su lugar. */
  undo(): void {
    if (!this.on) return;
    if (this.hold && this.hold.kind !== "bin") {
      this.cancel();
      return;
    }
    const prev = this.undoStack.pop();
    if (prev) this.setFc(prev);
  }

  /**
   * Título, consignas y si los valores van tapados al compartir. No son una edición del protoboard: no apilan deshacer
   * ni reconstruyen la mesa, y valen para todo lo que se guardó para volver (si no, Ctrl+Z devolvería el título de
   * antes). Por eso se cambian en el lugar, en el circuito, en la pila y en lo tomado de la mesa: así los objetos
   * siguen siendo los mismos y `discard` sigue reconociendo una pinza en reposo (`before === fc`).
   */
  setMeta(m: { title?: string; tasks?: string[]; hidden?: boolean }): void {
    const fc = this.fc;
    if (!this.on || !fc) return;
    const next = setMeta(fc, m);
    const put = (to: FreeCircuit): void => {
      to.def.name = next.def.name;
      to.def.tasks = [...next.def.tasks];
      to.hidden = next.hidden;
    };
    put(fc);
    for (const prev of this.undoStack) put(prev);
    if (this.hold && this.hold.kind !== "bin") put(this.hold.before);
  }

  /** Toma una pieza de un compartimento de la bandeja (no cambia el circuito). */
  pickBin(bin: TrayBin): void {
    if (!this.on) return;
    this.cancel();
    this.hold = { kind: "bin", bin, first: null };
  }

  /** Toma de la mesa una pieza, un puente o una pinza ("gen+" / "gen-"): sale del circuito sin apilar deshacer. */
  pickPlaced(id: string): void {
    if (id === "gen+" || id === "gen-") {
      this.pickGen(id === "gen+" ? "pos" : "neg");
      return;
    }
    if (!this.on || !this.fc) return;
    this.cancel();
    const fc = this.fc;
    if (!fc.def.parts.some((p) => p.id === id) && !fc.def.jumpers.some((j) => j.id === id)) return;
    this.hold = { kind: "move", id, before: this.withLive(fc), first: null };
    this.setFc(removeItem(fc, id));
  }

  /** Toma una pinza del generador, clavada o en reposo sobre la mesa. */
  pickGen(which: "pos" | "neg"): void {
    if (!this.on || !this.fc) return;
    this.cancel();
    const fc = this.fc;
    this.hold = { kind: "gen", which, before: fc };
    if (fc.def.gen?.[which]) this.setFc(setGenClip(fc, which, null));
  }

  /** El agujero bajo el puntero (null si no hay ninguno): mueve el fantasma. Sin cambios, no aloca nada. */
  hover(hole: string | null): void {
    this.see(hole);
  }

  /** Clic con algo en la mano: clava una pata, la pieza entera o la pinza, o avisa por qué no se puede. */
  click(hole: string | null): void {
    const h = this.hold;
    const fc = this.fc;
    if (!h || !fc) return;
    this.see(hole);
    if (this.seenMsg !== null || hole === null) {
      this.host.toast(this.seenMsg ?? OUTSIDE, "bad");
      return;
    }
    if (this.seenFirst) {
      this.hold = { ...h, first: hole } as Hold;
      this.see(hole);
      return;
    }
    let next: FreeCircuit;
    try {
      next = this.place(h, fc, hole);
    } catch (e) {
      this.host.toast(e instanceof Error ? e.message : String(e), "bad");
      return;
    }
    this.hold = null;
    this.clearGhost();
    this.push(this.withLive(h.kind === "bin" ? fc : h.before));
    this.setFc(next);
  }

  /** Esc: lo tomado de la mesa vuelve a donde estaba (sin apilar deshacer); lo de la bandeja se suelta. */
  cancel(): void {
    const h = this.hold;
    if (!h) return;
    this.hold = null;
    this.clearGhost();
    if (h.kind !== "bin") this.setFc(h.before);
  }

  /** Supr o clic en la bandeja: lo de la bandeja se suelta; lo tomado de la mesa queda fuera del circuito (Ctrl+Z lo trae). */
  discard(): void {
    const h = this.hold;
    if (!h) return;
    this.hold = null;
    this.clearGhost();
    if (h.kind === "bin" || h.before === this.fc) return;
    this.push(this.withLive(h.before));
    this.host.changed(this.fc!);
  }

  /** Cartel para el agujero apuntado con algo en la mano: qué hace el clic o por qué no se puede ("" sin nada en la mano). */
  label(hole: string | null): string {
    if (!this.hold) return "";
    this.see(hole);
    return this.seenLabel;
  }

  setValue(id: string, v: PartValue): void {
    this.edit((fc) => {
      const next = setPartValue(fc, id, v);
      // `setPartValue` devuelve una copia aunque no cambie nada: sin cambios no hay paso de deshacer ni reconstrucción
      const was = fc.def.parts.find((p) => p.id === id);
      const now = next.def.parts.find((p) => p.id === id);
      return JSON.stringify(was) === JSON.stringify(now) ? fc : next;
    });
  }
  /** Otra muestra del lote: mismos valores nominales, otros reales. */
  replace(id: string): void {
    this.edit((fc) => replacePart(fc, id));
  }
  flip(id: string): void {
    this.edit((fc) => flipPart(fc, id));
  }
  remove(id: string): void {
    this.edit((fc) => removeItem(fc, id));
  }

  // ---------------------------------------------------------------- interno

  private push(prev: FreeCircuit): void {
    this.undoStack.push(prev);
    if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
  }

  /**
   * Pone `next` en el banco y en la escena sin tocar la pila de deshacer. Con una pieza de la bandeja a medio clavar,
   * si su primera pata quedó en un agujero que ahora no se puede usar (un deshacer volvió a ocupar ese agujero), la
   * pieza queda sin clavar: si no, cada clic fallaría con el mismo aviso hasta soltarla con Esc.
   */
  private setFc(next: FreeCircuit): void {
    if (next === this.fc) return;
    this.fc = next;
    const h = this.hold;
    if (h?.kind === "bin" && h.first !== null && checkPlacement(next.def, [h.first], undefined, { jumper: h.bin === "jumper" }) !== null) {
      this.hold = { ...h, first: null };
    }
    const b = this.host.bench;
    // el cursor es de la mesa (rueda o panel), como un puente quitado: un pote que sigue en el circuito lo conserva
    // aunque `editCircuit` lo cambie por otro objeto (otro valor, otra muestra, o el de antes al deshacer)
    this.cursors.clear();
    for (const [id, pot] of b.pots) this.cursors.set(id, pot.pos);
    b.editCircuit(next.def);
    for (const [id, pot] of b.pots) {
      const pos = this.cursors.get(id);
      if (pos !== undefined) pot.pos = pos;
    }
    // editCircuit no reinicia la ventana del multímetro: sin esto la lectura quedaría vieja
    b.refreshDmm();
    this.host.bb.build(b.circuit, b, this.host.hidden());
    this.host.changed(next);
  }

  /**
   * El circuito con el cursor de cada pote y (si `jumpers`) los puentes puestos o quitados como están en el banco: eso
   * se cambia desde el panel o la rueda y no pasa por el circuito. Lo que se apila o se guarda para volver tiene que
   * llevarlo, si no un puente quitado volvería puesto. La base de una edición lleva solo los cursores: los puentes del
   * circuito siguen diciendo cómo se armó (las pistas comparan contra eso). Sin diferencias devuelve `fc` mismo.
   */
  private withLive(fc: FreeCircuit, jumpers = true): FreeCircuit {
    const b = this.host.bench;
    const jumperDiffers = (j: JumperDef) => {
      const now = b.jumperPresent.get(j.id);
      return jumpers && now !== undefined && now !== (j.present ?? true);
    };
    const cursorDiffers = (p: PartDef) => {
      const pot = p.kind === "pot" ? b.pots.get(p.id) : undefined;
      return pot !== undefined && p.kind === "pot" && pot.pos !== (p.pos ?? 0.5);
    };
    if (!fc.def.jumpers.some(jumperDiffers) && !fc.def.parts.some(cursorDiffers)) return fc;
    const next = structuredClone(fc);
    for (const j of next.def.jumpers) {
      if (!jumperDiffers(j)) continue;
      if (b.jumperPresent.get(j.id)) delete j.present;
      else j.present = false;
    }
    for (const p of next.def.parts) if (p.kind === "pot" && cursorDiffers(p)) p.pos = b.pots.get(p.id)!.pos;
    return next;
  }

  private clearGhost(): void {
    this.seenHold = null;
    this.host.bb.showGhost(null);
    this.host.bb.showMarker(null);
  }

  private held(h: Hold, fc: FreeCircuit): Held {
    if (h.kind === "gen") return { id: "", bin: null, legs: 1, names: ["", ""], jumper: false, part: null };
    if (h.kind === "bin") {
      if (h.bin === "jumper") return { id: nextId(fc.def, "J"), bin: "jumper", legs: 2, names: legNames("jumper"), jumper: true, part: null };
      const three = h.bin === "bjt" || h.bin === "pot";
      const kind = h.bin === "led" ? "diode" : h.bin;
      return { id: defaultPart(fc, h.bin, NO_HOLES).id, bin: h.bin, legs: three ? 3 : 2, names: legNames(kind), jumper: false, part: null };
    }
    const p = h.before.def.parts.find((x) => x.id === h.id);
    if (!p) return { id: h.id, bin: "jumper", legs: 2, names: legNames("jumper"), jumper: true, part: null };
    const three = p.kind === "bjt" || p.kind === "pot";
    const electrolytic = p.kind === "capacitor" && kindOf(p.nominal) === "electrolitico";
    return { id: p.id, bin: binOf(p), legs: three ? 3 : 2, names: legNames(p.kind, electrolytic), jumper: false, part: p };
  }

  /** Los agujeros de una pieza de tres patas con la izquierda en `hole`: el TO-92 en columnas seguidas, el pote en n, n+2 y n+4. */
  private legHolesFor(held: Held, hole: string): string[] | null {
    return held.bin === "pot" ? potLegHoles(hole) : threeLegHoles(hole);
  }

  /** La pieza de tres patas que quedaría con la pata izquierda en `three[0]`. */
  private threeLegPart(h: Hold, fc: FreeCircuit, held: Held, three: string[]): PartDef {
    return held.part ? withLegs(held.part, three) : defaultPart(fc, (h as { bin: "bjt" | "pot" }).bin, three);
  }

  /**
   * Calcula, para el agujero apuntado, si el clic se puede hacer (`seenMsg`), si clava la primera pata
   * (`seenFirst`), el cartel y el fantasma. Si no cambiaron el agujero, la mano ni el circuito, no hace nada.
   */
  private see(hole: string | null): void {
    const h = this.hold;
    const fc = this.fc;
    if (!h || !fc) return;
    if (hole === this.seenHole && h === this.seenHold && fc === this.seenFc) return;
    this.seenHole = hole;
    this.seenHold = h;
    this.seenFc = fc;
    const held = this.held(h, fc);
    const keys = h.kind === "gen" ? "Esc cancela · Supr la deja en la mesa" : "Esc cancela · Supr descarta";
    this.seenFirst = false;
    if (hole === null) {
      this.seenMsg = OUTSIDE;
      this.seenLabel = `<span class="k">Clic en un agujero del protoboard · ${keys}</span>`;
      this.host.bb.showGhost(null);
      this.host.bb.showMarker(null);
      return;
    }
    let msg: string | null;
    let action: string;
    let ghost: string[] | null = null;
    if (h.kind === "gen") {
      msg = checkPlacement(fc.def, [hole], h.which === "pos" ? "gen+" : "gen-");
      action = `pinza ${h.which === "pos" ? "roja" : "negra"} del generador`;
    } else if (held.legs === 3) {
      const three = this.legHolesFor(held, hole);
      if (!three) {
        msg = OUTSIDE;
        action = "";
        ghost = [hole];
      } else {
        const p = this.threeLegPart(h, fc, held, three);
        msg = checkPlacement(fc.def, footprint(p));
        if (p.kind === "bjt") {
          ghost = [p.legs.c, p.legs.b, p.legs.e];
          action = `${held.id} con C en ${p.legs.c}, B en ${p.legs.b} y E en ${p.legs.e}`;
        } else {
          const legs = (p as PartDef & { kind: "pot" }).legs;
          ghost = [legs.a, legs.w, legs.b];
          action = `${held.id} con los extremos en ${legs.a} y ${legs.b} y el cursor en ${legs.w}`;
        }
      }
    } else {
      const first = h.first;
      const holes = first === null ? [hole] : [first, hole];
      msg = checkPlacement(fc.def, holes, undefined, { jumper: held.jumper });
      this.seenFirst = first === null;
      action = `${held.names[first === null ? 0 : 1]} de ${held.id}`;
      ghost = holes;
    }
    this.seenMsg = msg;
    this.seenLabel = msg ? `${holeLabel(hole)}<br><b>${msg}</b><br><span class="k">${keys}</span>` : `${holeLabel(hole)}<br><span class="k">Clic: ${action} · ${keys}</span>`;
    this.host.bb.showGhost(held.bin && ghost ? { bin: held.bin, holes: ghost, ok: msg === null } : null);
    this.host.bb.showMarker(hole);
  }

  /** La edición que sale de clavar lo que hay en la mano (tira el aviso si no se puede). */
  private place(h: Hold, fc: FreeCircuit, hole: string): FreeCircuit {
    if (h.kind === "gen") return setGenClip(fc, h.which, hole);
    const held = this.held(h, fc);
    const holes = held.legs === 3 ? this.legHolesFor(held, hole) : [h.first!, hole];
    if (!holes) throw new Error(OUTSIDE);
    if (h.kind === "bin") {
      if (h.bin === "jumper") return addJumper(fc, holes[0], holes[1]);
      return addPart(fc, defaultPart(fc, h.bin, holes));
    }
    return placeMoved(fc, h.before, h.id, holes);
  }
}

/**
 * Vuelve a clavar una pieza o un puente que se estaba moviendo, en el mismo lugar de la lista (el panel no cambia de
 * orden). La pieza conserva id, valores y muestra; el puente, su id, y recalcula color y arco, y queda puesto.
 */
function placeMoved(fc: FreeCircuit, before: FreeCircuit, id: string, holes: string[]): FreeCircuit {
  const next = structuredClone(fc);
  const pi = before.def.parts.findIndex((p) => p.id === id);
  if (pi >= 0) {
    const part = withLegs(before.def.parts[pi], holes);
    const msg = checkPlacement(fc.def, footprint(part));
    if (msg) throw new Error(msg);
    next.def.parts.splice(Math.min(pi, next.def.parts.length), 0, part);
    return next;
  }
  const ji = before.def.jumpers.findIndex((j) => j.id === id);
  const [a, b] = holes;
  const msg = checkPlacement(fc.def, holes, undefined, { jumper: true });
  if (msg) throw new Error(msg);
  const moved: JumperDef = { id, a, b, color: jumperColor(fc.def, a, b), arc: jumperArc(a, b) };
  next.def.jumpers.splice(Math.min(Math.max(ji, 0), next.def.jumpers.length), 0, moved);
  return next;
}
