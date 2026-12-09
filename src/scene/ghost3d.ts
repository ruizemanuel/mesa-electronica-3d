import * as THREE from "three";
import { disposeMaterial } from "./util";

const NO_RAYCAST = (): void => {};

/**
 * Convierte una pieza recién armada con su constructor en su fantasma: todas sus mallas pasan al material `mat`
 * (los suyos se liberan, salvo los compartidos), sin sombras ni selección, y se sacan las zonas de selección
 * invisibles y los halos (sprites). Así el fantasma tiene la forma exacta de la pieza, patas incluidas.
 */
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
    // la geometría de los sprites es una sola para todos (de three.js): no se libera
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null;
    if (g && g.userData.shared !== true) g.dispose();
  }
}
