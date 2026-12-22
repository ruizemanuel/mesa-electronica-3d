import * as THREE from "three";
import type { BjtModel, BjtPin } from "../sim/bjt";
import { lead } from "./cap3d";
import { MM, canvasTexture, std } from "./util";

/**
 * Semiconductores y potenciómetro a escala real sobre el protoboard (medidas en mm salvo que se indique).
 * - TO-92: cápsula de epoxi en forma de D (Ø 4,8 mm, cara plana de 4,2 mm, 4,8 mm de alto), patas de
 *   0,45 mm a 1,27 mm que se abren hasta los agujeros. El pinout se lee mirando la cara plana con las
 *   patas hacia abajo, de izquierda a derecha: E-B-C en el 2N2222A, C-B-E en el BC547.
 * - Potenciómetro de 16 mm de una galleta (WH148): carcasa niquelada con la galleta marrón atrás, parado sobre
 *   tres patas rectas a 5 mm, con buje roscado, tuerca y eje estriado con ranura que gira 300°.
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

/** Recorrido del eje (300°: el del Alpha de 16 mm; KLS no lo da para el WH148). */
export const POT_TURN = (300 * Math.PI) / 180;
/**
 * Ángulo del eje alrededor de su propio eje (+Z del pote, hacia quien lo mira de frente) para la posición del cursor.
 * Visto de frente la pata a queda a la izquierda y es el tope antihorario: girar en sentido horario lleva el cursor
 * hacia la pata b, como en los potes reales. Con el cursor al medio, la ranura queda vertical.
 */
export function potKnobAngle(pos: number): number {
  return -(pos - 0.5) * POT_TURN;
}

/**
 * Potenciómetro de 16 mm de una galleta, con patas rectas (KLS4-WH148, plano WH148-1B-φ4F), en mm. Se arma en el marco
 * de las patas: X de a hacia b, Y hacia arriba desde el protoboard y Z hacia el frente, adonde mira el eje.
 * - Carcasa Ø17 (`can`), de `back` detrás de la fila de patas (la tapa trasera) a `front` delante (la cara de montaje).
 * - Eje a `axisH` de altura: la carcasa queda a 4 mm del protoboard.
 * - Patas a 5 mm (en el protoboard, dos pasos de 2,54), en la placa de terminales de `board` de ancho.
 * - Buje M7 × 0,75 de `bushL` de largo, con tuerca y arandela; eje de `shaftD` con `teeth` estrías, que termina
 *   `shaftL` delante de la cara de montaje; traba antigiro de `lug` a `lugR` del centro.
 * `can`, `front` y `back` TIENEN QUE COINCIDIR con `POT_BODY` de src/sim/freebuild.ts (la huella en el protoboard): un
 * test de breadboard3d.test.ts lo controla.
 */
export const POT = { can: 17, front: 8.8, back: 2.2, axisH: 12.5, board: 15, bushD: 7, bushL: 6.2, shaftD: 6, shaftL: 15, teeth: 18, lug: 2.8, lugR: 7.8 };
/** Ranura del eje: el plano la dibuja sin cota; 1 mm de ancho y 6 de hondo son estimados de la foto. */
const POT_SLOT = { w: 1, depth: 6 };

/** Valor impreso como en los potenciómetros: B (lineal) y el valor con la K en lugar de la coma ("B4K7"). */
function potMarking(nominal: number): string {
  if (nominal >= 1e6) return `B${String(nominal / 1e6).replace(".", "M")}${nominal % 1e6 ? "" : "M"}`;
  if (nominal >= 1e3) return `B${String(nominal / 1e3).replace(".", "K")}${nominal % 1e3 ? "" : "K"}`;
  return `B${nominal}`;
}

const potFronts = new Map<string, THREE.CanvasTexture>();
/** Valor impreso arriba de la carcasa. Uno por texto, compartido entre potes (`disposeTree` no lo libera). */
function potFrontTexture(text: string): THREE.CanvasTexture {
  const cached = potFronts.get(text);
  if (cached) return cached;
  const { ctx, tex } = canvasTexture(256, 128);
  tex.userData.shared = true;
  potFronts.set(text, tex);
  ctx.clearRect(0, 0, 256, 128);
  ctx.fillStyle = "rgba(28,30,34,0.9)";
  ctx.font = "700 64px Inter, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 66);
  return tex;
}

let threadTex: THREE.CanvasTexture | null = null;
/** Rosca del buje: una raya oscura por vuelta, repetida a lo largo (una sola, compartida). */
function threadTexture(): THREE.CanvasTexture {
  if (threadTex) return threadTex;
  const { ctx, tex } = canvasTexture(8, 32);
  tex.userData.shared = true;
  threadTex = tex;
  ctx.fillStyle = "#c2c6cc";
  ctx.fillRect(0, 0, 8, 32);
  ctx.fillStyle = "#6e7279";
  ctx.fillRect(0, 22, 8, 7);
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, Math.round(POT.bushL / 0.75));
  return tex;
}

