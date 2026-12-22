import * as THREE from "three";
import { BJT_MODELS, type BjtPart, type BjtPin } from "../sim/bjt";
import { capModel, type CapacitorPart } from "../sim/capacitor";
import { BB_COLS, BOTTOM_ROWS, RAILS, TOP_ROWS, railHasCol, type BjtDef, type CapacitorDef, type CircuitDef, type DiodeDef, type JumperDef, type PotDef, type ResistorDef } from "../sim/circuits";
import { DIODE_MODELS, type DiodePart } from "../sim/diode";
import { binPart, jumperArc, type TrayBin } from "../sim/freebuild";
import { buildCeramic, buildElectrolytic } from "./cap3d";
import type { PotPart } from "../sim/pot";
import { colorBands, techOf, type ResistorPart, type ResistorSpec } from "../sim/resistor";
import { buildLed, diodeBodyTexture, glowOf, type Led3D } from "./diode3d";
import { ghostify } from "./ghost3d";
import { buildPot, buildTo92, potKnobAngle, zenerBodyTexture } from "./semis3d";
import { MM, canvasTexture, disposeTree, roundedPath, shadows, std, tag, text } from "./util";

const P = 2.54; // mm
export const BB_W = 82.5;
export const BB_D = 54.8;
export const BB_H = 8.5;

const ROW_Z: Record<string, number> = {
  a: -13.97,
  b: -11.43,
  c: -8.89,
  d: -6.35,
  e: -3.81,
  f: 3.81,
  g: 6.35,
  h: 8.89,
  i: 11.43,
  j: 13.97,
};
const RAIL_Z: Record<string, number> = { "RT-": -22.86, "RT+": -20.32, "RB-": 20.32, "RB+": 22.86 };

export const colX = (col: number): number => (col - (BB_COLS + 1) / 2) * P;

/** Posición local (mm) de un agujero, sobre la superficie del protoboard. */
export function holeMM(hole: string): { x: number; z: number } {
  const m = /^(\d+)([a-j])$/.exec(hole);
  if (m) return { x: colX(Number(m[1])), z: ROW_Z[m[2]] };
  const r = /^(R[TB][+-]):(\d+)$/.exec(hole)!;
  return { x: colX(Number(r[2])), z: RAIL_Z[r[1]] };
}

export function allHoles(): string[] {
  const out: string[] = [];
  for (let c = 1; c <= BB_COLS; c++) {
    for (const r of [...TOP_ROWS, ...BOTTOM_ROWS]) out.push(`${c}${r}`);
    for (const rail of RAILS) if (railHasCol(c)) out.push(`${rail}:${c}`);
  }
  return out;
}

/** Medidas de un componente axial (mm): largo y diámetro del cuerpo, y diámetro de las patas. */
export interface AxialDims {
  len: number;
  dia: number;
  lead: number;
}

/** Dimensiones reales de cuerpo según potencia (mm). */
export function resistorDims(spec: ResistorSpec): AxialDims {
  const metal = techOf(spec) === "metal";
  switch (spec.power) {
    case 0.25:
      return { len: metal ? 6.3 : 6.0, dia: metal ? 2.4 : 2.3, lead: 0.6 };
    case 0.5:
      return { len: 9.0, dia: 3.2, lead: 0.6 };
    case 1:
      return { len: 11.0, dia: 4.5, lead: 0.8 };
    case 2:
      return { len: 15.0, dia: 5.0, lead: 0.8 };
  }
}

/**
 * Ubicación de las bandas como fracción del largo del cuerpo (0 = un extremo, 1 = el otro):
 * la primera cifra sobre el extremo abultado, las cifras y el multiplicador juntos, y la
 * tolerancia separada cerca del otro extremo. Todas del mismo ancho.
 */
export const BAND_LAYOUT = {
  4: { pos: [0.2, 0.33, 0.46, 0.8], width: 0.075 },
  5: { pos: [0.18, 0.29, 0.4, 0.51, 0.81], width: 0.065 },
} as const;

/**
 * Perfil "hueso" del cuerpo (extremos abultados), con UV.y proporcional a la posición axial.
 * LatheGeometry reparte la V según el índice de cada punto del perfil; como los puntos no están
 * equiespaciados, eso estiraba las bandas del centro. Acá se recalcula por largo real.
 */
export function resistorBodyGeometry(rMM: number, lenMM: number): THREE.LatheGeometry {
  const r = rMM;
  const L = lenMM;
  return latheAlongAxis(L, [
    [0, 0],
    [r * 0.55, 0],
    [r * 0.95, 0.06 * L],
    [r, 0.16 * L],
    [r * 0.86, 0.26 * L],
    [r * 0.86, 0.74 * L],
    [r, 0.84 * L],
    [r * 0.95, 0.94 * L],
    [r * 0.55, L],
    [0, L],
  ]);
}

/** Cuerpo cilíndrico de bordes redondeados del DO-41 (1N4007). */
export function diodeBodyGeometry(rMM: number, lenMM: number): THREE.LatheGeometry {
  const r = rMM;
  const L = lenMM;
  return latheAlongAxis(L, [
    [0, 0],
    [r * 0.62, 0],
    [r * 0.9, 0.025 * L],
    [r, 0.08 * L],
    [r, 0.92 * L],
    [r * 0.9, 0.975 * L],
    [r * 0.62, L],
    [0, L],
  ]);
}

/** Torno alrededor del eje Y centrado en el origen, con UV.y proporcional al largo real (0 a 1). */
function latheAlongAxis(L: number, pts: number[][]): THREE.LatheGeometry {
  const prof = pts.map(([x, y]) => new THREE.Vector2(x * MM, (y - L / 2) * MM));
  const geo = new THREE.LatheGeometry(prof, 32);
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) uv.setY(i, (pos.getY(i) / MM + L / 2) / L);
  uv.needsUpdate = true;
  return geo;
}

