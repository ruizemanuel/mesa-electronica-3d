import * as THREE from "three";
import { disposeMaterial } from "./util";

const NO_RAYCAST = (): void => {};

/** Parte de la pieza armada con su propio constructor: así el fantasma tiene su forma exacta, patas incluidas. */
export function ghostify(root: THREE.Object3D, mat: THREE.Material): void {
  const drop: THREE.Object3D[] = [];
  const done = new Set<object>();
  root.traverse((o) => {
    o.raycast = NO_RAYCAST;
    const m = o as THREE.Mesh;
    const sprite = (o as THREE.Sprite).isSprite === true;
    if (!m.isMesh && !sprite) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const keep = !sprite && mats.some((x) => x.visible);
    for (const x of mats) if (x !== mat) disposeMaterial(x, done);
    if (!keep) {
      drop.push(o);
      return;
    }
    m.material = mat;
    m.castShadow = false;
    m.receiveShadow = false;
    m.renderOrder = 4;
  });
  for (const o of drop) {
    o.removeFromParent();
    // La geometría de los sprites es una sola para todos, de three.js: no se libera.
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null;
    if (g && g.userData.shared !== true) g.dispose();
  }
}