interface PotGeometries {
  shell: THREE.BufferGeometry;
  rear: THREE.BufferGeometry;
  board: THREE.BufferGeometry;
  rivet: THREE.BufferGeometry;
  pin: THREE.BufferGeometry;
  lug: THREE.BufferGeometry;
  washer: THREE.BufferGeometry;
  nut: THREE.BufferGeometry;
  bush: THREE.BufferGeometry;
  shaft: THREE.BufferGeometry;
  knurl: THREE.BufferGeometry;
  slot: THREE.BufferGeometry;
  marking: THREE.BufferGeometry;
  hit: THREE.BufferGeometry;
  hitShaft: THREE.BufferGeometry;
}
let potGeo: PotGeometries | null = null;
/**
 * Las geometrías del pote, ya ubicadas en su marco (las del eje, alrededor del eje: van en el grupo que gira). Se arman
 * una vez y se comparten entre potes (`disposeTree` no las libera).
 */
function potGeometries(): PotGeometries {
  if (potGeo) return potGeo;
  const { can, front, back, axisH, board, bushD, bushL, shaftD, shaftL, teeth, lug, lugR } = POT;
  const r = can / 2;
  /** Cilindro de radio `rad` sobre el eje Z, de z0 a z1, a la altura y. */
  const alongZ = (rad: number, z0: number, z1: number, y: number, seg = 48) =>
    new THREE.CylinderGeometry(rad * MM, rad * MM, (z1 - z0) * MM, seg).rotateX(Math.PI / 2).translate(0, y * MM, ((z0 + z1) / 2) * MM);
  // estriado: estrella de 18 dientes extruida sobre +Z, del final de la parte lisa a la punta
  const tip = front + shaftL;
  const knurlFrom = front + bushL + 1.6;
  const star = new THREE.Shape();
  for (let i = 0; i <= 2 * teeth; i++) {
    const ang = (i / (2 * teeth)) * Math.PI * 2;
    const rad = (i % 2 === 0 ? shaftD / 2 : shaftD / 2 - 0.28) * MM;
    if (i === 0) star.moveTo(rad * Math.cos(ang), rad * Math.sin(ang));
    else star.lineTo(rad * Math.cos(ang), rad * Math.sin(ang));
  }
  const knurl = new THREE.ExtrudeGeometry(star, { depth: (tip - knurlFrom) * MM, bevelEnabled: false }).translate(0, 0, knurlFrom * MM);
  // valor impreso: un plano curvado sobre la carcasa, arriba y hacia el frente (el texto se lee de frente)
  const R = r + 0.03;
  const marking = new THREE.PlaneGeometry(7 * MM, 3.5 * MM, 16, 1);
  const pos = marking.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const th = pos.getX(i) / (R * MM);
    const along = pos.getY(i);
    pos.setXYZ(i, R * MM * Math.sin(th), (axisH + R * Math.cos(th)) * MM, 4.2 * MM - along);
  }
  marking.computeVertexNormals();
  potGeo = {
    // carcasa niquelada hasta la galleta marrón, que es la tapa trasera
    shell: alongZ(r, -0.4, front, axisH),
    rear: alongZ(r - 0.1, -back, -0.4, axisH),
    // placa de terminales: la parte de la galleta que baja hasta el asiento, con las patas remachadas
    board: new THREE.BoxGeometry(board * MM, 9.2 * MM, 1.6 * MM).translate(0, 5.4 * MM, -1.2 * MM),
    rivet: alongZ(0.8, -0.45, 0.15, 3, 16),
    // pata plana de 1 × 0,3 mm, del remache hasta 3 mm adentro del agujero
    pin: new THREE.BoxGeometry(1 * MM, 6.6 * MM, 0.3 * MM).translate(0, 0.3 * MM, 0),
    lug: new THREE.BoxGeometry(2 * MM, 1 * MM, lug * MM).translate(0, (axisH + lugR) * MM, (front + lug / 2) * MM),
    washer: alongZ(5, front, front + 0.5, axisH, 32),
    // tuerca hexagonal de 9 mm entre caras
    nut: alongZ(9 / Math.sqrt(3), front + 0.5, front + 2.5, axisH, 6),
    bush: alongZ(bushD / 2, front, front + bushL, axisH, 32),
    shaft: alongZ(shaftD / 2, front + bushL, knurlFrom, 0, 32),
    knurl,
    slot: new THREE.BoxGeometry(POT_SLOT.w * MM, (shaftD + 0.1) * MM, (POT_SLOT.depth + 0.05) * MM).translate(0, 0, (tip + 0.05 - (POT_SLOT.depth + 0.05) / 2) * MM),
    marking,
    // selección en dos cajas, la carcasa y el eje (del ancho del buje): una sola, hasta la punta del eje, taparía los
    // agujeros de RB+ delante de la carcasa y la mesa a los costados del eje. Al frente, sin margen: RB+ está a 0,09 mm.
    hit: new THREE.BoxGeometry((can + 0.6) * MM, (axisH + r + 0.6) * MM, (back + 0.3 + front) * MM).translate(0, ((axisH + r + 0.6) / 2) * MM, ((front - back - 0.3) / 2) * MM),
    hitShaft: new THREE.BoxGeometry((bushD + 0.2) * MM, (bushD + 0.2) * MM, (tip - front + 0.3) * MM).translate(0, axisH * MM, ((front + tip + 0.3) / 2) * MM),
  };
  for (const g of Object.values(potGeo)) g.userData.shared = true;
  return potGeo;
}

