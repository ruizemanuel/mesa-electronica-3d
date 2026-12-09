import * as THREE from "three";
import type { BjtModel, BjtPin } from "../sim/bjt";
import { lead } from "./cap3d";
import { MM, canvasTexture, std } from "./util";

/**
 * Semiconductores y potenciómetro a escala real sobre el protoboard (medidas en mm salvo que se indique).
 * - TO-92: cápsula de epoxi en forma de D (Ø 4,8 mm, cara plana de 4,2 mm, 4,8 mm de alto), patas de
 *   0,45 mm a 1,27 mm que se abren hasta los agujeros. El pinout se lee mirando la cara plana con las
 *   patas hacia abajo, de izquierda a derecha: E-B-C en el 2N2222A, C-B-E en el BC547.
 * - Potenciómetro de 9 mm con eje vertical (tipo RV09): cuerpo de plástico con tapa metálica, tres
 *   patas a 2,5 mm al frente y perilla moleteada con la marca blanca, que recorre 300°.
 * - Zener DO-35: vidrio anaranjado con los dos tetones plateados adentro y la banda negra del cátodo.
 */

const UP = new THREE.Vector3(0, 1, 0);

export interface RowFrame {
  /** Punto medio entre la primera y la última pata (sobre la placa). */
  mid: THREE.Vector3;
  /** De la primera pata a la última, horizontal. */
  right: THREE.Vector3;
  /** Normal del frente (horizontal): quien mira desde ese lado ve las patas en orden, de izquierda a derecha. */
  normal: THREE.Vector3;
  /** Rotación del marco local (X = right, Y = arriba, Z = normal). */
  quaternion: THREE.Quaternion;
}

/** Marco de una pieza con las patas en fila, de `first` a `last` vistas de frente. */
export function rowFrame(first: THREE.Vector3, last: THREE.Vector3): RowFrame {
  const right = last.clone().sub(first).setY(0);
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  const normal = right.clone().cross(UP); // right × up: mirando hacia −normal, right queda a la derecha
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, UP, normal));
  return { mid: first.clone().add(last).multiplyScalar(0.5), right, normal, quaternion };
}

/** Marco del TO-92: la cara plana mira hacia donde las patas se ven en el orden del pinout del modelo. */
export function to92Frame(pinout: readonly BjtPin[], pins: Record<BjtPin, THREE.Vector3>): RowFrame {
  return rowFrame(pins[pinout[0]], pins[pinout[2]]);
}

/** Pasa un punto del marco del protoboard al marco local de la pieza. */
function toLocal(f: RowFrame, p: THREE.Vector3): THREE.Vector3 {
  return p.clone().sub(f.mid).applyQuaternion(f.quaternion.clone().invert());
}

// ------------------------------------------------------------------ TO-92

const TO92 = { r: 2.4, flat: 1.2, h: 4.8, lift: 3.0, pitch: 1.27, lead: 0.22 };

