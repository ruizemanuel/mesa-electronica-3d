import { describe, expect, it } from "vitest";
import { Bench, type ProbeId, type ProbeTarget } from "./bench";
import { TourRun, tourState, type TourState } from "./tour";

const at = (hole: string): ProbeTarget => ({ kind: "hole", hole });
const post = (p: "psu+" | "psu-" | "psuGnd"): ProbeTarget => ({ kind: "post", post: p });

function mesa(): Bench {
  const b = new Bench();
  b.scope.running = false;
  return b;
}
function correr(b: Bench, s = 1): void {
  for (let i = 0; i < s / 0.02; i++) b.step(0.02);
}
const llave = (b: Bench) => b.dmm.setDial("VDC");
const roja = (b: Bench, t: ProbeTarget = at("14c")) => (b.probes.red = t);
const negra = (b: Bench, t: ProbeTarget = at("14h")) => (b.probes.black = t);
const output = (b: Bench) => (b.psu.output = true);
const estado = (b: Bench, holding: ProbeId | null = null, waited = 0): TourState => tourState(b, holding, waited);

describe("tourState: los cuatro pasos", () => {
  it("en orden: llave, punta roja, punta negra, OUTPUT y final con unos 5 V", () => {
    const b = mesa();
    expect(estado(b)).toEqual({ step: 1, kind: "dial", ring: "dial", turns: 2 });
    llave(b);
    expect(estado(b)).toEqual({ step: 2, kind: "take", ring: "red", probe: "red", side: "top", where: null });
    expect(estado(b, "red")).toEqual({ step: 2, kind: "place", ring: "top", probe: "red", side: "top" });
    roja(b);
    expect(estado(b)).toEqual({ step: 3, kind: "take", ring: "black", probe: "black", side: "bottom", where: null });
    expect(estado(b, "black")).toEqual({ step: 3, kind: "place", ring: "bottom", probe: "black", side: "bottom" });
    negra(b);
    expect(estado(b)).toEqual({ step: 4, kind: "output", ring: "output" });
    output(b);
    correr(b);
    expect(estado(b)).toEqual({ step: "fin", kind: "done", ring: null, reversed: false });
    expect(b.dmm.display.value!).toBeGreaterThan(4.9);
    expect(b.dmm.display.value!).toBeLessThan(5.1);
  });

  it("los cuatro pasos en cualquier orden llegan al final", () => {
    const pasos = [llave, roja, negra, output];
    const ordenes = (xs: number[]): number[][] => (xs.length < 2 ? [xs] : xs.flatMap((x) => ordenes(xs.filter((y) => y !== x)).map((r) => [x, ...r])));
    for (const orden of ordenes([0, 1, 2, 3])) {
      const b = mesa();
      const hechos = new Set<number>();
      for (const i of orden) {
        pasos[i](b);
        hechos.add(i);
        correr(b, 0.5);
        const falta = [0, 1, 2, 3].find((k) => !hechos.has(k));
        expect(estado(b).step, `orden ${orden.join("")}, hechos ${[...hechos].join("")}`).toBe(falta === undefined ? "fin" : falta + 1);
      }
    }
  });

  it("deshacer algo vuelve a ese paso", () => {
    const b = mesa();
    llave(b);
    roja(b);
    negra(b);
    expect(estado(b).step).toBe(4);
    roja(b, null);
    expect(estado(b)).toMatchObject({ step: 2, kind: "take", probe: "red", side: "top" });
    b.dmm.setDial("OFF");
    expect(estado(b).step).toBe(1);
  });
});

describe("tourState: la llave", () => {
  it("dice cuántas posiciones faltan y para qué lado: a la derecha es positivo", () => {
    const b = mesa();
    b.dmm.setDial("VAC");
    expect(estado(b)).toMatchObject({ kind: "dial", turns: 1 });
    b.dmm.setDial("OHM");
    expect(estado(b)).toMatchObject({ kind: "dial", turns: -2 });
    b.dmm.setDial("CONT");
    expect(estado(b)).toMatchObject({ kind: "dial", turns: -2 });
  });

  it("la punta roja en mA o en 10A se pide antes que la llave: en V⎓ con esa borna el multímetro alarma", () => {
    for (const j of ["mA", "A"] as const) {
      const b = mesa();
      b.dmm.red = j;
      expect(estado(b)).toEqual({ step: 1, kind: "jack", ring: "jack" });
      llave(b);
      expect(estado(b)).toEqual({ step: 1, kind: "jack", ring: "jack" });
    }
  });
});