interface PotMaterials {
  nickel: THREE.Material;
  brown: THREE.Material;
  tin: THREE.Material;
  steel: THREE.Material;
  thread: THREE.Material;
  dark: THREE.Material;
  hit: THREE.Material;
}
let potMat: PotMaterials | null = null;
/** Materiales del pote, compartidos entre potes (`disposeTree` no los libera). */
function potMaterials(): PotMaterials {
  if (potMat) return potMat;
  potMat = {
    nickel: std("#c4c8cd", 0.32, 0.85),
    brown: std("#6e4120", 0.75),
    tin: std("#d3d5d8", 0.35, 0.8),
    steel: std("#b6bac0", 0.28, 0.9),
    thread: new THREE.MeshStandardMaterial({ map: threadTexture(), roughness: 0.35, metalness: 0.85 }),
    dark: std("#141518", 0.6),
    hit: new THREE.MeshBasicMaterial({ visible: false }),
  };
  for (const m of Object.values(potMat)) m.userData.shared = true;
  return potMat;
}

const potPrints = new Map<string, THREE.MeshBasicMaterial>();
/** Material del valor impreso, uno por texto y compartido. */
function potPrintMaterial(text: string): THREE.MeshBasicMaterial {
  let m = potPrints.get(text);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ map: potFrontTexture(text), transparent: true, depthWrite: false });
    m.userData.shared = true;
    potPrints.set(text, m);
  }
  return m;
}

export interface Pot3D {
  group: THREE.Group;
  /** Eje: se gira con potKnobAngle alrededor de su +Z (el eje del pote). */
  knob: THREE.Group;
}

/**
 * Potenciómetro de 16 mm (WH148) con las patas a, w y b en los agujeros (`a`, `w`, `b`, en el marco del protoboard),
 * parado sobre el protoboard. El eje mira hacia donde a queda a la izquierda; la carcasa llega 2,2 mm detrás de las
 * patas y 8,8 delante. `hidden`: sin el valor impreso (modo ejercicio).
 */
export function buildPot(nominal: number, a: THREE.Vector3, w: THREE.Vector3, b: THREE.Vector3, hidden = false): Pot3D {
  const geo = potGeometries();
  const mat = potMaterials();
  const group = new THREE.Group();
  const f = rowFrame(a, b);
  group.position.copy(f.mid);
  group.quaternion.copy(f.quaternion);
  const can = new THREE.Group();
  can.name = "can";
  can.add(new THREE.Mesh(geo.shell, mat.nickel), new THREE.Mesh(geo.rear, mat.brown));
  group.add(can, new THREE.Mesh(geo.board, mat.brown), new THREE.Mesh(geo.lug, mat.nickel), new THREE.Mesh(geo.washer, mat.steel));
  group.add(new THREE.Mesh(geo.nut, mat.steel), new THREE.Mesh(geo.bush, mat.thread));
  // patas rectas: bajan de los remaches de la placa a los agujeros
  for (const hole of [a, w, b]) {
    const p = toLocal(f, hole);
    const pin = new THREE.Mesh(geo.pin, mat.tin);
    pin.position.set(p.x, 0, p.z);
    const rivet = new THREE.Mesh(geo.rivet, mat.tin);
    rivet.position.set(p.x, 0, p.z);
    group.add(pin, rivet);
  }
  if (!hidden) {
    const print = new THREE.Mesh(geo.marking, potPrintMaterial(potMarking(nominal)));
    print.name = "marking";
    group.add(print);
  }
  // eje: gira alrededor de su eje (Z), con el origen sobre él
  const knob = new THREE.Group();
  knob.name = "shaft";
  knob.position.y = POT.axisH * MM;
  knob.add(new THREE.Mesh(geo.shaft, mat.steel), new THREE.Mesh(geo.knurl, mat.steel), new THREE.Mesh(geo.slot, mat.dark));
  group.add(knob);
  group.add(new THREE.Mesh(geo.hit, mat.hit), new THREE.Mesh(geo.hitShaft, mat.hit));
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
