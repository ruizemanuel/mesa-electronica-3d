import { describe, expect, it } from "vitest";
import type { TourState } from "../sim/tour";
import { readingText, tourText, tourView } from "./tourcard";

const roja: TourState = { step: 2, kind: "take", ring: "red", probe: "red", side: "top", where: null };
const rojaEnMano: TourState = { step: 2, kind: "place", ring: "top", probe: "red", side: "top" };
const negra: TourState = { step: 3, kind: "take", ring: "black", probe: "black", side: "bottom", where: null };
const negraEnMano: TourState = { step: 3, kind: "place", ring: "bottom", probe: "black", side: "bottom" };
const llave = (turns: number): TourState => ({ step: 1, kind: "dial", ring: "dial", turns });
const output: TourState = { step: 4, kind: "output", ring: "output" };
const fin = (reversed: boolean): TourState => ({ step: "fin", kind: "done", ring: null, reversed });

describe("tourText: los textos del diseño", () => {
  it.each<[string, TourState, string, string]>([
    ["la llave desde OFF", llave(2), "Encendé el multímetro: girá la llave hasta <b>V⎓</b> (clic a la derecha de la llave, dos veces).", "Encendé el multímetro: tocá dos veces a la derecha de la llave, hasta <b>V⎓</b>."],
    ["la punta roja, en la mesa", roja, "Tomá la <b>punta roja</b>: hacé clic en ella.", "Tocá la <b>punta roja</b> para tomarla."],
    ["la punta roja, en la mano", rojaEnMano, "Hacé clic en la tira de arriba de <b>R1</b>.", "Apoyá el dedo y arrastrá: soltá cuando la mira esté en la tira de arriba de <b>R1</b>."],
    ["la punta negra, en la mesa", negra, "Lo mismo con la <b>punta negra</b> y la tira de abajo.", "Tocá la <b>punta negra</b> para tomarla."],
    ["la punta negra, en la mano", negraEnMano, "Hacé clic en la tira de abajo de <b>R1</b>.", "Apoyá el dedo y arrastrá: soltá cuando la mira esté en la tira de abajo de <b>R1</b>."],
    ["OUTPUT", output, "Prendé la fuente: botón <b>OUTPUT</b>.", "Prendé la fuente: botón <b>OUTPUT</b>."],
  ])("%s", (_n, st, mouse, dedo) => {
    expect(tourText(st, false)).toBe(mouse);
    expect(tourText(st, true)).toBe(dedo);
  });

  it("con las puntas cruzadas, arriba y abajo se cambian", () => {
    expect(tourText({ ...negra, side: "top" } as TourState, false)).toBe("Lo mismo con la <b>punta negra</b> y la tira de arriba.");
    expect(tourText({ ...rojaEnMano, ring: "bottom", side: "bottom" } as TourState, false)).toBe("Hacé clic en la tira de abajo de <b>R1</b>.");
  });
});

describe("tourText: los desvíos", () => {
  it("la llave desde otra posición dice para qué lado y cuántas veces", () => {
    expect(tourText(llave(1), false)).toBe("Girá la llave hasta <b>V⎓</b> (clic a la derecha de la llave, una vez).");
    expect(tourText(llave(-2), false)).toBe("Girá la llave hasta <b>V⎓</b> (clic a la izquierda de la llave, dos veces).");
    expect(tourText(llave(-4), true)).toBe("Tocá cuatro veces a la izquierda de la llave, hasta <b>V⎓</b>.");
  });

  it.each([
    [{ kind: "hole", hole: "20a" }, "el agujero 20a"],
    [{ kind: "hole", hole: "RT-:5" }, "el riel − superior"],
    [{ kind: "hole", hole: "RB+:5" }, "el riel + inferior"],
    [{ kind: "post", post: "psuGnd" }, "el borne GND de la fuente"],
    [{ kind: "post", post: "psu-" }, "el borne − de la fuente"],
  ] as const)("la punta en otro lugar: dice dónde quedó (%o) y dónde va", (where, lugar) => {
    const html = tourText({ ...roja, where } as TourState, false);
    expect(html).toBe(`La <b>punta roja</b> quedó en ${lugar}. Tomala de nuevo y apoyala en la tira de arriba de <b>R1</b> (14a–e).`);
  });

  it("cada desvío dice qué falta y cómo se arregla, con mouse y con el dedo", () => {
    const puente: TourState = { step: 3, kind: "jumper", ring: "J2" };
    expect(tourText(puente, false)).toMatch(/puente <b>J2<\/b>.*clic/);
    expect(tourText(puente, true)).toMatch(/puente <b>J2<\/b>.*[Tt]oca/);
    const borna: TourState = { step: 1, kind: "jack", ring: "jack" };
    expect(tourText(borna, false)).toMatch(/<b>VΩ<\/b>.*clic/);
    expect(tourText(borna, true)).toMatch(/<b>VΩ<\/b>.*toc/);
    const nada: TourState = { step: 4, kind: "noReading", ring: null };
    for (const que of ["HOLD", "REL", "0 V", "corriente"]) expect(tourText(nada, false)).toContain(que);
  });

  it("con el dedo ningún texto habla de clics", () => {
    const todos: TourState[] = [llave(2), llave(-1), roja, rojaEnMano, negra, negraEnMano, output, { step: 1, kind: "jack", ring: "jack" }, { step: 2, kind: "jumper", ring: "J1" }, { step: 4, kind: "wait", ring: null }, { step: 4, kind: "noReading", ring: null }];
    for (const st of todos) expect(tourText(st, true)).not.toMatch(/clic/i);
  });
});

describe("readingText", () => {
  it("copia lo que marca la pantalla, con coma y signo menos", () => {
    expect(readingText({ on: true, text: "4.992", unit: "V" })).toBe("4,992 V");
    expect(readingText({ on: true, text: "-4.992", unit: "V" })).toBe("−4,992 V");
    expect(readingText({ on: true, text: "OL", unit: "V" })).toBe("OL");
    expect(readingText({ on: false, text: "", unit: "" })).toBe("apagado");
  });
});

describe("tourView: lo que muestra la tarjeta en cada momento", () => {
  it("la oferta", () => {
    expect(tourView("offer", null, "apagado", false)).toEqual({
      title: "Primera medición",
      html: "Esta mesa se usa como una de verdad. ¿Hacemos la primera medición? Lleva un minuto.",
      reading: null,
      main: "Empezar",
      alt: "Explorar por mi cuenta",
    });
  });

  it("los pasos: la lectura aparece desde el tercero", () => {
    expect(tourView("steps", roja, "0,000 V", false)).toMatchObject({ title: "Paso 2 de 4", reading: null, main: "Hacelo por mí", alt: "Saltar" });
    expect(tourView("steps", negra, "0,000 V", false)).toMatchObject({ title: "Paso 3 de 4", reading: "0,000 V" });
    expect(tourView("steps", output, "0,000 V", false)).toMatchObject({ title: "Paso 4 de 4", reading: "0,000 V" });
  });

  it("el final muestra la lectura; con las puntas al revés explica el signo", () => {
    const v = tourView("fin", fin(false), "4,992 V", false);
    expect(v.html).toBe("Medís <b>4,992 V</b> sobre R1. Es una medición real: el resistor, las puntas y el multímetro tienen sus errores.");
    expect(v).toMatchObject({ reading: null, main: "Seguir con la corriente", alt: "Cerrar" });
    const r = tourView("fin", fin(true), "−4,992 V", false);
    expect(r.html).toContain("Medís <b>−4,992 V</b> sobre R1.");
    expect(r.html).toMatch(/signo menos.*punta roja.*lado negativo/);
  });
});
