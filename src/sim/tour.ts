import { PROBE_IDS, type Bench, type ProbeColor, type ProbeId, type ProbeTarget } from "./bench";
import { DIAL_POSITIONS, positionOf } from "./dmm";

export const TOUR_CIRCUIT = "ohm";
export type TourSide = "top" | "bottom";
/** Agujeros libres de las dos tiras de R1: en las otras filas están los puentes y las patas. */
export const TOUR_HOLE: Record<TourSide, string> = { top: "14c", bottom: "14h" };

export type TourState =
  | { step: 1 | 2 | 3 | 4; kind: "jumper"; ring: string }
  | { step: 1; kind: "jack"; ring: "jack" }
  | { step: 1; kind: "dial"; ring: "dial"; turns: number }
  | { step: 2 | 3; kind: "take"; ring: ProbeColor; probe: ProbeColor; side: TourSide; where: ProbeTarget }
  | { step: 1 | 2 | 3; kind: "place"; ring: TourSide; probe: ProbeColor; side: TourSide }
  | { step: 4; kind: "output"; ring: "output" }
  | { step: 4; kind: "wait" | "noReading"; ring: null }
  | { step: "fin"; kind: "done"; ring: null; reversed: boolean };

/** Con J1 y J2 puestos, el riel y el borne de cada lado miden lo mismo que la tira de R1. */
const SIDE_NETS: Record<TourSide, string[]> = { top: ["T14", "RT+", "psu+"], bottom: ["B14", "RB-", "psu-"] };
const MIN_READING = 1;
const READING_WAIT = 1;

function sideOf(b: Bench, t: ProbeTarget): TourSide | null {
  if (!t) return null;
  const net = b.netOf(t, "");
  return SIDE_NETS.top.includes(net) ? "top" : SIDE_NETS.bottom.includes(net) ? "bottom" : null;
}
const opposite = (s: TourSide): TourSide => (s === "top" ? "bottom" : "top");

/** `waited`: segundos en el paso 4 con la fuente prendida y sin lectura. */
export function tourState(b: Bench, holding: ProbeId | null, waited: number): TourState {
  const d = b.dmm;
  const held = holding === "red" || holding === "black" ? holding : null;
  const red = held === "red" ? null : sideOf(b, b.probes.red);
  const black = held === "black" ? null : sideOf(b, b.probes.black);
  const meterReady = d.dial === "VDC" && d.red === "VOhm";
  const step = !meterReady ? 1 : !red ? 2 : black !== opposite(red) ? 3 : 4;
  const sideFor = (c: ProbeColor): TourSide => {
    const other = c === "red" ? black : red;
    return other ? opposite(other) : c === "red" ? "top" : "bottom";
  };

  // Con una punta en la mano, cualquier clic la suelta: pedir otra cosa la haría fallar.
  if (held && step !== 4) return { step, kind: "place", ring: sideFor(held), probe: held, side: sideFor(held) };

  const removed = b.circuit.jumpers.find((j) => !b.jumperPresent.get(j.id));
  if (removed) return { step, kind: "jumper", ring: removed.id };

  if (step === 1) {
    if (d.red !== "VOhm") return { step, kind: "jack", ring: "jack" };
    return { step, kind: "dial", ring: "dial", turns: DIAL_POSITIONS.indexOf("VDC") - DIAL_POSITIONS.indexOf(positionOf(d.dial)) };
  }
  if (step === 2 || step === 3) {
    const probe = step === 2 ? "red" : "black";
    return { step, kind: "take", ring: probe, probe, side: sideFor(probe), where: b.probes[probe] };
  }
  if (!b.psu.output) return { step, kind: "output", ring: "output" };
  const v = d.display.on && !d.hold && d.relRef === null ? d.display.value : null;
  if (v !== null && Math.abs(v) >= MIN_READING) return { step: "fin", kind: "done", ring: null, reversed: v < 0 };
  return { step, kind: waited < READING_WAIT ? "wait" : "noReading", ring: null };
}

export type TourPhase = "offer" | "steps" | "fin" | "closed";

export class TourRun {
  phase: TourPhase = "closed";
  state: TourState | null = null;
  private waited = 0;
  private touched = "";
  private held: ProbeId | null = null;

  constructor(private readonly bench: Bench) {}

  offer(): void {
    this.enter("offer");
  }
  start(): void {
    this.enter("steps");
    this.state = tourState(this.bench, null, 0);
  }
  close(): void {
    this.phase = "closed";
    this.state = null;
  }
  tick(dt: number, holding: ProbeId | null, exercise: boolean): void {
    if (this.phase === "closed") return;
    const used = this.phase !== "steps" && this.key() !== this.touched;
    const took = this.phase === "fin" && holding !== null && holding !== this.held;
    this.held = holding;
    if (used || took || exercise || this.bench.circuit.id !== TOUR_CIRCUIT) {
      this.close();
      return;
    }
    if (this.phase !== "steps") return;
    const waiting = this.state?.kind === "wait" || this.state?.kind === "noReading";
    this.waited = waiting ? this.waited + dt : 0;
    this.state = tourState(this.bench, holding, this.waited);
    if (this.state.step === "fin") {
      this.phase = "fin";
      this.touched = this.key();
    }
  }

  private enter(phase: "offer" | "steps"): void {
    this.phase = phase;
    this.state = null;
    this.waited = 0;
    this.touched = this.key();
  }
  private key(): string {
    const b = this.bench;
    const probes = PROBE_IDS.map((p) => b.netOf(b.probes[p], "libre")).join();
    return [b.circuit.id, b.dmm.dial, b.dmm.red, b.dmm.hold, b.dmm.relRef !== null, probes, [...b.jumperPresent.values()].join(), b.psu.output, b.psu.vset, b.psu.iset].join("|");
  }
}