let to92Geo: THREE.ExtrudeGeometry | null = null;
/** Cuerpo en D extruido hacia arriba, con la cara plana en z = +flat (compartido entre transistores: `disposeTree` no lo libera). */
function to92Geometry(): THREE.ExtrudeGeometry {
  if (to92Geo) return to92Geo;
  const { r, flat, h } = TO92;
  // el bisel agranda la forma `grow` mm hacia afuera: se dibuja más chica para que mida r y flat
  const grow = 0.2;
  const rs = r - grow;
  const fs = flat - grow;
  const a = Math.asin(fs / rs);
  const s = new THREE.Shape();
  // en la forma, y = −z después de girarla; la cara plana queda en y = −flat
  s.absarc(0, 0, rs, -a, Math.PI + a, false);
  s.closePath();
  const bevel = 0.25;
  const geo = new THREE.ExtrudeGeometry(s, { depth: h - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: grow, bevelSegments: 2, curveSegments: 28 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  geo.scale(MM, MM, MM);
  geo.userData.shared = true;
  to92Geo = geo;
  return geo;
}

const to92Labels = new Map<string, THREE.CanvasTexture>();
/**
 * Leyenda de la cara plana: el tipo en dos renglones, como lo imprimen los fabricantes. Una por tipo y estado,
 * compartida entre transistores (`disposeTree` no la libera): así reconstruir el protoboard no dibuja otra.
 */
function to92Label(name: string, burned: boolean): THREE.CanvasTexture {
  const key = `${name}|${burned}`;
  const cached = to92Labels.get(key);
  if (cached) return cached;
  const { ctx, tex } = canvasTexture(256, 256);
  tex.userData.shared = true;
  to92Labels.set(key, tex);
  ctx.clearRect(0, 0, 256, 256);
  const [l1, l2] = name.startsWith("BC") ? ["BC", name.slice(2)] : [name.slice(0, 2), name.slice(2)];
  ctx.fillStyle = burned ? "rgba(120,110,100,0.55)" : "rgba(214,218,224,0.92)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 74px Inter, Arial, sans-serif";
  ctx.fillText(l1, 128, 84);
  ctx.font = "700 66px Inter, Arial, sans-serif";
  ctx.fillText(l2, 128, 168);
  if (burned) {
    // la cápsula se rajó: cráter marrón en el centro
    const g = ctx.createRadialGradient(132, 120, 4, 132, 120, 70);
    g.addColorStop(0, "rgba(30,18,10,0.95)");
    g.addColorStop(0.5, "rgba(70,44,26,0.75)");
    g.addColorStop(1, "rgba(70,44,26,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  return tex;
}

export interface Bjt3D {
  group: THREE.Group;
}

/** Transistor TO-92 con cada pata en el agujero que dice la pieza (`pins`, en el marco del protoboard). */
export function buildTo92(m: BjtModel, pins: Record<BjtPin, THREE.Vector3>, burned: boolean): Bjt3D {
  const group = new THREE.Group();
  const f = to92Frame(m.pinout, pins);
  group.position.copy(f.mid);
  group.quaternion.copy(f.quaternion);
  const { r, flat, h, lift, pitch } = TO92;
  const body = new THREE.Mesh(to92Geometry(), std(burned ? "#2b2622" : "#141414", burned ? 0.95 : 0.55));
  body.position.y = lift * MM;
  group.add(body);
  const label = new THREE.Mesh(new THREE.PlaneGeometry(3.7 * MM, 3.7 * MM), new THREE.MeshBasicMaterial({ map: to92Label(m.name, burned), transparent: true, depthWrite: false }));
  label.position.set(0, (lift + h / 2 + 0.2) * MM, (flat + 0.03) * MM);
  group.add(label);
  // patas: salen de abajo a 1,27 mm y se abren (o se cierran) hasta los agujeros
  m.pinout.forEach((pin, i) => {
    const from = new THREE.Vector3((i - 1) * pitch * MM, (lift + 0.1) * MM, 0);
    group.add(lead(from, toLocal(f, pins[pin]), TO92.lead));
  });
  const half = Math.max(r, ...m.pinout.map((p) => Math.abs(toLocal(f, pins[p]).x / MM)));
  const hit = new THREE.Mesh(new THREE.BoxGeometry((2 * half + 1.5) * MM, (lift + h + 1) * MM, (2 * r + 1.5) * MM), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = ((lift + h + 1) / 2) * MM;
  group.add(hit);
  return { group };
}

// ------------------------------------------------------------------ potenciómetro

/** Recorrido de la perilla (300°, como los potenciómetros de carbón comunes). */
export const POT_TURN = (300 * Math.PI) / 180;
/**
 * Ángulo de la perilla alrededor de +Y (antihorario visto desde arriba) para la posición del cursor. La
 * pata a es el tope antihorario: girar en sentido horario lleva el cursor hacia la pata b.
 */
export function potKnobAngle(pos: number): number {
  return -(pos - 0.5) * POT_TURN;
}

const POT = { w: 9.8, d: 9.6, h: 5.2, front: 0.9, pitch: 2.5, knobR: 4.6, knobH: 7 };

/** Valor impreso como en los potenciómetros: B (lineal) y el valor con la K en lugar de la coma ("B4K7"). */
function potMarking(nominal: number): string {
  if (nominal >= 1e6) return `B${String(nominal / 1e6).replace(".", "M")}${nominal % 1e6 ? "" : "M"}`;
  if (nominal >= 1e3) return `B${String(nominal / 1e3).replace(".", "K")}${nominal % 1e3 ? "" : "K"}`;
  return `B${nominal}`;
}

const potFronts = new Map<string, THREE.CanvasTexture>();
/** Valor impreso en el frente del pote. Uno por texto, compartido entre potes (`disposeTree` no lo libera). */
function potFrontTexture(text: string): THREE.CanvasTexture {
  const cached = potFronts.get(text);
  if (cached) return cached;
  const { ctx, tex } = canvasTexture(256, 128);
  tex.userData.shared = true;
  potFronts.set(text, tex);
  ctx.clearRect(0, 0, 256, 128);
  ctx.fillStyle = "rgba(236,240,246,0.92)";
  ctx.font = "700 64px Inter, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 66);
  return tex;
}

let knurlTex: THREE.CanvasTexture | null = null;
/** Moleteado de la perilla: rayas verticales alrededor (una sola, compartida: `disposeTree` no la libera). */
function knurlTexture(): THREE.CanvasTexture {
  if (knurlTex) return knurlTex;
  const { ctx, tex } = canvasTexture(256, 32);
  tex.userData.shared = true;
  knurlTex = tex;
  ctx.fillStyle = "#24262a";
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = "#121315";
  for (let x = 0; x < 256; x += 8) ctx.fillRect(x, 0, 3, 32);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export interface Pot3D {
  group: THREE.Group;
  /** Perilla: se gira con potKnobAngle alrededor de su +Y. */
  knob: THREE.Group;
}

/**
 * Potenciómetro con las patas a, w y b en los agujeros (`a`, `w`, `b`, en el marco del protoboard). El
 * frente de las patas mira hacia donde a queda a la izquierda; el cuerpo se extiende hacia atrás.
 * `hidden`: sin el valor impreso (modo ejercicio).
 */
export function buildPot(nominal: number, a: THREE.Vector3, w: THREE.Vector3, b: THREE.Vector3, hidden = false): Pot3D {
  const group = new THREE.Group();
  const f = rowFrame(a, b);
  group.position.copy(f.mid);
  group.quaternion.copy(f.quaternion);
  const { w: W, d: D, h: H, front, pitch, knobR, knobH } = POT;
  const zc = front - D / 2;
  const base = 0.4;
  const body = new THREE.Mesh(new THREE.BoxGeometry(W * MM, H * MM, D * MM), std("#1f4fa8", 0.6));
  body.position.set(0, (base + H / 2) * MM, zc * MM);
  group.add(body);
  const plate = new THREE.Mesh(new THREE.BoxGeometry((W - 0.2) * MM, 0.4 * MM, (D - 0.2) * MM), std("#b9bec6", 0.35, 0.85));
  plate.position.set(0, (base + H + 0.2) * MM, zc * MM);
  group.add(plate);
  if (!hidden) {
    const print = new THREE.Mesh(new THREE.PlaneGeometry(6 * MM, 3 * MM), new THREE.MeshBasicMaterial({ map: potFrontTexture(potMarking(nominal)), transparent: true, depthWrite: false }));
    print.position.set(0, (base + H * 0.55) * MM, (front + 0.02) * MM);
    group.add(print);
  }
  // eje y perilla
  const top = base + H + 0.4;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(3.2 * MM, 3.4 * MM, 1.2 * MM, 24), std("#3a3d42", 0.5));
  collar.position.set(0, (top + 0.6) * MM, zc * MM);
  group.add(collar);
  const knob = new THREE.Group();
  knob.position.set(0, (top + 1.2) * MM, zc * MM);
  const side = new THREE.MeshStandardMaterial({ map: knurlTexture(), roughness: 0.55 });
  const cap = std("#2e3136", 0.4);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(knobR * 0.92 * MM, knobR * MM, knobH * MM, 32), [side, cap, cap]);
  cyl.position.y = (knobH / 2) * MM;
  knob.add(cyl);
  // marca blanca en el techo, que apunta hacia atrás (−Z) con el cursor al medio
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.8 * MM, 0.3 * MM, knobR * 0.75 * MM), new THREE.MeshBasicMaterial({ color: "#f2f2f2" }));
  mark.position.set(0, (knobH + 0.1) * MM, -knobR * 0.45 * MM);
  knob.add(mark);
  group.add(knob);
  // patas: salen de abajo del cuerpo, junto al frente, y bajan a los agujeros
  [a, w, b].forEach((hole, i) => {
    const from = new THREE.Vector3((i - 1) * pitch * MM, (base + 0.1) * MM, (front - 0.9) * MM);
    group.add(lead(from, toLocal(f, hole), 0.3));
  });
  const hit = new THREE.Mesh(new THREE.BoxGeometry((W + 1) * MM, (top + knobH + 1.5) * MM, (D + 1) * MM), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.set(0, ((top + knobH + 1.5) / 2) * MM, zc * MM);
  group.add(hit);
  return { group, knob };
}

// ------------------------------------------------------------------ zener DO-35

/**
 * Vidrio del zener sobre el cuerpo axial (UV.y = 0 en el extremo del cátodo): anaranjado translúcido, con
 * los tetones plateados que se ven adentro, la pastilla en el medio y la banda negra del cátodo.
 * `hidden`: sin la tensión impresa (modo ejercicio).
 */
export function zenerBodyTexture(burned: boolean, marking: string, hidden: boolean): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const { ctx, tex } = canvasTexture(W, H);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = burned ? "rgba(60,34,24,0.92)" : "rgba(232,104,44,0.72)";
  ctx.fillRect(0, 0, W, H);
  if (!burned) {
    // tetones plateados vistos a través del vidrio anaranjado
    ctx.fillStyle = "rgba(150,118,100,0.9)";
    ctx.fillRect(0, 0.2 * H, W, 0.27 * H);
    ctx.fillRect(0, 0.53 * H, W, 0.27 * H);
    ctx.fillStyle = "rgba(40,30,26,0.95)";
    ctx.fillRect(0, 0.475 * H, W, 0.05 * H);
  }
  ctx.fillStyle = burned ? "#1a1412" : "#141414";
  ctx.fillRect(0, 0.02 * H, W, 0.12 * H);
  if (!hidden && !burned) {
    for (const u of [0.25, 0.75]) {
      ctx.save();
      ctx.translate(u * W, 0.7 * H);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = "rgba(24,18,14,0.8)";
      ctx.font = "700 17px Inter, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(marking, 0, 0);
      ctx.restore();
    }
  }
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}
