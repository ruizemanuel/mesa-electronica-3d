import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BJT_MODELS, type BjtPin, type BjtType } from "../sim/bjt";
import { capModel } from "../sim/capacitor";
import { WIRE } from "../sim/circuits";
import { DIODE_MODELS } from "../sim/diode";
import { binPart, type TrayBin } from "../sim/freebuild";
import { buildDo35, buildDo41, buildJumperWire, buildResistor } from "./breadboard3d";
import { buildCeramic, buildElectrolytic } from "./cap3d";
import { buildLed } from "./diode3d";
import { buildPot, buildTo92 } from "./semis3d";
import { MM, canvasTexture, roundRect, shadows, std, tag, text } from "./util";

/** Compartimentos de la bandeja: la fila de atrás de izquierda a derecha y después la de adelante. */
export const TRAY_BINS: TrayBin[] = ["resistor", "led", "diode", "capacitor", "bjt", "pot", "jumper"];
export const TRAY_LABEL: Record<TrayBin, string> = {
  resistor: "Resistores",
  led: "LED",
  diode: "Diodos",
  capacitor: "Capacitores",
  bjt: "Transistores",
  pot: "Potenciómetros",
  jumper: "Cables",
};

/**
 * Organizador de piezas a escala real (mm): caja de polipropileno de 100 × 70 mm con paredes bajas, para que se vea
 * adentro desde la vista de armado, y goma antiestática gris en el fondo, donde las muestras quedan clavadas.
 */
const T = { w: 100, d: 70, h: 8.5, wall: 1.6, floor: 1.5, foam: 4.5, div: 1.2 };
/** Las dos filas, con el ancho relativo de cada compartimento (las etiquetas largas, en los anchos). */
const ROWS: { bins: TrayBin[]; widths: number[] }[] = [
  { bins: ["resistor", "led", "diode", "capacitor"], widths: [25, 19, 22, 30] },
  { bins: ["bjt", "pot", "jumper"], widths: [30, 36, 30] },
];
/** Franja de la etiqueta, contra el frente de cada compartimento (lo que tapa la pared de adelante queda libre). */
const LABEL = { gap: 2.4, depth: 5.6 };
/** Alto de la zona de selección de cada compartimento (por encima de la pieza más alta, el pote parado: 21 mm). */
const HIT_H = 23;

