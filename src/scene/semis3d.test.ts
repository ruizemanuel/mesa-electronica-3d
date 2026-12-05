import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BJT_MODELS, type BjtPin, type BjtType } from "../sim/bjt";
import { holeMM } from "./breadboard3d";
import { POT_TURN, potKnobAngle, rowFrame, to92Frame } from "./semis3d";
import { MM } from "./util";

const at = (hole: string) => {
  const { x, z } = holeMM(hole);
  return new THREE.Vector3(x * MM, 0, z * MM);
};
const pins = (legs: Record<BjtPin, string>) => ({ c: at(legs.c), b: at(legs.b), e: at(legs.e) });

/**
 * Quien mira la cara plana de frente (desde el lado de la normal, con +Y arriba) ve las patas en el orden
 * del pinout, de izquierda a derecha.
 */
function seenFromFlat(type: BjtType, legs: Record<BjtPin, string>): BjtPin[] {
  const f = to92Frame(BJT_MODELS[type].pinout, pins(legs));
  const right = f.normal.clone().negate().cross(new THREE.Vector3(0, 1, 0)); // mira hacia −normal
  const p = pins(legs);
  return (["c", "b", "e"] as BjtPin[]).sort((a, b) => p[a].dot(right) - p[b].dot(right));
}

describe("TO-92 con el pinout de cada modelo", () => {
  it("BC547 con C-B-E de izquierda a derecha en la fila: la cara plana mira al frente (+Z, hacia el alumno)", () => {
    const f = to92Frame(BJT_MODELS.BC547B.pinout, pins({ c: "6e", b: "7e", e: "8e" }));
    expect(f.normal.z).toBeCloseTo(1, 6);
    expect(seenFromFlat("BC547B", { c: "6e", b: "7e", e: "8e" })).toEqual(["c", "b", "e"]);
  });

  it("2N2222A en los mismos agujeros que el BC547 queda dado vuelta: E-B-C mirando la cara plana", () => {
    // el error típico: cambiar uno por otro sin girarlo cambia colector por emisor
    const f = to92Frame(BJT_MODELS["2N2222A"].pinout, pins({ c: "6e", b: "7e", e: "8e" }));
    expect(f.normal.z).toBeCloseTo(-1, 6);
    expect(seenFromFlat("2N2222A", { c: "6e", b: "7e", e: "8e" })).toEqual(["e", "b", "c"]);
    expect(seenFromFlat("2N2222A", { e: "6e", b: "7e", c: "8e" })).toEqual(["e", "b", "c"]);
    expect(to92Frame(BJT_MODELS["2N2222A"].pinout, pins({ e: "6e", b: "7e", c: "8e" })).normal.z).toBeCloseTo(1, 6);
  });

  it("el marco es ortonormal y de mano derecha (X a la derecha, Y arriba, Z la normal de la cara plana)", () => {
    for (const legs of [
      { c: "6e", b: "7e", e: "8e" },
      { c: "12f", b: "11f", e: "10f" },
      { c: "20b", b: "20c", e: "20d" }, // a lo ancho del protoboard (en la misma tira no conduce, pero se puede poner)
    ]) {
      const f = to92Frame(BJT_MODELS.BC547B.pinout, pins(legs));
      const m = new THREE.Matrix4().makeRotationFromQuaternion(f.quaternion);
      const x = new THREE.Vector3();
      const y = new THREE.Vector3();
      const z = new THREE.Vector3();
      m.extractBasis(x, y, z);
      expect(x.distanceTo(f.right)).toBeLessThan(1e-9);
      expect(y.y).toBeCloseTo(1, 9);
      expect(z.distanceTo(f.normal)).toBeLessThan(1e-9);
      expect(f.right.dot(f.normal)).toBeCloseTo(0, 9);
      expect(seenFromFlat("BC547B", legs)).toEqual(["c", "b", "e"]);
    }
  });
});

describe("Potenciómetro", () => {
  it("la perilla recorre 300°: el cursor junto a la pata a es el tope antihorario visto desde arriba", () => {
    expect(POT_TURN).toBeCloseTo((300 * Math.PI) / 180, 9);
    expect(potKnobAngle(0)).toBeCloseTo(POT_TURN / 2, 9); // +Y gira antihorario visto desde arriba
    expect(potKnobAngle(1)).toBeCloseTo(-POT_TURN / 2, 9);
    expect(potKnobAngle(0.5)).toBeCloseTo(0, 9);
    // girar en sentido horario (ángulo decreciente) lleva el cursor hacia la pata b
    expect(potKnobAngle(0.7)).toBeLessThan(potKnobAngle(0.3));
  });
  it("con las patas a, w, b de izquierda a derecha, el frente de las patas mira al alumno", () => {
    const f = rowFrame(at("14e"), at("16e"));
    expect(f.normal.z).toBeCloseTo(1, 6);
    expect(rowFrame(at("16e"), at("14e")).normal.z).toBeCloseTo(-1, 6);
  });
});