/** Una copia del nombre escrito en la cinta: dónde da la vuelta (U) y si el texto corre hacia +V (a lo largo, de la pata a a la b). */
interface TapeLabel {
  u: number;
  alongV: boolean;
}

/**
 * Dónde escribir el nombre para que se lea de los dos lados de la mesa: una copia inclinada 45° hacia
 * cada lado desde arriba, cada una con el sentido de lectura de quien la mira de ese lado (la de atrás,
 * dada vuelta). `dir` es el eje del cuerpo, de la pata a a la b, en las coordenadas del protoboard.
 * En LatheGeometry, U = φ / 2π y la normal es (sen φ, 0, cos φ) en el marco del cuerpo (eje Y local).
 */
export function tapeLabels(dir: THREE.Vector3): TapeLabel[] {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const up = new THREE.Vector3(0, 1, 0);
  const upLocal = up.clone().applyQuaternion(q.clone().invert());
  const phiUp = Math.atan2(upLocal.x, upLocal.z);
  return [-1, 1].map((side) => {
    const phi = phiUp + (side * Math.PI) / 4;
    const n = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi)).applyQuaternion(q).setY(0);
    // quien mira desde el lado n tiene la derecha en (−n) × arriba: el texto tiene que correr hacia ahí
    const right = n.clone().negate().cross(up);
    const u = (((phi / (2 * Math.PI)) % 1) + 1) % 1;
    return { u, alongV: right.dot(dir) >= 0 };
  });
}

/**
 * Cuerpo tapado con cinta de papel y el nombre escrito con fibra, como hace un docente para que no se
 * lea el código de colores (modo ejercicio). En el canvas, U da la vuelta al cuerpo y V va a lo largo:
 * el texto va rotado y estirado en U para que las letras no salgan deformadas.
 */
function tapeTexture(spec: ResistorSpec, label: string, lenMM: number, rMM: number, labels: TapeLabel[]): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const { ctx, tex } = canvasTexture(W, H);
  ctx.fillStyle = techOf(spec) === "metal" ? "#79a9d6" : "#d8bf8f";
  ctx.fillRect(0, 0, W, H);
  // la cinta cubre la zona de las bandas (del 12 % al 88 % del largo), con el borde algo irregular
  const y0 = 0.12 * H;
  const y1 = 0.88 * H;
  ctx.fillStyle = "#ece2c0";
  ctx.fillRect(0, y0, W, y1 - y0);
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(${150 + Math.random() * 60},${130 + Math.random() * 50},90,${0.05 + Math.random() * 0.06})`;
    ctx.fillRect(Math.random() * W, y0 + Math.random() * (y1 - y0), 2 + Math.random() * 6, 1 + Math.random() * 3);
  }
  ctx.fillStyle = "rgba(120,100,60,0.35)";
  ctx.fillRect(0, y0, W, 2);
  ctx.fillRect(0, y1 - 2, W, 2);
  // px por mm en cada eje de la textura
  const pxU = W / (2 * Math.PI * rMM);
  const pxV = H / lenMM;
  const size = 1.45 * pxU; // letras de 1,45 mm de alto
  ctx.fillStyle = "#1d2a6b";
  ctx.font = `800 ${size}px "Inter", "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const l of labels) {
    // también corrida una vuelta, por si la copia cae sobre la costura de la textura (U = 0 = 1)
    for (const k of [-1, 0, 1]) {
      ctx.save();
      ctx.translate((l.u + k) * W, H / 2);
      // la fila 0 del canvas es V = 1: girar −90° deja la línea de base hacia +V
      ctx.rotate(l.alongV ? -Math.PI / 2 : Math.PI / 2);
      ctx.scale(pxV / pxU, 1);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  }
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

const bandTextures = new Map<string, THREE.CanvasTexture>();
/**
 * Cuerpo del resistor con sus bandas (o quemado). Una por dibujo, compartida entre resistores (`disposeTree` no la
 * libera): reconstruir el protoboard en cada edición no dibuja otra. El dibujo depende del color del cuerpo (la
 * tecnología), del valor y de la tolerancia; quemado, de nada (es uno solo).
 */
export function bandTexture(spec: ResistorSpec, burned: boolean): THREE.CanvasTexture {
  const metal = techOf(spec) === "metal";
  const key = burned ? "quemado" : `${metal}|${spec.nominal}|${spec.tolerance}`;
  const cached = bandTextures.get(key);
  if (cached) return cached;
  const { canvas, ctx, tex } = canvasTexture(64, 256);
  tex.userData.shared = true;
  bandTextures.set(key, tex);
  ctx.fillStyle = burned ? "#2a2018" : metal ? "#79a9d6" : "#d8bf8f";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!burned) {
    const bands = colorBands(spec.nominal, spec.tolerance);
    const { pos, width } = BAND_LAYOUT[bands.length as 4 | 5];
    bands.forEach((b, i) => {
      ctx.fillStyle = b.hex;
      // flipY: la fila 0 del canvas es V = 1, así que la fracción axial p va en 1 − p
      const y0 = (1 - pos[i] - width / 2) * canvas.height;
      ctx.fillRect(0, y0, canvas.width, width * canvas.height);
    });
  } else {
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    for (let i = 0; i < 40; i++) ctx.fillRect(Math.random() * 64, Math.random() * 256, 6, 10);
  }
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** 1N4007 (DO-41) y zener de vidrio (DO-35): cuerpo y patas, en mm. */
const DO41: AxialDims = { len: 5.2, dia: 2.7, lead: 0.8 };
const DO35: AxialDims = { len: 3.8, dia: 1.9, lead: 0.5 };