interface Cell {
  bin: TrayBin;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const cx = (c: Cell) => (c.x0 + c.x1) / 2;

function layout(): Cell[] {
  const x0 = -T.w / 2 + T.wall;
  const x1 = T.w / 2 - T.wall;
  const zRows: [number, number][] = [
    [-T.d / 2 + T.wall, -T.div / 2],
    [T.div / 2, T.d / 2 - T.wall],
  ];
  const cells: Cell[] = [];
  ROWS.forEach((row, r) => {
    const free = x1 - x0 - (row.bins.length - 1) * T.div;
    const sum = row.widths.reduce((s, w) => s + w, 0);
    let x = x0;
    row.bins.forEach((bin, i) => {
      const w = (row.widths[i] / sum) * free;
      cells.push({ bin, x0: x, x1: x + w, z0: zRows[r][0], z1: zRows[r][1] });
      x += w + T.div;
    });
  });
  return cells;
}

/** Punto de la goma (en m, en el marco de la bandeja) donde se clava una pata. */
const at = (x: number, z: number) => new THREE.Vector3(x * MM, T.foam * MM, z * MM);
const PITCH = 2.54;
/** Del pote de 16 mm (ver `buildPot`): cuánto llega el dorso detrás de las patas y la punta del eje delante (mm). */
const POT_BACK = 2.2;
const POT_SHAFT_TIP = 8.8 + 15;

/** Las piezas de muestra de un compartimento, clavadas en la goma con los mismos constructores del protoboard. */
function samples(c: Cell): THREE.Group {
  const g = new THREE.Group();
  const x = cx(c);
  // fondo del compartimento (lejos de la etiqueta)
  const zb = c.z0 + 9;
  switch (c.bin) {
    case "resistor":
      buildResistor(g, at(x - 2 * PITCH - 1, zb), at(x + 2 * PITCH - 1, zb), binPart("resistor").spec); // el que se toma
      buildResistor(g, at(x - 2 * PITCH + 1.5, zb + 8), at(x + 2 * PITCH + 1.5, zb + 8), { nominal: 330, tolerance: 0.05, power: 0.25 });
      break;
    case "led":
      g.add(buildLed(DIODE_MODELS["led-rojo"], at(x - 3.6 - PITCH / 2, zb + 1), at(x - 3.6 + PITCH / 2, zb + 1), false).group);
      g.add(buildLed(DIODE_MODELS["led-verde"], at(x + 3.6 - PITCH / 2, zb + 8), at(x + 3.6 + PITCH / 2, zb + 8), false).group);
      break;
    case "diode":
      buildDo41(g, at(x - 2 * PITCH, zb), at(x + 2 * PITCH, zb));
      buildDo35(g, at(x - 1.5 * PITCH + 1, zb + 8), at(x + 1.5 * PITCH + 1, zb + 8), DIODE_MODELS["BZX79-C5V1"].zener!.vz);
      break;
    case "capacitor":
      g.add(buildCeramic(capModel(100e-9), at(x - 7 - PITCH, zb + 4), at(x - 7 + PITCH, zb + 4)).group);
      g.add(buildElectrolytic(capModel(100e-6), at(x + 6 - PITCH / 2, zb + 3), at(x + 6 + PITCH / 2, zb + 3), false).group);
      break;
    case "bjt": {
      // la cara plana hacia el alumno: la primera pata del pinout a la izquierda
      const to92 = (type: BjtType, x0: number) => {
        const m = BJT_MODELS[type];
        const pins = {} as Record<BjtPin, THREE.Vector3>;
        m.pinout.forEach((pin, i) => (pins[pin] = at(x0 + (i - 1) * PITCH, zb + 4)));
        return buildTo92(m, pins, false).group;
      };
      g.add(to92("BC547B", x - 6.5), to92("2N2222A", x + 6.5));
      break;
    }
    case "pot": {
      // uno solo y de costado: del dorso a la punta del eje mide 26 mm, más que el fondo libre hasta la etiqueta.
      // Las patas van en fila hacia el fondo (a adelante) y el eje mira a la derecha, centrado en el compartimento.
      const xp = x - (POT_SHAFT_TIP - POT_BACK) / 2;
      const zc = (c.z0 + c.z1 - LABEL.gap - LABEL.depth) / 2;
      g.add(buildPot(10e3, at(xp, zc + 2 * PITCH), at(xp, zc), at(xp, zc - 2 * PITCH)).group);
      break;
    }
    case "jumper":
      for (const [span, z, color] of [
        [3, zb - 1, WIRE.red],
        [5, zb + 4, WIRE.yellow],
        [7, zb + 9, WIRE.black],
      ] as const) {
        const half = (span * PITCH) / 2;
        g.add(buildJumperWire(at(x - half, z), at(x + half, z), color, 1.5 + 0.5 * span).wire);
      }
      break;
  }
  shadows(g, true, false);
  return g;
}

/** Goma gris con los poros y la etiqueta de cada compartimento (una sola textura para toda la bandeja). */
function foamTexture(cells: Cell[], wMM: number, dMM: number): THREE.CanvasTexture {
  const pxmm = 12;
  const { canvas, ctx, tex } = canvasTexture(Math.round(wMM * pxmm), Math.round(dMM * pxmm));
  const X = (mm: number) => (mm + wMM / 2) * pxmm;
  const Z = (mm: number) => (mm + dMM / 2) * pxmm;
  ctx.fillStyle = "#b9bdc2";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 14000; i++) {
    const g = 150 + Math.random() * 50;
    ctx.fillStyle = `rgba(${g},${g + 2},${g + 6},0.35)`;
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2 + Math.random() * 2, 2 + Math.random() * 2);
  }
  for (const c of cells) {
    const x0 = X(c.x0 + 1.2);
    const w = (c.x1 - c.x0 - 2.4) * pxmm;
    const y0 = Z(c.z1 - LABEL.gap - LABEL.depth);
    const h = LABEL.depth * pxmm;
    ctx.fillStyle = "#f7f6f1";
    roundRect(ctx, x0, y0, w, h, 0.8 * pxmm);
    ctx.fill();
    ctx.strokeStyle = "rgba(40,50,70,0.25)";
    ctx.lineWidth = 2;
    ctx.stroke();
    // letras de 3,6 mm, más chicas si no entran
    const label = TRAY_LABEL[c.bin];
    let size = 3.6 * pxmm;
    ctx.font = `700 ${size}px "Inter", "Segoe UI", Arial, sans-serif`;
    const fit = (w - 1.6 * pxmm) / ctx.measureText(label).width;
    if (fit < 1) size *= fit;
    text(ctx, label, x0 + w / 2, y0 + h / 2 + 0.15 * pxmm, size, "#1d2a4a", "center", 700);
  }
  return tex;
}

