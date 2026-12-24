import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { clearOf, disposeTree, panView } from "./util";

function listen(out: string[], resources: Record<string, THREE.EventDispatcher<{ dispose: object }>>): void {
  for (const [name, r] of Object.entries(resources)) r.addEventListener("dispose", () => out.push(name));
}

describe("disposeTree", () => {
  it("disposeTree libera geometrías, materiales y texturas", () => {
    const geoA = new THREE.BoxGeometry(1, 1, 1);
    const geoB = new THREE.SphereGeometry(1);
    const tex = new THREE.Texture();
    const matA = new THREE.MeshStandardMaterial({ map: tex });
    const matB = new THREE.MeshBasicMaterial();
    const group = new THREE.Group();
    const inner = new THREE.Group();
    group.add(new THREE.Mesh(geoA, matA), inner);
    inner.add(new THREE.Mesh(geoB, matB));
    const disposed: string[] = [];
    listen(disposed, { geoA, geoB, tex, matA, matB });

    disposeTree(group);

    expect(disposed.sort()).toEqual(["geoA", "geoB", "matA", "matB", "tex"]);
  });

  it("libera una sola vez lo que comparten varias mallas, y también puntos, líneas y materiales múltiples", () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const side = new THREE.MeshStandardMaterial();
    const cap = new THREE.MeshStandardMaterial();
    const pts = new THREE.BufferGeometry();
    const ptsMat = new THREE.PointsMaterial({ map: new THREE.Texture() });
    const line = new THREE.BufferGeometry();
    const lineMat = new THREE.LineBasicMaterial();
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geo, [side, cap, cap]), new THREE.Mesh(geo, side), new THREE.Points(pts, ptsMat), new THREE.Line(line, lineMat));
    const disposed: string[] = [];
    listen(disposed, { geo, side, cap, pts, ptsMat, ptsMap: ptsMat.map!, line, lineMat });

    disposeTree(group);

    expect(disposed.sort()).toEqual(["cap", "geo", "line", "lineMat", "pts", "ptsMap", "ptsMat", "side"]);
  });

  it("deja los recursos compartidos entre piezas (userData.shared) y la geometría común de los sprites", () => {
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    sharedGeo.userData.shared = true;
    const sharedMat = new THREE.MeshStandardMaterial();
    sharedMat.userData.shared = true;
    const sharedTex = new THREE.Texture();
    sharedTex.userData.shared = true;
    const ownMat = new THREE.MeshStandardMaterial({ map: sharedTex });
    const ownGeo = new THREE.BoxGeometry(1, 1, 1);
    const spriteMat = new THREE.SpriteMaterial({ map: sharedTex });
    const sprite = new THREE.Sprite(spriteMat);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(sharedGeo, ownMat), new THREE.Mesh(ownGeo, sharedMat), sprite);
    const disposed: string[] = [];
    listen(disposed, { sharedGeo, sharedMat, sharedTex, ownMat, ownGeo, spriteMat, spriteGeo: sprite.geometry });

    disposeTree(group);

    expect(disposed.sort()).toEqual(["ownGeo", "ownMat", "spriteMat"]);
  });
});

describe("panView: correr el encuadre sin girar la cámara", () => {
  it.each([
    [0, 0.2],
    [0.15, 0],
    [-0.1, 0.05],
  ])("el centro del encuadre queda corrido (%f, %f) de la pantalla", (x, y) => {
    const cam = new THREE.PerspectiveCamera(38, 0.92, 0.01, 10);
    const pos = new THREE.Vector3(0.37, 0.88, 0.38);
    const target = new THREE.Vector3(0.255, 0.765, 0.04);
    const centro = target.clone();
    const dir = target.clone().sub(pos);
    panView(pos, target, cam, { x, y });
    expect(target.clone().sub(pos).distanceTo(dir)).toBeLessThan(1e-12);
    cam.position.copy(pos);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    const p = centro.project(cam);
    expect(p.x / 2).toBeCloseTo(x, 6);
    expect(p.y / 2).toBeCloseTo(y, 6);
  });
});

describe("clearOf: cuánto correr el encuadre para que un cartel no lo tape", () => {
  const vista = (width: number, height: number, left = 0) => ({ left, top: 0, right: left + width, bottom: height });

  it.each([
    ["teléfono en vertical", 412, 448, 380],
    ["escritorio", 1040, 810, 380],
    ["vista de 4720 px", 4720, 1440, 380],
  ])("con el cartel abajo al centro, sube la mitad de lo que ocupa (%s)", (_, w, h, ancho) => {
    const s = clearOf(vista(w, h), { left: (w - ancho) / 2, top: h - 150, right: (w + ancho) / 2, bottom: h - 16 });
    expect(s.x).toBe(0);
    expect(s.y).toBeCloseTo(75 / h, 9);
  });

  it.each([
    [595, 226],
    [308, 150],
  ])("con el cartel al costado, corre a la derecha (vista de %i px)", (w, ancho) => {
    const s = clearOf(vista(w, 360), { left: 8, top: 200, right: 8 + ancho, bottom: 352 });
    expect(s.y).toBe(0);
    expect(s.x).toBeCloseTo((8 + ancho) / 2 / w, 9);
  });

  it("mide desde el borde de la vista, no desde el de la página", () => {
    const s = clearOf(vista(600, 360, 200), { left: 208, top: 200, right: 434, bottom: 352 });
    expect(s.x).toBeCloseTo(234 / 2 / 600, 9);
  });
});
