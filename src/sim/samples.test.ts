import { describe, expect, it } from "vitest";
import { Bench } from "./bench";
import { CIRCUITS } from "./circuits";
import { applyExercise, generateExercise } from "./exercise";

/**
 * Las muestras de componentes (los valores reales de cada resistor, diodo y capacitor) salen de un
 * sorteo con semilla. Un link de ejercicio ya compartido tiene que armar siempre el mismo circuito, así
 * que estos valores quedan fijados: si un cambio los mueve, cambió el orden en que se consume el sorteo.
 */
const snap = (b: Bench) =>
  [
    ...[...b.parts.values()].map((p) => `${p.id}:${p.r25.toPrecision(12)}`),
    ...[...b.diodes.values()].map((d) => `${d.id}:${d.type}:${d.vfOffset.toPrecision(12)}`),
    ...[...b.caps.values()].map((c) => `${c.id}:${c.farads.toPrecision(12)}`),
  ].join(" ");

describe("Muestras de componentes fijadas", () => {
  it("los links de ejercicio de los 11 circuitos arman los mismos valores reales", () => {
    const links: [string, number, string][] = [
      ["ohm", 7, "R1:4595.99474000"],
      ["serie", 123, "R1:549.470401199 R2:1023.98711439 R3:1810.48641552"],
      ["paralelo", 31, "R1:2231.12591718 R2:2194.09356955 R3:3777.11458949"],
      ["mixto", 3, "R1:454.290648138 R2:3318.93809793 R3:4675.08884344"],
      ["carga", 8, "R1:6850538.86846 R2:997438.556704"],
      ["led", 42, "R1:549.266359046 LED1:led-blanco:0.0102346994827"],
      ["diodo", 5, "R1:1186.03322139 D1:1N4007:0.00273287304896"],
      ["curva", 99, "R1:220.278370662 LED1:led-azul:-0.0377114045845"],
      ["rectificador", 2024, "R1:4550.02026635 D1:1N4007:-0.000262403150378 C1:0.0000992798251895"],
      ["rc", 77, "R1:32407.4640176 C1:4.60258668644e-8"],
      ["pasabajos", 11, "R1:483.543965187 C1:2.16382303497e-7"],
    ];
    expect(links.map(([c]) => c).sort()).toEqual(CIRCUITS.slice(0, 11).map((c) => c.id).sort());
    for (const [circuit, seed, values] of links) {
      const b = new Bench();
      applyExercise(b, generateExercise(circuit, seed));
      expect(snap(b), `${circuit}-${seed}`).toBe(values);
    }
  });

  it("los links de ejercicio de los circuitos de 0.5.0 (transistores y zener) también quedan fijados", () => {
    const semis = (b: Bench) =>
      [
        snap(b),
        ...[...b.diodes.values()].filter((d) => d.model.zener).map((d) => `${d.id}:vz:${d.vzOffset.toPrecision(12)}`),
        ...[...b.bjts.values()].map((q) => `${q.id}:${q.type}:${q.betaScale.toPrecision(12)}:${q.vbeOffset.toPrecision(12)}`),
        ...[...b.pots.values()].map((p) => `${p.id}:${p.r25.toPrecision(12)}:${p.pos}`),
      ].join(" ");
    const links: [string, number, string][] = [
      ["llave", 5, "RC:219.909648406 RB:8405.58157416 LED1:led-rojo:-0.0134816218581 Q1:BC547B:1.05402320919:0.00673810876451"],
      ["emisor", 12, "RC:5499.54204254 R1:48253.5199263 R2:12287.2224897 RE:1540.69174121 C1:4.60611635769e-7 Q1:BC547B:1.14330860713:0.00323226241734"],
      ["salida", 8, "RC:99.6179466560 RB:154212.478070 Q1:BC547B:0.681020105283:-0.00400850250594 P2:4935.20749860:0.04 P1:974727.114483:0.3"],
      ["zener", 33, "R1:471.617492634 RL:2199.35076449 DZ1:BZX79-C5V1:-0.0124545353438 DZ1:vz:0.165485413588"],
    ];
    for (const [circuit, seed, values] of links) {
      const b = new Bench();
      applyExercise(b, generateExercise(circuit, seed));
      expect(semis(b), `${circuit}-${seed}`).toBe(values);
    }
  });

  it("la práctica guiada, recorriendo los circuitos en orden, da las mismas muestras", () => {
    const practice: [string, string][] = [
      ["ohm", "R1:986.124449216"],
      ["serie", "R1:983.178310235 R2:2191.17555424 R3:4734.97820918"],
      ["paralelo", "R1:1016.66782955 R2:2233.58764484 R3:4868.94906025"],
      ["mixto", "R1:1009.17565431 R2:2249.04707421 R3:3360.03199800"],
      ["carga", "R1:4692168.08934 R2:4720938.30775"],
      ["led", "R1:326.980161743 LED1:led-rojo:-0.0300813660183"],
      ["diodo", "R1:1029.24436566 D1:1N4007:-0.00369342231567"],
      ["curva", "R1:100.001597140 LED1:led-rojo:0.0181934035430"],
      ["rectificador", "R1:4732.89312021 D1:1N4007:-0.0134803305209 C1:0.0000460757633330"],
      ["rc", "R1:9896.07735795 C1:9.80300204827e-8"],
      ["pasabajos", "R1:1013.52398213 C1:1.02537117932e-7"],
    ];
    const b = new Bench();
    for (const [circuit, values] of practice) {
      b.loadCircuit(circuit);
      expect(snap(b), circuit).toBe(values);
    }
  });
});