/**
 * Bandeja de piezas del armado libre, adelante a la derecha del protoboard. Cada compartimento tiene una zona de selección
 * invisible con el tag `tray:<bin>` (las muestras también lo llevan, pero no se seleccionan solas: la zona las cubre)
 * y la caja, `tray:body`. Arranca oculta: oculta no dibuja nada, pero el rayo de three.js igual la toca, así que
 * el que elige descarta los `tray:` mientras no se ve.
 */
export class Tray3D {
  readonly group = new THREE.Group();
  private readonly cells = new Map<TrayBin, Cell>();
  private readonly highlight: THREE.Mesh;

  constructor() {
    const cells = layout();
    for (const c of cells) this.cells.set(c.bin, c);
    const inW = T.w - 2 * T.wall;
    const inD = T.d - 2 * T.wall;

    // caja: piso, paredes y divisiones en una sola malla
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w * MM, h * MM, d * MM).translate(x * MM, y * MM, z * MM);
    const parts = [
      box(T.w, T.floor, T.d, 0, T.floor / 2, 0),
      box(T.w, T.h, T.wall, 0, T.h / 2, -T.d / 2 + T.wall / 2),
      box(T.w, T.h, T.wall, 0, T.h / 2, T.d / 2 - T.wall / 2),
      box(T.wall, T.h, inD, -T.w / 2 + T.wall / 2, T.h / 2, 0),
      box(T.wall, T.h, inD, T.w / 2 - T.wall / 2, T.h / 2, 0),
      box(inW, T.h - 0.6, T.div, 0, (T.h - 0.6) / 2, 0),
    ];
    for (const c of cells) {
      if (c.x1 < T.w / 2 - T.wall - 0.1) parts.push(box(T.div, T.h - 0.6, c.z1 - c.z0, c.x1 + T.div / 2, (T.h - 0.6) / 2, (c.z0 + c.z1) / 2));
    }
    const geo = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    const body = new THREE.Mesh(geo, std("#2d4f7c", 0.5));
    shadows(body, true, true);
    tag(body, "tray:body");
    this.group.add(body);

    const foam = new THREE.Mesh(new THREE.PlaneGeometry(inW * MM, inD * MM), new THREE.MeshStandardMaterial({ map: foamTexture(cells, inW, inD), roughness: 0.95 }));
    foam.rotation.x = -Math.PI / 2;
    foam.position.y = T.foam * MM;
    foam.receiveShadow = true;
    tag(foam, "tray:body");
    this.group.add(foam);

    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const noRaycast = (): void => {};
    for (const c of cells) {
      const hit = new THREE.Mesh(new THREE.BoxGeometry((c.x1 - c.x0) * MM, HIT_H * MM, (c.z1 - c.z0) * MM), hitMat);
      hit.position.set(cx(c) * MM, (T.foam + HIT_H / 2) * MM, ((c.z0 + c.z1) / 2) * MM);
      const s = samples(c);
      s.traverse((o) => (o.raycast = noRaycast));
      const bin = new THREE.Group();
      bin.add(hit, s);
      tag(bin, `tray:${c.bin}`);
      this.group.add(bin);
    }

    // resaltado del compartimento apuntado: un velo celeste sobre la goma (se mueve y se escala, no se rearma)
    this.highlight = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: "#2ef2ff", transparent: true, opacity: 0.32, depthWrite: false }),
    );
    this.highlight.rotation.x = -Math.PI / 2;
    this.highlight.renderOrder = 3;
    this.highlight.raycast = noRaycast;
    this.highlight.visible = false;
    this.group.add(this.highlight);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
    if (!v) this.setHighlight(null);
  }

  /** Resalta un compartimento (o ninguno). No aloca: se puede llamar al mover el puntero. */
  setHighlight(bin: TrayBin | null): void {
    const c = bin ? this.cells.get(bin) : undefined;
    if (!c) {
      this.highlight.visible = false;
      return;
    }
    this.highlight.position.set(cx(c) * MM, (T.foam + 0.3) * MM, ((c.z0 + c.z1) / 2) * MM);
    this.highlight.scale.set((c.x1 - c.x0) * MM, (c.z1 - c.z0) * MM, 1);
    this.highlight.visible = true;
  }
}