describe("tourState: las puntas", () => {
  it("al revés vale: el final marca unos −5 V", () => {
    const b = mesa();
    llave(b);
    negra(b, at("14c"));
    expect(estado(b)).toMatchObject({ step: 2, kind: "take", probe: "red", side: "bottom" });
    roja(b, at("14h"));
    output(b);
    correr(b);
    expect(estado(b)).toEqual({ step: "fin", kind: "done", ring: null, reversed: true });
    expect(b.dmm.display.value!).toBeCloseTo(-5, 0);
  });

  it.each([
    ["los rieles", at("RT+:20"), at("RB-:20")],
    ["los bornes de la fuente", post("psu+"), post("psu-")],
    ["las patas de R1", at("14d"), at("14g")],
  ])("en %s cuenta como medir R1", (_n, r, n) => {
    const b = mesa();
    llave(b);
    roja(b, r);
    expect(estado(b).step).toBe(3);
    negra(b, n);
    output(b);
    correr(b);
    expect(estado(b).step).toBe("fin");
  });

  it("en otro lugar no avanza y dice dónde quedó", () => {
    const b = mesa();
    llave(b);
    for (const where of [at("20a"), at("RT-:5"), post("psuGnd")]) {
      roja(b, where);
      expect(estado(b)).toEqual({ step: 2, kind: "take", ring: "red", probe: "red", side: "top", where });
    }
  });

  it("las dos del mismo lado no avanza: pide pasar la negra al otro", () => {
    const b = mesa();
    llave(b);
    roja(b, at("14b"));
    negra(b, at("14c"));
    expect(estado(b)).toEqual({ step: 3, kind: "take", ring: "black", probe: "black", side: "bottom", where: at("14c") });
  });

  it("si toma primero la negra, la guía sigue a la que tiene en la mano", () => {
    const b = mesa();
    llave(b);
    expect(estado(b, "black")).toEqual({ step: 2, kind: "place", ring: "bottom", probe: "black", side: "bottom" });
  });

  it("lo que está en la mano va primero: con un puente quitado o sin la llave, pide apoyar la punta", () => {
    const b = mesa();
    expect(estado(b, "red")).toEqual({ step: 1, kind: "place", ring: "top", probe: "red", side: "top" });
    llave(b);
    roja(b);
    b.jumperPresent.set("J1", false);
    expect(estado(b, "black")).toEqual({ step: 3, kind: "place", ring: "bottom", probe: "black", side: "bottom" });
  });

  it("una punta apoyada que se vuelve a tomar deja de contar como apoyada", () => {
    const b = mesa();
    llave(b);
    roja(b);
    negra(b);
    expect(estado(b, "black")).toEqual({ step: 3, kind: "place", ring: "bottom", probe: "black", side: "bottom" });
    expect(estado(b, "red")).toEqual({ step: 2, kind: "place", ring: "top", probe: "red", side: "top" });
    output(b);
    correr(b);
    expect(estado(b, "black").kind).toBe("place");
  });

  it("una punta del osciloscopio en la mano no cambia el paso", () => {
    const b = mesa();
    llave(b);
    expect(estado(b, "ch1")).toMatchObject({ step: 2, kind: "take", probe: "red" });
  });
});

describe("tourState: la mesa no da lectura", () => {
  const armada = (): Bench => {
    const b = mesa();
    llave(b);
    roja(b);
    negra(b);
    return b;
  };

  it("un puente quitado va antes que cualquier paso, con el número del paso que falta", () => {
    const b = mesa();
    b.jumperPresent.set("J1", false);
    expect(estado(b)).toEqual({ step: 1, kind: "jumper", ring: "J1" });
    llave(b);
    roja(b);
    b.jumperPresent.set("J1", true);
    b.jumperPresent.set("J2", false);
    expect(estado(b)).toEqual({ step: 3, kind: "jumper", ring: "J2" });
    negra(b);
    expect(estado(b)).toEqual({ step: 4, kind: "jumper", ring: "J2" });
  });

  it.each<[string, (b: Bench) => void]>([
    ["HOLD puesto antes de prender la fuente", (b) => b.dmm.pressHold()],
    ["la fuente en 0 V", (b) => (b.psu.vset = 0)],
    ["la fuente limitando a 0 A", (b) => (b.psu.iset = 0)],
  ])("con %s no festeja: espera un segundo y avisa", (_n, romper) => {
    const b = armada();
    correr(b, 0.5);
    romper(b);
    output(b);
    correr(b);
    expect(estado(b, null, 0.9)).toEqual({ step: 4, kind: "wait", ring: null });
    expect(estado(b, null, 1)).toEqual({ step: 4, kind: "noReading", ring: null });
  });

  it("una lectura vieja congelada con HOLD no cuenta, aunque sea de 5 V", () => {
    const b = armada();
    output(b);
    correr(b);
    b.dmm.pressHold();
    b.psu.vset = 0;
    correr(b);
    expect(b.dmm.display.value!).toBeGreaterThan(4.9);
    expect(estado(b, null, 1).kind).toBe("noReading");
  });

  it("con REL puesto tampoco, aunque la pantalla marque 5 V", () => {
    const b = armada();
    correr(b, 0.5);
    b.dmm.pressRel();
    output(b);
    correr(b);
    expect(Math.abs(b.dmm.display.value!)).toBeGreaterThan(1);
    expect(estado(b, null, 1).kind).toBe("noReading");
  });
});

