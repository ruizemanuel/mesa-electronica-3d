import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Tray3D } from "./tray3d";
import { MM } from "./util";

/** Canvas de mentira para armar texturas sin DOM (como en breadboard3d.test.ts; `measureText(...).width` da un número). */
function stubCanvas(): void {
  const ctx: object = new Proxy(function () {}, { get: (_, k) => (k === "width" ? 10 : ctx), apply: () => ctx, set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) });
}

/** Caja exacta (por vértices) de unas mallas, en el marco de la bandeja. */
function boxOf(meshes: THREE.Mesh[]): THREE.Box3 {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const m of meshes) {
    const pos = m.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  }
  return box;
}

describe("Bandeja de piezas", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());

  it("cada muestra queda dentro de su compartimento, debajo de la zona de selección y sin tapar la etiqueta", () => {
    const tray = new Tray3D();
    tray.group.updateMatrixWorld(true);
    /** Franja de la etiqueta contra el frente del compartimento (`LABEL` de tray3d.ts: 2,4 + 5,6 mm). */
    const label = 8 * MM;
    const bins = tray.group.children.filter((o) => typeof o.userData.pick === "string" && o.userData.pick !== "tray:body" && o.children.length > 0);
    expect(bins.map((o) => o.userData.pick).sort()).toEqual(["tray:bjt", "tray:capacitor", "tray:diode", "tray:jumper", "tray:led", "tray:pot", "tray:resistor"]);
    for (const bin of bins) {
      const meshes: THREE.Mesh[] = [];
      bin.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
      });
      const hidden = (m: THREE.Mesh) => !(Array.isArray(m.material) ? m.material : [m.material]).some((x) => x.visible);
      const zone = bin.children.find((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh)!;
      const cell = boxOf([zone]);
      const parts = boxOf(meshes.filter((m) => !hidden(m)));
      const id = bin.userData.pick as string;
      expect(parts.isEmpty(), id).toBe(false);
      expect(parts.min.x, id).toBeGreaterThanOrEqual(cell.min.x);
      expect(parts.max.x, id).toBeLessThanOrEqual(cell.max.x);
      expect(parts.min.z, id).toBeGreaterThanOrEqual(cell.min.z);
      expect(parts.max.z, id).toBeLessThanOrEqual(cell.max.z - label);
      expect(parts.max.y, id).toBeLessThanOrEqual(cell.max.y);
    }
  });
});
