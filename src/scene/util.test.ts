import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { disposeTree, panView } from "./util";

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