/**
 * Componente axial clavado entre las bocas de dos agujeros `a` y `b` (en m, sobre una superficie horizontal: la placa
 * o la goma de la bandeja): cuerpo horizontal a un poco más de su radio sobre la superficie y patas dobladas hacia
 * los agujeros. La fracción axial 0 del cuerpo queda del lado de `a`.
 */
export function buildAxial(
  group: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  dims: AxialDims,
  geometry: (r: number, len: number) => THREE.BufferGeometry,
  material: (len: number) => THREE.Material,
): void {
  const surface = a.y;
  const span = a.distanceTo(b) / MM;
  const r = dims.dia / 2;
  const h = surface + (r + 0.8) * MM; // altura del eje
  const dir = b.clone().sub(a).normalize();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const L = Math.min(dims.len, span - 2.4);
  const body = new THREE.Mesh(geometry(r, L), material(L));
  body.position.copy(mid).setY(h);
  body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  group.add(body);

  // patas de cobre estañado
  const leadMat = std("#c9ccd1", 0.32, 0.9);
  const endA = mid.clone().addScaledVector(dir, (-L / 2) * MM).setY(h);
  const endB = mid.clone().addScaledVector(dir, (L / 2) * MM).setY(h);
  const below = surface - 3 * MM;
  for (const [hole, end] of [
    [a, endA],
    [b, endB],
  ] as const) {
    const path = roundedPath([hole.clone().setY(below), hole.clone().setY(h), end], 0.9 * MM);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(path, 24, (dims.lead / 2) * MM, 8), leadMat);
    group.add(tube);
  }
  // zona de selección más gruesa e invisible
  const top = surface + 1 * MM;
  const hitPath = roundedPath([a.clone().setY(top), a.clone().setY(h), b.clone().setY(h), b.clone().setY(top)], 0.5 * MM);
  const hit = new THREE.Mesh(new THREE.TubeGeometry(hitPath, 24, (r + 1.2) * MM, 8), new THREE.MeshBasicMaterial({ visible: false }));
  group.add(hit);
  shadows(group, true, false);
}

/** Resistor con sus bandas de colores entre las bocas `a` y `b`. */
export function buildResistor(group: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, spec: ResistorSpec, burned = false): void {
  buildAxial(group, a, b, resistorDims(spec), resistorBodyGeometry, () => new THREE.MeshStandardMaterial({ map: bandTexture(spec, burned), roughness: 0.55 }));
}

/** 1N4007 (DO-41: 5,2 × 2,7 mm, patas de 0,8 mm), con la banda del lado del cátodo `k`. */
export function buildDo41(group: THREE.Group, a: THREE.Vector3, k: THREE.Vector3, burned = false): void {
  buildAxial(group, a, k, DO41, diodeBodyGeometry, (len) => new THREE.MeshStandardMaterial({ map: diodeBodyTexture(burned, len, DO41.dia / 2), roughness: 0.5 }));
}

/** Zener de vidrio (DO-35: 3,8 × 1,9 mm, patas de 0,5 mm), con la banda negra del lado del cátodo `k` y la tensión impresa. */
export function buildDo35(group: THREE.Group, a: THREE.Vector3, k: THREE.Vector3, vz: number, burned = false, hidden = false): void {
  const mark = `C${String(vz).replace(".", "V")}`;
  buildAxial(group, a, k, DO35, diodeBodyGeometry, () => new THREE.MeshStandardMaterial({ map: zenerBodyTexture(burned, mark, hidden), transparent: true, roughness: 0.12, metalness: 0.05 }));
}

/**
 * Puente entre las bocas `a` y `b` (en m): el aislante sube, cruza a `arcMM` sobre la superficie y baja, y las
 * puntas peladas entran en los agujeros. Devuelve también el aislante y su recorrido.
 */
export function buildJumperWire(
  a: THREE.Vector3,
  b: THREE.Vector3,
  color: string,
  arcMM: number,
): { wire: THREE.Group; ins: THREE.Mesh; path: THREE.CurvePath<THREE.Vector3> } {
  const surface = a.y;
  const arc = arcMM * MM;
  const below = surface - 3 * MM;
  const lift = 1.5 * MM;
  const pts = [a.clone().setY(below), a.clone().setY(surface + lift + arc), b.clone().setY(surface + lift + arc), b.clone().setY(below)];
  const path = roundedPath(pts, 1.6 * MM + arc * 0.4);
  const wire = new THREE.Group();
  const ins = new THREE.Mesh(new THREE.TubeGeometry(path, 64, 0.6 * MM, 10), std(color, 0.45));
  wire.add(ins);
  // puntas peladas
  const tinMat = std("#cfd2d6", 0.3, 0.9);
  for (const h of [a, b]) {
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.33 * MM, 0.33 * MM, 5.5 * MM, 8), tinMat);
    tip.position.copy(h).setY(surface - 0.5 * MM);
    wire.add(tip);
  }
  shadows(wire, true, false);
  return { wire, ins, path };
}

/** Color del fantasma: azul si se puede clavar, rojo si no (saturados: sobre la placa blanca, un celeste claro no se ve). */
const GHOST_OK = new THREE.Color("#0b8fd0");
const GHOST_BAD = new THREE.Color("#e0261c");
/**
 * Fantasmas cuya forma no depende de la distancia entre los agujeros: el LED dibuja sus patas siempre a 2,54 mm, y el
 * TO-92 y el potenciómetro van en tres columnas seguidas. Los demás (axiales, cerámico y puente) estiran las patas o
 * el cable hasta los agujeros, así que su malla depende del largo.
 */
const GHOST_FIXED: ReadonlySet<TrayBin> = new Set<TrayBin>(["led", "bjt", "pot"]);

