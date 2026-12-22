import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Fgen3D } from "./fgen3d";
import { Scope3D } from "./scope3d";
import { MM, bncPose } from "./util";

/** Los tests corren en Node, sin DOM: este canvas acepta cualquier llamada y no dibuja nada. */
function stubCanvas(): void {
  const ctx: object = new Proxy(function () {}, { get: (_, k) => (k === "width" ? 10 : ctx), apply: () => ctx, set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) });
}

describe("bncWorld escribe en la salida que recibe", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());

  it("osciloscopio: cada canal en su salida, sin pisarse", () => {
    const s = new Scope3D();
    const out1 = bncPose();
    const out2 = bncPose();
    expect(s.bncWorld(1, out1)).toBe(out1);
    expect(s.bncWorld(2, out2)).toBe(out2);
    expect(out1.pos.distanceTo(out2.pos)).toBeGreaterThan(10 * MM);
    const again = s.bncWorld(1, bncPose());
    expect(again.pos).toEqual(out1.pos);
    expect(again.dir).toEqual(out1.dir);
  });

  it("generador: devuelve la salida con la posición y la dirección del BNC", () => {
    const g = new Fgen3D();
    g.group.position.set(0.45, 0.668, -0.1);
    g.group.rotation.y = Math.PI / 2;
    const out = bncPose();
    expect(g.bncWorld(out)).toBe(out);
    // Girado un cuarto de vuelta, el frente mira hacia +X.
    expect(out.dir.distanceTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-9);
    expect(out.pos.x).toBeGreaterThan(0.45);
    const again = g.bncWorld(bncPose());
    expect(again.pos).toEqual(out.pos);
    expect(again.dir).toEqual(out.dir);
  });
});