describe("TourRun", () => {
  const tick = (run: TourRun, b: Bench, s = 0.2, holding: ProbeId | null = null, exercise = false): void => {
    for (let t = 0; t < s - 1e-9; t += 0.2) {
      correr(b, 0.2);
      run.tick(0.2, holding, exercise);
    }
  };
  const terminado = (): { b: Bench; run: TourRun } => {
    const b = mesa();
    const run = new TourRun(b);
    run.start();
    for (const paso of [llave, roja, negra, output]) {
      paso(b);
      tick(run, b, 0.6);
    }
    return { b, run };
  };

  it("la oferta se queda mientras no se toca nada, y tomar una punta todavía no es usar la mesa", () => {
    const b = mesa();
    const run = new TourRun(b);
    run.offer();
    tick(run, b, 2);
    tick(run, b, 0.2, "red");
    expect(run.phase).toBe("offer");
    expect(run.state).toBeNull();
  });

  it.each<[string, (b: Bench) => void]>([
    ["cambiar de circuito", (b) => b.loadCircuit("serie")],
    ["girar la llave", llave],
    ["colocar una punta", (b) => roja(b, at("20a"))],
    ["prender la fuente", output],
  ])("%s cierra la oferta", (_n, tocar) => {
    const b = mesa();
    const run = new TourRun(b);
    run.offer();
    tick(run, b);
    tocar(b);
    tick(run, b);
    expect(run.phase).toBe("closed");
  });

  it("pasar a un ejercicio cierra la oferta y el recorrido", () => {
    for (const abrir of ["offer", "start"] as const) {
      const b = mesa();
      const run = new TourRun(b);
      run[abrir]();
      tick(run, b);
      tick(run, b, 0.2, null, true);
      expect(run.phase).toBe("closed");
    }
  });

  it("cambiar de circuito a mitad lo cierra", () => {
    const b = mesa();
    const run = new TourRun(b);
    run.start();
    llave(b);
    tick(run, b);
    expect(run.state?.step).toBe(2);
    b.loadCircuit("serie");
    tick(run, b);
    expect(run.phase).toBe("closed");
    expect(run.state).toBeNull();
  });

  it("con la fuente prendida primero no avisa que falta la lectura al colocar la última punta", () => {
    const b = mesa();
    const run = new TourRun(b);
    run.start();
    output(b);
    llave(b);
    roja(b);
    tick(run, b, 3);
    negra(b);
    run.tick(0.2, null, false);
    expect(run.state?.kind).toBe("wait");
    tick(run, b, 0.6);
    expect(run.phase).toBe("fin");
  });

  it("sin lectura avisa después de un segundo, y al arreglarlo llega al final", () => {
    const b = mesa();
    const run = new TourRun(b);
    run.start();
    llave(b);
    roja(b);
    negra(b);
    b.psu.vset = 0;
    output(b);
    tick(run, b, 0.8);
    expect(run.state?.kind).toBe("wait");
    tick(run, b, 0.6);
    expect(run.state?.kind).toBe("noReading");
    b.psu.vset = 5;
    tick(run, b, 0.6);
    expect(run.phase).toBe("fin");
  });

  it("el final queda fijo mientras no se toca la mesa", () => {
    const { b, run } = terminado();
    expect(run.phase).toBe("fin");
    tick(run, b, 3);
    expect(run.phase).toBe("fin");
    expect(run.state).toMatchObject({ step: "fin", reversed: false });
  });

  it.each<[string, (b: Bench) => void]>([
    ["apagar la fuente", (b) => (b.psu.output = false)],
    ["pasar a Ω", (b) => b.dmm.setDial("OHM")],
    ["quitar J1", (b) => b.jumperPresent.set("J1", false)],
    ["pasar la roja a mA", (b) => (b.dmm.red = "mA")],
  ])("seguir con la guía (%s) cierra el final en vez de volver a un paso", (_n, seguir) => {
    const { b, run } = terminado();
    seguir(b);
    tick(run, b);
    expect(run.phase).toBe("closed");
    tick(run, b, 1);
    expect(run.phase).toBe("closed");
  });

  it.each(["HOLD", "REL"] as const)("poner %s cierra el final: la lectura deja de ser la de R1", (boton) => {
    const { b, run } = terminado();
    if (boton === "HOLD") b.dmm.pressHold();
    else b.dmm.pressRel();
    tick(run, b);
    expect(run.phase).toBe("closed");
  });

  it("si se llega con una punta del osciloscopio en la mano, el final no se cierra solo", () => {
    const b = mesa();
    const run = new TourRun(b);
    run.start();
    for (const paso of [llave, roja, negra, output]) paso(b);
    tick(run, b, 1, "ch1");
    expect(run.phase).toBe("fin");
    tick(run, b, 0.2, null);
    expect(run.phase).toBe("fin");
    tick(run, b, 0.2, "ch1");
    expect(run.phase).toBe("closed");
  });

  it("tomar una punta también cierra el final", () => {
    const { b, run } = terminado();
    tick(run, b, 0.2, "red");
    expect(run.phase).toBe("closed");
  });
});
