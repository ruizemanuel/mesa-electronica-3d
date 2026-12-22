import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Cable } from "./leads";
import { MM } from "./util";
import { BENCH_TOP } from "./world";

describe("Cable: cuándo se rearma la geometría", () => {
  const cable = () => new Cable("#2c2f34", 2.1 * MM, BENCH_TOP);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const update = (c: Cable, x: number) => c.update(v(x, 0.75, 0), v(0, 0, 1), v(0.3, 0.7, 0.1), v(0, 1, 0), 1.0);

  it("con los mismos valores en vectores nuevos no se rearma", () => {
    const c = cable();
    update(c, 0.1);
    const geo = c.mesh.geometry;
    update(c, 0.1);
    expect(c.mesh.geometry).toBe(geo);
  });

  it("se rearma si la punta se mueve 1 mm, y no si se mueve 0,01 mm", () => {
    const c = cable();
    update(c, 0.1);
    const geo = c.mesh.geometry;
    update(c, 0.10001);
    expect(c.mesh.geometry).toBe(geo);
    update(c, 0.101);
    expect(c.mesh.geometry).not.toBe(geo);
  });

  it("un movimiento lento, de pasos menores que 0,05 mm, termina rearmando", () => {
    const c = cable();
    update(c, 0.1);
    const geo = c.mesh.geometry;
    for (let i = 1; i <= 40; i++) update(c, 0.1 + i * 2.5e-5);
    expect(c.mesh.geometry).not.toBe(geo);
    // el primer anillo del tubo (10 lados) queda a menos de 0,1 mm del extremo pedido
    const pos = c.mesh.geometry.getAttribute("position");
    let x = 0;
    for (let i = 0; i < 10; i++) x += pos.getX(i) / 10;
    expect(Math.abs(x - 0.101)).toBeLessThan(1e-4);
  });

  it("la primera llamada construye aunque todos los números sean casi cero", () => {
    const c = new Cable("#2c2f34", 2.1 * MM, 0);
    const empty = c.mesh.geometry;
    const zero = v(0, 0, 0);
    c.update(zero, zero, zero, zero);
    expect(c.mesh.geometry).not.toBe(empty);
  });
});
