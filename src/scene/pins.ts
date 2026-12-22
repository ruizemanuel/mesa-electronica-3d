import * as THREE from "three";
import type { Bench, ProbeId, ProbeTarget } from "../sim/bench";
import { PSU_PIN } from "../sim/freebuild";
import type { Breadboard3D } from "./breadboard3d";
import type { Fgen3D } from "./fgen3d";
import type { Cable } from "./leads";
import type { Psu3D } from "./psu3d";
import { MM, bncPose, disposeTree, shadows, std, tag } from "./util";
import { BENCH_TOP } from "./world";

const V3 = THREE.Vector3;

export interface PinDeps {
  scene: THREE.Scene;
  bench: Bench;
  bb: Breadboard3D;
  psu3d: Psu3D;
  fgen3d: Fgen3D;
  cables: Record<"genRed" | "genBlack", Cable>;
}

export interface Pins {
  pinTop: Record<"psu+" | "psu-", THREE.Vector3>;
  genPins: THREE.Group;
  genClips: Record<"pos" | "neg", { group: THREE.Group | null; end: THREE.Vector3; dir: THREE.Vector3 }>;
  buildGenPins(): void;
  probePose(c: ProbeId, t: ProbeTarget, hover?: boolean): { tip: THREE.Vector3; dir: THREE.Vector3 };
}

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

// posición de reposo de las puntas sobre la mesa
const REST: Record<ProbeId, { tip: THREE.Vector3; dir: THREE.Vector3 }> = {
  red: { tip: new V3(0.125, BENCH_TOP + 0.0035, 0.228), dir: new V3(0.62, 0.06, -0.36).normalize() },
  black: { tip: new V3(0.14, BENCH_TOP + 0.0035, 0.206), dir: new V3(0.66, 0.06, -0.3).normalize() },
  ch1: { tip: new V3(-0.16, BENCH_TOP + 0.0045, 0.2), dir: new V3(0.25, 0.05, -0.97).normalize() },
  ch2: { tip: new V3(-0.125, BENCH_TOP + 0.0045, 0.212), dir: new V3(0.3, 0.05, -0.95).normalize() },
  sgnd: { tip: new V3(-0.185, BENCH_TOP + 0.003, 0.17), dir: new V3(0.2, 0.08, -0.97).normalize() },
};

export function createPins({ scene, bench, bb, psu3d, fgen3d, cables }: PinDeps): Pins {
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

  return { pinTop, genPins, genClips, buildGenPins, probePose };
}