/** ¿Las dos listas tienen los mismos agujeros, en el mismo orden? (sin alocar: se llama al mover el puntero) */
function sameHoles(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export interface PickHole {
  hole: string;
  world: THREE.Vector3;
}

/** Piezas vivas del banco (las muestras con su estado), una por cada pieza del circuito. */
export interface LiveParts {
  parts: Map<string, ResistorPart>;
  diodes: Map<string, DiodePart>;
  caps: Map<string, CapacitorPart>;
  bjts: Map<string, BjtPart>;
  pots: Map<string, PotPart>;
}

export class Breadboard3D {
  readonly group = new THREE.Group();
  readonly board: THREE.Mesh;
  private readonly parts = new THREE.Group();
  private readonly resistorObjs = new Map<string, { group: THREE.Group; key: string; def: ResistorDef }>();
  private readonly diodeObjs = new Map<string, { group: THREE.Group; key: string; def: DiodeDef; holes: [string, string]; led: Led3D | null }>();
  private readonly capObjs = new Map<string, { group: THREE.Group; key: string; def: CapacitorDef; holes: [string, string] }>();
  private readonly bjtObjs = new Map<string, { group: THREE.Group; key: string; def: BjtDef; part: BjtPart }>();
  private readonly potObjs = new Map<string, { group: THREE.Group; nominal: number; hidden: boolean; def: PotDef; knob: THREE.Group }>();
  /** Modo ejercicio: valores tapados (resistores con cinta, capacitores sin su código). */
  private hidden = false;
  /**
   * Luz de los LED: siempre en la escena (agregarla o sacarla obligaría a recompilar todos los shaders).
   * three.js satura la caída 1/d² por debajo de 10 cm, así que a esta escala el alcance lo da la
   * distancia de corte: ~3 cm alrededor del LED.
   */
  readonly ledLight = new THREE.PointLight("#ff3020", 0, 0.035, 2);
  readonly jumperObjs = new Map<string, { wire: THREE.Group; ghost: THREE.Mesh; hit: THREE.Mesh; def: JumperDef }>();
  readonly marker: THREE.Mesh;
  private smoke: THREE.Points;
  private smokeData: { pos: THREE.Vector3; vel: THREE.Vector3; life: number }[] = [];
  private smokeSources: THREE.Vector3[] = [];
  /** Pieza fantasma al colocar (ver `showGhost`): una malla por compartimento, que se reubica al cambiar de agujero. */
  private readonly ghost = new THREE.Group();
  /** La malla del fantasma de cada compartimento, armada en su marco (patas sobre el eje X) para el largo `span` (mm). */
  private readonly ghostShapes = new Map<TrayBin, { obj: THREE.Group; span: number }>();
  private readonly ghostMat = new THREE.MeshStandardMaterial({
    color: GHOST_OK,
    emissive: GHOST_OK,
    emissiveIntensity: 0.3,
    roughness: 0.45,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  private ghostBin: TrayBin | null = null;
  private ghostHoles: string[] = [];
  private ghostOk = true;

  constructor() {
    const top = this.makeTopTexture();
    const side = std("#efece3", 0.75);
    const topMat = new THREE.MeshStandardMaterial({ map: top, roughness: 0.7 });
    this.board = new THREE.Mesh(new THREE.BoxGeometry(BB_W * MM, BB_H * MM, BB_D * MM), [side, side, topMat, side, side, side]);
    this.board.position.y = (BB_H / 2) * MM;
    tag(this.board, "breadboard");
    this.group.add(this.board);
    shadows(this.board, true, true);
    this.group.add(this.parts);

    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(1.0 * MM, 1.6 * MM, 24),
      new THREE.MeshBasicMaterial({ color: "#2ef2ff", transparent: true, opacity: 0.95, depthTest: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.group.add(this.marker);

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(300 * 3), 3));
    const puff = canvasTexture(64, 64);
    const grd = puff.ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,0.9)");
    grd.addColorStop(0.5, "rgba(255,255,255,0.35)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    puff.ctx.fillStyle = grd;
    puff.ctx.fillRect(0, 0, 64, 64);
    this.smoke = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color: "#d9d9d9", map: puff.tex, size: 13 * MM, transparent: true, opacity: 0.6, depthWrite: false }),
    );
    this.smoke.frustumCulled = false;
    this.group.add(this.smoke);
    this.group.add(this.ledLight);
    // el material del fantasma queda entre una pieza fantasma y la siguiente
    this.ghostMat.userData.shared = true;
    this.ghost.visible = false;
    this.group.add(this.ghost);
  }

  private makeTopTexture(): THREE.CanvasTexture {
    const pxmm = 24;
    const { canvas, ctx, tex } = canvasTexture(Math.round(BB_W * pxmm), Math.round(BB_D * pxmm));
    const X = (mm: number) => (mm + BB_W / 2) * pxmm;
    const Z = (mm: number) => (mm + BB_D / 2) * pxmm;
    ctx.fillStyle = "#f4f2ea";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // canal central
    ctx.fillStyle = "#d9d5c9";
    ctx.fillRect(0, Z(-1.3), canvas.width, 2.6 * pxmm);
    ctx.fillStyle = "#c8c3b5";
    ctx.fillRect(0, Z(-0.5), canvas.width, 1.0 * pxmm);
    // líneas de rieles
    const line = (z: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(X(colX(1) - 2), Z(z) - 0.25 * pxmm, (colX(BB_COLS) - colX(1) + 4) * pxmm, 0.5 * pxmm);
    };
    line(-25.0, "#2b5fc9");
    line(-18.2, "#d23b2b");
    line(18.2, "#2b5fc9");
    line(25.0, "#d23b2b");
    text(ctx, "−", X(-BB_W / 2 + 2), Z(-22.86), 3 * pxmm, "#2b5fc9");
    text(ctx, "+", X(-BB_W / 2 + 2), Z(-20.32), 3 * pxmm, "#d23b2b");
    text(ctx, "−", X(-BB_W / 2 + 2), Z(20.32), 3 * pxmm, "#2b5fc9");
    text(ctx, "+", X(-BB_W / 2 + 2), Z(22.86), 3 * pxmm, "#d23b2b");
    // agujeros
    const hole = (x: number, z: number) => {
      const s = 1.05 * pxmm;
      ctx.fillStyle = "#3b3a36";
      ctx.fillRect(X(x) - s / 2, Z(z) - s / 2, s, s);
      ctx.fillStyle = "#8f8a7d";
      ctx.fillRect(X(x) - s / 2, Z(z) - s / 2, s, s * 0.22);
    };
    for (let c = 1; c <= BB_COLS; c++) {
      for (const r of [...TOP_ROWS, ...BOTTOM_ROWS]) hole(colX(c), ROW_Z[r]);
      if (railHasCol(c)) for (const rail of RAILS) hole(colX(c), RAIL_Z[rail]);
      if (c === 1 || c % 5 === 0) {
        text(ctx, String(c), X(colX(c)), Z(-16.4), 1.6 * pxmm, "#5c5a52", "center", 500);
        text(ctx, String(c), X(colX(c)), Z(16.4), 1.6 * pxmm, "#5c5a52", "center", 500);
      }
    }
    for (const r of [...TOP_ROWS, ...BOTTOM_ROWS]) {
      text(ctx, r, X(colX(1) - 2.6), Z(ROW_Z[r]), 1.5 * pxmm, "#5c5a52", "center", 500);
      text(ctx, r, X(colX(BB_COLS) + 2.6), Z(ROW_Z[r]), 1.5 * pxmm, "#5c5a52", "center", 500);
    }
    tex.anisotropy = 16;
    return tex;
  }

  /** Posición local (m) de la boca del agujero. */
  holeLocal(hole: string, depthMM = 0): THREE.Vector3 {
    const h = holeMM(hole);
    return new THREE.Vector3(h.x * MM, (BB_H - depthMM) * MM, h.z * MM);
  }
  holeWorld(hole: string, depthMM = 0): THREE.Vector3 {
    return this.group.localToWorld(this.holeLocal(hole, depthMM));
  }

  /** Agujero más cercano a un punto del mundo (o null si está lejos). */
  nearestHole(world: THREE.Vector3, maxMM = 1.8): string | null {
    const p = this.group.worldToLocal(world.clone());
    let best: string | null = null;
    let bd = maxMM;
    for (const h of allHoles()) {
      const m = holeMM(h);
      const d = Math.hypot(m.x - p.x / MM, m.z - p.z / MM);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  showMarker(hole: string | null): void {
    if (!hole) {
      this.marker.visible = false;
      return;
    }
    this.marker.visible = true;
    this.marker.position.copy(this.holeLocal(hole)).add(new THREE.Vector3(0, 0.05 * MM, 0));
  }

  /**
   * Pieza translúcida sobre los agujeros donde se va a clavar, roja si `!ok`. En las piezas de dos patas y los puentes,
   * `holes` es [primera pata, agujero bajo el cursor]; en el TO-92 y el potenciómetro, sus tres patas de izquierda a
   * derecha (con solo la primera, las otras van en las dos columnas siguientes, aunque caigan fuera del protoboard).
   * Se llama al mover el puntero: con los mismos argumentos no aloca nada. Cada compartimento tiene su malla, armada una
   * vez: al cambiar de agujero solo se mueve y se gira; las de dos patas y los puentes se rearman si cambia el largo (y
   * liberan la anterior). `ok` cambia solo el color del material.
   */
  showGhost(g: { bin: TrayBin; holes: string[]; ok: boolean } | null): void {
    if (!g) {
      this.ghost.visible = false;
      return;
    }
    if (g.bin !== this.ghostBin || !sameHoles(g.holes, this.ghostHoles)) this.placeGhost(g.bin, g.holes);
    if (g.ok !== this.ghostOk) {
      this.ghostOk = g.ok;
      const c = g.ok ? GHOST_OK : GHOST_BAD;
      this.ghostMat.color.copy(c);
      this.ghostMat.emissive.copy(c);
    }
    this.ghost.visible = true;
  }

  /** Muestra la malla del compartimento sobre esos agujeros (la arma si falta o si cambió el largo) y oculta las otras. */
  private placeGhost(bin: TrayBin, holes: string[]): void {
    this.ghostBin = bin;
    this.ghostHoles = holes.slice();
    for (const c of this.ghost.children) c.visible = false;
    const three = bin === "bjt" || bin === "pot";
    // las de dos patas y los puentes con las dos en el mismo agujero no tienen forma: alcanza con el marcador
    if (holes.length === 0 || (!three && (holes.length < 2 || holes[0] === holes[1]))) return;
    // primera y última pata, en mm (con una sola, el TO-92 sigue en las dos columnas siguientes y el pote en la n+2 y la n+4)
    const first = holeMM(holes[0]);
    const last = three ? (holes.length >= 3 ? holeMM(holes[2]) : { x: first.x + (bin === "pot" ? 4 : 2) * P, z: first.z }) : holeMM(holes[1]);
    const dx = last.x - first.x;
    const dz = last.z - first.z;
    const span = GHOST_FIXED.has(bin) ? 0 : Math.hypot(dx, dz);
    let shape = this.ghostShapes.get(bin);
    if (!shape || Math.abs(shape.span - span) > 1e-6) {
      if (shape) {
        disposeTree(shape.obj);
        shape.obj.removeFromParent();
      }
      shape = { obj: this.buildGhost(bin, span, bin === "jumper" ? jumperArc(holes[0], holes[1]) : 0), span };
      this.ghostShapes.set(bin, shape);
      this.ghost.add(shape.obj);
    }
    // del marco de la malla (de la primera pata a la última sobre +X) al de los agujeros: girar alrededor de Y y mover
    shape.obj.position.set(((first.x + last.x) / 2) * MM, 0, ((first.z + last.z) / 2) * MM);
    shape.obj.rotation.set(0, Math.atan2(-dz, dx), 0);
    shape.obj.visible = true;
  }

  /**
   * La malla del fantasma de un compartimento, con los valores con que sale la pieza (`binPart`), en su marco: centrada
   * en el origen y con las patas sobre el eje X, de la primera (−X) a la última (+X), a `span` mm una de otra (las de
   * forma fija, a su paso). `arc` es la altura del arco del puente (mm).
   */
  private buildGhost(bin: TrayBin, span: number, arc: number): THREE.Group {
    const three = bin === "bjt" || bin === "pot";
    const half = ((bin === "pot" ? 4 * P : three ? 2 * P : GHOST_FIXED.has(bin) ? P : span) / 2) * MM;
    const y = BB_H * MM;
    const a = new THREE.Vector3(-half, y, 0);
    const b = new THREE.Vector3(half, y, 0);
    const mid = new THREE.Vector3(0, y, 0);
    const g = new THREE.Group();
    const mat = () => this.ghostMat;
    switch (bin) {
      case "resistor":
        buildAxial(g, a, b, resistorDims(binPart("resistor").spec), resistorBodyGeometry, mat);
        break;
      case "diode":
        buildAxial(g, a, b, DO41, diodeBodyGeometry, mat);
        break;
      case "led":
        g.add(buildLed(DIODE_MODELS[binPart("led").type], a, b, false).group);
        break;
      case "capacitor":
        g.add(buildCeramic(capModel(binPart("capacitor").nominal), a, b, true).group);
        break;
      case "bjt": {
        const m = BJT_MODELS[binPart("bjt").type];
        const at = [a, mid, b];
        const pins = {} as Record<BjtPin, THREE.Vector3>;
        m.pinout.forEach((pin, i) => (pins[pin] = at[i]));
        g.add(buildTo92(m, pins, false).group);
        break;
      }
      case "pot":
        g.add(buildPot(binPart("pot").nominal, a, mid, b, true).group);
        break;
      case "jumper":
        g.add(buildJumperWire(a, b, "#ffffff", arc).wire);
        break;
    }
    ghostify(g, this.ghostMat);
    return g;
  }

  build(circuit: CircuitDef, live: LiveParts, hidden = false): void {
    this.hidden = hidden;
    // se reconstruye en cada edición del armado libre: lo de antes se libera, si no la memoria de la GPU se acumula
    disposeTree(this.parts);
    this.parts.clear();
    this.resistorObjs.clear();
    this.diodeObjs.clear();
    this.capObjs.clear();
    this.bjtObjs.clear();
    this.potObjs.clear();
    this.jumperObjs.clear();
    for (const p of circuit.parts) {
      if (p.kind === "resistor") this.addResistor(p, live.parts.get(p.id)!);
      else if (p.kind === "diode") this.addDiode(p, live.diodes.get(p.id)!);
      else if (p.kind === "capacitor") this.addCap(p, live.caps.get(p.id)!);
      else if (p.kind === "bjt") this.addBjt(p, live.bjts.get(p.id)!);
      else this.addPot(p, live.pots.get(p.id)!);
    }
    for (const j of circuit.jumpers) this.addJumper(j);
    this.ledLight.intensity = 0;
  }

  private addResistor(def: ResistorDef, part: ResistorPart): void {
    const group = new THREE.Group();
    this.makeResistorMeshes(group, def, part.spec, part.state === "quemado");
    tag(group, `resistor:${def.id}`);
    this.parts.add(group);
    this.resistorObjs.set(def.id, { group, key: this.keyOf(part), def });
  }

  private keyOf(part: ResistorPart): string {
    return `${part.spec.nominal}|${part.spec.tolerance}|${part.spec.power}|${part.state === "quemado"}|${this.hidden}`;
  }

  private makeResistorMeshes(group: THREE.Group, def: ResistorDef, spec: ResistorSpec, burned: boolean): void {
    const a = this.holeLocal(def.legs.a);
    const b = this.holeLocal(def.legs.b);
    if (!this.hidden || burned) {
      buildResistor(group, a, b, spec, burned);
      return;
    }
    const dims = resistorDims(spec);
    const labels = tapeLabels(b.clone().sub(a).normalize());
    buildAxial(group, a, b, dims, resistorBodyGeometry, (len) => new THREE.MeshStandardMaterial({ map: tapeTexture(spec, def.id, len, dims.dia / 2, labels), roughness: 0.8 }));
  }

  private addDiode(def: DiodeDef, part: DiodePart): void {
    const group = new THREE.Group();
    const o = { group, key: "", def, holes: [def.legs.a, def.legs.k] as [string, string], led: null as Led3D | null };
    this.diodeObjs.set(def.id, o);
    this.makeDiodeMeshes(o, part);
    this.parts.add(group);
  }

  private diodeKey(part: DiodePart): string {
    return `${part.type}|${part.reversed}|${part.state === "quemado"}|${this.hidden}`;
  }

  private makeDiodeMeshes(o: { group: THREE.Group; key: string; def: DiodeDef; holes: [string, string]; led: Led3D | null }, part: DiodePart): void {
    disposeTree(o.group);
    o.group.clear();
    const burned = part.state === "quemado";
    const [ha, hk] = part.reversed ? [o.def.legs.k, o.def.legs.a] : [o.def.legs.a, o.def.legs.k];
    o.holes = [ha, hk];
    if (part.model.led) {
      o.led = buildLed(part.model, this.holeLocal(ha), this.holeLocal(hk), burned);
      o.group.add(o.led.group);
    } else if (part.model.zener) {
      o.led = null;
      buildDo35(o.group, this.holeLocal(ha), this.holeLocal(hk), part.model.zener.vz, burned, this.hidden);
    } else {
      o.led = null;
      buildDo41(o.group, this.holeLocal(ha), this.holeLocal(hk), burned);
    }
    shadows(o.group, true, false);
    o.group.traverse((m) => {
      if ((m as THREE.Sprite).isSprite) m.castShadow = false;
    });
    tag(o.group, `diode:${part.id}`);
    o.key = this.diodeKey(part);
  }

  /** Reconstruye un diodo si cambió de tipo, de orientación o se quemó. */
  syncDiode(part: DiodePart): void {
    const o = this.diodeObjs.get(part.id);
    if (o && o.key !== this.diodeKey(part)) this.makeDiodeMeshes(o, part);
  }

  /** Brillo de los LED y la luz que proyectan sobre la placa (la del más brillante). */
  updateLeds(diodes: Map<string, DiodePart>): void {
    let best: { glow: number; led: Led3D } | null = null;
    for (const [id, o] of this.diodeObjs) {
      if (!o.led) continue;
      const glow = glowOf(diodes.get(id)?.brightness ?? 0);
      o.led.setGlow(glow);
      if (glow > 0 && (!best || glow > best.glow)) best = { glow, led: o.led };
    }
    if (best) {
      this.ledLight.color.copy(best.led.light);
      this.ledLight.position.copy(best.led.glowPoint);
      this.ledLight.intensity = 0.022 * best.glow;
    } else this.ledLight.intensity = 0;
  }

  diodeCenterWorld(id: string): THREE.Vector3 | null {
    const o = this.diodeObjs.get(id);
    if (!o) return null;
    const a = this.holeLocal(o.def.legs.a);
    const b = this.holeLocal(o.def.legs.k);
    return this.group.localToWorld(a.add(b).multiplyScalar(0.5).setY((BB_H + (o.led ? 9 : 2.5)) * MM));
  }
  /** Agujeros [ánodo, cátodo] según la orientación actual. */
  diodeHoles(id: string): [string, string] | null {
    return this.diodeObjs.get(id)?.holes ?? null;
  }

  private addCap(def: CapacitorDef, part: CapacitorPart): void {
    const o = { group: new THREE.Group(), key: "", def, holes: [def.legs.a, def.legs.b] as [string, string] };
    this.capObjs.set(def.id, o);
    this.makeCapMeshes(o, part);
    this.parts.add(o.group);
  }

  private capKey(part: CapacitorPart): string {
    return `${part.nominal}|${part.reversed}|${part.state}|${this.hidden}`;
  }

  private makeCapMeshes(o: { group: THREE.Group; key: string; def: CapacitorDef; holes: [string, string] }, part: CapacitorPart): void {
    disposeTree(o.group);
    o.group.clear();
    const [hp, hn] = part.reversed ? [o.def.legs.b, o.def.legs.a] : [o.def.legs.a, o.def.legs.b];
    o.holes = [hp, hn];
    const c = part.polarized
      ? buildElectrolytic(part.model, this.holeLocal(hp), this.holeLocal(hn), part.state === "inflado", this.hidden)
      : buildCeramic(part.model, this.holeLocal(hp), this.holeLocal(hn), this.hidden);
    o.group.add(c.group);
    shadows(o.group, true, false);
    tag(o.group, `cap:${part.id}`);
    o.key = this.capKey(part);
  }

  /** Reconstruye un capacitor si cambió de valor, de orientación o se infló. */
  syncCap(part: CapacitorPart): void {
    const o = this.capObjs.get(part.id);
    if (o && o.key !== this.capKey(part)) this.makeCapMeshes(o, part);
  }
  /** Agujeros [pata +, pata −] según la orientación actual. */
  capHoles(id: string): [string, string] | null {
    return this.capObjs.get(id)?.holes ?? null;
  }
  capCenterWorld(id: string): THREE.Vector3 | null {
    const o = this.capObjs.get(id);
    if (!o) return null;
    const a = this.holeLocal(o.def.legs.a);
    const b = this.holeLocal(o.def.legs.b);
    return this.group.localToWorld(a.add(b).multiplyScalar(0.5).setY((BB_H + 8) * MM));
  }

  private addBjt(def: BjtDef, part: BjtPart): void {
    const o = { group: new THREE.Group(), key: "", def, part };
    this.bjtObjs.set(def.id, o);
    this.makeBjtMeshes(o, part);
    this.parts.add(o.group);
  }
  private bjtKey(part: BjtPart): string {
    return `${part.type}|${part.reversed}|${part.state}`;
  }
  /** Agujeros efectivos: con la pieza dada vuelta, el colector y el emisor se cambian. */
  private bjtLegs(o: { def: BjtDef; part: BjtPart }): { c: string; b: string; e: string } {
    const { c, b, e } = o.def.legs;
    return o.part.reversed ? { c: e, b, e: c } : { c, b, e };
  }
  private makeBjtMeshes(o: { group: THREE.Group; key: string; def: BjtDef; part: BjtPart }, part: BjtPart): void {
    disposeTree(o.group);
    o.group.clear();
    const { c, b, e } = this.bjtLegs(o);
    const t = buildTo92(part.model, { c: this.holeLocal(c), b: this.holeLocal(b), e: this.holeLocal(e) }, part.state === "quemado");
    o.group.add(t.group);
    shadows(o.group, true, false);
    tag(o.group, `bjt:${part.id}`);
    o.key = this.bjtKey(part);
  }
  /** Reconstruye un transistor si cambió de tipo, de orientación o se quemó. */
  syncBjt(part: BjtPart): void {
    const o = this.bjtObjs.get(part.id);
    if (o && o.key !== this.bjtKey(part)) this.makeBjtMeshes(o, part);
  }
  /** Agujeros [colector, base, emisor] según la orientación actual. */
  bjtHoles(id: string): [string, string, string] | null {
    const o = this.bjtObjs.get(id);
    if (!o) return null;
    const { c, b, e } = this.bjtLegs(o);
    return [c, b, e];
  }
  bjtCenterWorld(id: string): THREE.Vector3 | null {
    const o = this.bjtObjs.get(id);
    if (!o) return null;
    return this.group.localToWorld(this.holeLocal(o.def.legs.b).setY((BB_H + 6) * MM));
  }

  private addPot(def: PotDef, part: PotPart): void {
    const o = { group: new THREE.Group(), nominal: part.nominal, hidden: this.hidden, def, knob: new THREE.Group() };
    this.potObjs.set(def.id, o);
    this.makePotMeshes(o, part);
    this.parts.add(o.group);
  }
  private makePotMeshes(o: { group: THREE.Group; nominal: number; hidden: boolean; def: PotDef; knob: THREE.Group }, part: PotPart): void {
    disposeTree(o.group);
    o.group.clear();
    const { a, w, b } = o.def.legs;
    const p = buildPot(part.nominal, this.holeLocal(a), this.holeLocal(w), this.holeLocal(b), this.hidden);
    o.group.add(p.group);
    o.knob = p.knob;
    shadows(o.group, true, false);
    tag(o.group, `pot:${part.id}`);
    o.nominal = part.nominal;
    o.hidden = this.hidden;
    o.knob.rotation.z = potKnobAngle(part.pos);
  }
  /** Gira el eje a la posición del cursor (y reconstruye si cambió el valor). */
  syncPot(part: PotPart): void {
    const o = this.potObjs.get(part.id);
    if (!o) return;
    if (o.nominal !== part.nominal || o.hidden !== this.hidden) this.makePotMeshes(o, part);
    o.knob.rotation.z = potKnobAngle(part.pos);
  }
  /** Agujeros [a, cursor, b]. */
  potHoles(id: string): [string, string, string] | null {
    const o = this.potObjs.get(id);
    return o ? [o.def.legs.a, o.def.legs.w, o.def.legs.b] : null;
  }

  /** Reconstruye un resistor si cambió su valor, potencia o estado. */
  syncResistor(part: ResistorPart): void {
    const o = this.resistorObjs.get(part.id);
    if (!o) return;
    const key = this.keyOf(part);
    if (key === o.key) return;
    disposeTree(o.group);
    o.group.clear();
    this.makeResistorMeshes(o.group, o.def, part.spec, part.state === "quemado");
    tag(o.group, `resistor:${part.id}`);
    o.key = key;
  }

  resistorCenterWorld(id: string): THREE.Vector3 | null {
    const o = this.resistorObjs.get(id);
    if (!o) return null;
    const a = this.holeLocal(o.def.legs.a);
    const b = this.holeLocal(o.def.legs.b);
    return this.group.localToWorld(a.add(b).multiplyScalar(0.5).setY((BB_H + 4) * MM));
  }
  resistorHoles(id: string): [string, string] | null {
    const o = this.resistorObjs.get(id);
    return o ? [o.def.legs.a, o.def.legs.b] : null;
  }

  private addJumper(def: JumperDef): void {
    const { wire, ins, path } = buildJumperWire(this.holeLocal(def.a), this.holeLocal(def.b), def.color, def.arc ?? 1.6);
    const ghost = new THREE.Mesh(
      ins.geometry,
      new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    ghost.visible = false;
    const hit = new THREE.Mesh(new THREE.TubeGeometry(path, 32, 1.8 * MM, 6), new THREE.MeshBasicMaterial({ visible: false }));
    const g = new THREE.Group();
    g.add(wire, ghost, hit);
    tag(g, `jumper:${def.id}`);
    this.parts.add(g);
    this.jumperObjs.set(def.id, { wire, ghost, hit, def });
  }

  setJumper(id: string, present: boolean): void {
    const o = this.jumperObjs.get(id);
    if (!o) return;
    o.wire.visible = present;
    o.ghost.visible = !present;
  }

  jumperMidWorld(id: string): THREE.Vector3 | null {
    const o = this.jumperObjs.get(id);
    if (!o) return null;
    const a = this.holeLocal(o.def.a);
    const b = this.holeLocal(o.def.b);
    // punto más alto del arco del cable (donde conviene hacer clic)
    return this.group.localToWorld(a.add(b).multiplyScalar(0.5).setY((BB_H + 1.5 + (o.def.arc ?? 1.6)) * MM));
  }

  /** Humo para resistores sobrecalentados. */
  setSmoke(sources: THREE.Vector3[]): void {
    this.smokeSources = sources.map((s) => this.group.worldToLocal(s.clone()));
  }

  tick(dt: number): void {
    for (const s of this.smokeSources) {
      if (this.smokeData.length < 300 && Math.random() < dt * 70) {
        this.smokeData.push({
          pos: s.clone(),
          vel: new THREE.Vector3((Math.random() - 0.5) * 0.006, 0.018 + Math.random() * 0.012, (Math.random() - 0.5) * 0.006),
          life: 1.6 + Math.random(),
        });
      }
    }
    this.smokeData = this.smokeData.filter((p) => (p.life -= dt) > 0);
    const arr = this.smoke.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < 300; i++) {
      const p = this.smokeData[i];
      if (p) {
        p.pos.addScaledVector(p.vel, dt);
        p.vel.x += (Math.random() - 0.5) * 0.004 * dt;
        arr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
      } else arr.setXYZ(i, 0, -10, 0);
    }
    arr.needsUpdate = true;
  }
}
