import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Bench } from "../sim/bench";
import { BJT_MODELS, type BjtPin } from "../sim/bjt";
import { capModel } from "../sim/capacitor";
import { DIODE_MODELS } from "../sim/diode";
import { CIRCUITS, legHoles } from "../sim/circuits";
import { POT_BODY, addPart, binPart, defaultPart, emptyFree, jumperArc, setPartValue, stripName, type TrayBin } from "../sim/freebuild";
import { BAND_LAYOUT, Breadboard3D, bandTexture, buildAxial, buildDo41, buildJumperWire, resistorBodyGeometry, resistorDims, tapeLabels } from "./breadboard3d";
import { buildCeramic } from "./cap3d";
import { buildLed, glowOf, ledLegPoints, polylineLength } from "./diode3d";
import { buildPot, buildTo92, potKnobAngle } from "./semis3d";
import { MM, disposeTree } from "./util";
import { BENCH_TOP, VIEWS } from "./world";

/**
 * Canvas de mentira para armar texturas sin DOM (los tests corren en Node): el contexto acepta cualquier llamada y
 * cualquier asignación y no dibuja nada. Alcanza para probar qué objetos se crean, se reusan y se liberan.
 */
function stubCanvas(): void {
  const ctx: object = new Proxy(function () {}, { get: () => ctx, apply: () => ctx, set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) });
}

describe("cuerpo del resistor", () => {
  it("mapea la textura de bandas en proporción al largo real (no por índice del perfil)", () => {
    const L = 6.0;
    const geo = resistorBodyGeometry(1.15, L);
    const pos = geo.getAttribute("position");
    const uv = geo.getAttribute("uv");
    let maxErr = 0;
    for (let i = 0; i < pos.count; i++) {
      const axial = (pos.getY(i) / MM + L / 2) / L; // 0 en un extremo, 1 en el otro
      maxErr = Math.max(maxErr, Math.abs(uv.getY(i) - axial));
    }
    expect(maxErr).toBeLessThan(1e-6);
  });

  it("el nombre en la cinta se lee desde los dos lados de la mesa", () => {
    const up = new THREE.Vector3(0, 1, 0);
    const geo = resistorBodyGeometry(1.15, 6);
    const pos = geo.getAttribute("position");
    const uv = geo.getAttribute("uv");
    const nor = geo.getAttribute("normal");
    // resistores a lo largo de las filas (en los dos sentidos) y a lo ancho del protoboard
    for (const dir of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1)]) {
      const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
      const sides = tapeLabels(dir).map((l) => {
        // la normal real de la geometría en esa U, a mitad del cuerpo
        let best = -1;
        let bd = Infinity;
        for (let i = 0; i < pos.count; i++) {
          const du = Math.abs(uv.getX(i) - l.u);
          const d = Math.min(du, 1 - du) + Math.abs(uv.getY(i) - 0.5);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        const n = new THREE.Vector3(nor.getX(best), nor.getY(best), nor.getZ(best)).applyQuaternion(q);
        expect(n.y).toBeGreaterThan(0.6); // mira hacia arriba, inclinada hacia un lado
        const h = n.setY(0).normalize();
        // quien la mira desde ese lado lee de izquierda a derecha si el texto corre hacia su derecha
        const right = h.clone().negate().cross(up);
        expect(right.dot(dir) >= 0).toBe(l.alongV);
        return { h, alongV: l.alongV };
      });
      expect(sides[0].h.dot(sides[1].h)).toBeLessThan(-0.9); // una para cada lado
      expect(sides[0].alongV).not.toBe(sides[1].alongV);
    }
  });

  it("todas las bandas tienen el mismo ancho y no se pisan", () => {
    for (const n of [4, 5] as const) {
      const { pos, width } = BAND_LAYOUT[n];
      expect(pos).toHaveLength(n);
      for (let i = 1; i < n; i++) expect(pos[i] - pos[i - 1]).toBeGreaterThan(width * 1.3);
      // la banda de tolerancia queda separada del grupo de cifras
      expect(pos[n - 1] - pos[n - 2]).toBeGreaterThan(1.8 * (pos[1] - pos[0]));
      expect(pos[0] - width / 2).toBeGreaterThan(0.1);
      expect(pos[n - 1] + width / 2).toBeLessThan(0.9);
    }
  });
});

describe("LED de 5 mm", () => {
  it("la pata del ánodo es más larga que la del cátodo y las dos entran a la misma profundidad", () => {
    const { anode, cathode } = ledLegPoints();
    expect(polylineLength(anode)).toBeGreaterThan(polylineLength(cathode) + 1);
    expect(anode[0][1]).toBe(cathode[0][1]);
    expect(anode[anode.length - 1][1]).toBe(cathode[cathode.length - 1][1]);
    // ánodo a la izquierda (−X), cátodo a la derecha, separadas 2,54 mm
    expect(cathode[0][0] - anode[0][0]).toBeCloseTo(2.54, 6);
  });

  it("el brillo visual crece con la corriente y satura", () => {
    expect(glowOf(0)).toBe(0);
    expect(glowOf(-1)).toBe(0);
    expect(glowOf(0.05)).toBeGreaterThan(0.15); // 1 mA de la prueba de diodos: se ve
    expect(glowOf(1)).toBeCloseTo(1, 6);
    expect(glowOf(100)).toBe(1.5);
  });
});

describe("Texturas cacheadas de las piezas", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());

  /** Circuito libre con un resistor, un electrolítico y un potenciómetro, armado en un banco. */
  function bench(): Bench {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "resistor", ["5a", "9a"]));
    fc = addPart(fc, defaultPart(fc, "capacitor", ["12a", "13a"]));
    fc = setPartValue(fc, "C1", { nominal: 100e-6 });
    fc = addPart(fc, defaultPart(fc, "pot", ["20f", "22f", "24f"]));
    const b = new Bench();
    b.loadCircuit(fc.def);
    return b;
  }
  /** La textura del mapa de la malla de la pieza `pick` cuya geometría es del tipo dado (null si no hay). */
  function mapOf(bb: Breadboard3D, pick: string, geometry: string): THREE.Texture | null {
    let out: THREE.Texture | null = null;
    bb.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.userData.pick !== pick || m.geometry.type !== geometry) return;
      const map = (m.material as THREE.MeshStandardMaterial).map;
      if (map) out = map;
    });
    return out;
  }
  const cached = (bb: Breadboard3D) => [mapOf(bb, "resistor:R1", "LatheGeometry"), mapOf(bb, "cap:C1", "LatheGeometry"), mapOf(bb, "pot:P1", "PlaneGeometry")];

  it("dos reconstrucciones con las mismas piezas usan las mismas texturas (bandas, funda del electrolítico, frente del pote)", () => {
    const b = bench();
    const bb = new Breadboard3D();
    bb.build(b.circuit, b);
    const first = cached(bb);
    for (const t of first) expect(t).not.toBeNull();
    bb.build(b.circuit, b);
    const second = cached(bb);
    second.forEach((t, i) => expect(t).toBe(first[i]));
    for (const t of second) expect(t!.userData.shared).toBe(true);
  });

  it("disposeTree no libera las texturas cacheadas (sí el resto de la pieza)", () => {
    const b = bench();
    const bb = new Breadboard3D();
    bb.build(b.circuit, b);
    const textures = cached(bb) as THREE.Texture[];
    let body: THREE.Mesh | null = null;
    bb.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.pick === "resistor:R1" && (o as THREE.Mesh).geometry.type === "LatheGeometry") body = o as THREE.Mesh;
    });
    const disposed: string[] = [];
    textures.forEach((t, i) => t.addEventListener("dispose", () => disposed.push(`textura ${i}`)));
    body!.geometry.addEventListener("dispose", () => disposed.push("geometría"));
    (body!.material as THREE.Material).addEventListener("dispose", () => disposed.push("material"));
    bb.build(b.circuit, b); // libera lo de antes con disposeTree
    expect(disposed.sort()).toEqual(["geometría", "material"]);
    // y liberar a mano un resistor suelto tampoco toca su textura
    const g = new THREE.Group();
    buildAxial(g, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.01, 0, 0), resistorDims(binPart("resistor").spec), resistorBodyGeometry, () => new THREE.MeshStandardMaterial({ map: textures[0] }));
    disposeTree(g);
    expect(disposed).not.toContain("textura 0");
  });

  it("una textura de bandas por dibujo: la potencia no cambia el dibujo; el valor, la tolerancia y quemarse sí", () => {
    const spec = { nominal: 1000, tolerance: 0.05, power: 0.25 } as const;
    expect(bandTexture({ ...spec }, false)).toBe(bandTexture({ ...spec }, false));
    expect(bandTexture({ ...spec, power: 1 }, false)).toBe(bandTexture(spec, false));
    expect(bandTexture({ ...spec, nominal: 2200 }, false)).not.toBe(bandTexture(spec, false));
    expect(bandTexture({ ...spec, tolerance: 0.01 }, false)).not.toBe(bandTexture(spec, false));
    expect(bandTexture(spec, true)).not.toBe(bandTexture(spec, false));
    expect(bandTexture({ ...spec, nominal: 2200 }, true)).toBe(bandTexture(spec, true)); // quemado, el color no se ve
  });
});

describe("Fantasma al colocar", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());

  /** Mallas visibles del fantasma (ghostify les pone renderOrder 4). */
  function ghostMeshes(bb: Breadboard3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    bb.group.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh && o.renderOrder === 4) out.push(o as THREE.Mesh);
    });
    return out;
  }
  /** Caja exacta (por vértices) de las mallas visibles, sin las zonas de selección invisibles. */
  function boxOf(meshes: THREE.Mesh[]): THREE.Box3 {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const m of meshes) {
      m.updateWorldMatrix(true, false);
      const pos = m.geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
    }
    return box;
  }
  function visibleMeshes(root: THREE.Object3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    root.updateMatrixWorld(true);
    root.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (Array.isArray(m.material) ? m.material : [m.material]).some((x) => x.visible)) out.push(m);
    });
    return out;
  }
  /** La pieza armada directamente con su constructor en esos agujeros (lo que el fantasma tiene que copiar). */
  function direct(bb: Breadboard3D, bin: TrayBin, holes: string[]): THREE.Object3D {
    const p = holes.map((h) => bb.holeLocal(h));
    const g = new THREE.Group();
    switch (bin) {
      case "resistor":
        buildAxial(g, p[0], p[1], resistorDims(binPart("resistor").spec), resistorBodyGeometry, () => new THREE.MeshStandardMaterial());
        break;
      case "diode":
        buildDo41(g, p[0], p[1]);
        break;
      case "led":
        g.add(buildLed(DIODE_MODELS["led-rojo"], p[0], p[1], false).group);
        break;
      case "capacitor":
        g.add(buildCeramic(capModel(100e-9), p[0], p[1], true).group);
        break;
      case "bjt": {
        const m = BJT_MODELS.BC547B;
        while (p.length < 3) p.push(p[0].clone().setX(p[0].x + p.length * 2.54 * MM));
        const pins = {} as Record<BjtPin, THREE.Vector3>;
        m.pinout.forEach((pin, i) => (pins[pin] = p[i]));
        g.add(buildTo92(m, pins, false).group);
        break;
      }
      case "pot":
        g.add(buildPot(10e3, p[0], p[1], p[2], true).group);
        break;
      case "jumper":
        g.add(buildJumperWire(p[0], p[1], "#ffffff", jumperArc(holes[0], holes[1])).wire);
        break;
    }
    return g;
  }
  const geometries = (bb: Breadboard3D) => new Set(ghostMeshes(bb).map((m) => m.geometry));

  it("tiene la forma exacta de la pieza en cada lugar y orientación (también al reusar la malla)", () => {
    const bb = new Breadboard3D();
    const cases: [TrayBin, string[]][] = [
      ["resistor", ["5a", "9a"]],
      ["resistor", ["14c", "10c"]],
      ["resistor", ["10a", "16a"]],
      ["resistor", ["5a", "8d"]],
      ["diode", ["12g", "16g"]],
      ["led", ["10e", "13e"]],
      ["led", ["13h", "10h"]],
      ["capacitor", ["20b", "22b"]],
      ["capacitor", ["22j", "20j"]],
      ["bjt", ["5e", "6e", "7e"]],
      ["bjt", ["14e", "13e", "12e"]],
      ["bjt", ["29e"]],
      ["pot", ["20f", "22f", "24f"]],
      ["pot", ["24a", "22a", "20a"]],
      ["jumper", ["3a", "RT+:10"]],
      ["jumper", ["5j", "15j"]],
      ["resistor", ["20i", "24i"]],
    ];
    for (const [bin, holes] of cases) {
      bb.showGhost({ bin, holes, ok: true });
      const got = boxOf(ghostMeshes(bb));
      const want = boxOf(visibleMeshes(direct(bb, bin, holes)));
      expect(got.isEmpty(), `${bin} ${holes}`).toBe(false);
      for (const k of ["min", "max"] as const) for (const ax of ["x", "y", "z"] as const) expect(Math.abs(got[k][ax] - want[k][ax]), `${bin} ${holes} ${k}.${ax}`).toBeLessThan(6e-5);
    }
  });

  it("al cambiar de agujero se reubica sin rearmarse; una pieza de dos patas se rearma solo si cambia el largo (y libera la anterior)", () => {
    const bb = new Breadboard3D();
    bb.showGhost({ bin: "bjt", holes: ["5e", "6e", "7e"], ok: true });
    const to92 = geometries(bb);
    bb.showGhost({ bin: "bjt", holes: ["14e", "13e", "12e"], ok: false });
    expect(geometries(bb).size).toBe(to92.size);
    for (const g of geometries(bb)) expect(to92.has(g)).toBe(true);
    bb.showGhost({ bin: "pot", holes: ["20f", "22f", "24f"], ok: true });
    const pot = geometries(bb);
    bb.showGhost({ bin: "pot", holes: ["3a", "5a", "7a"], ok: true });
    for (const g of geometries(bb)) expect(pot.has(g)).toBe(true);
    // volver al TO-92: el que ya estaba armado
    bb.showGhost({ bin: "bjt", holes: ["20j", "21j", "22j"], ok: true });
    for (const g of geometries(bb)) expect(to92.has(g)).toBe(true);

    bb.showGhost({ bin: "resistor", holes: ["5a", "9a"], ok: true });
    const r4 = geometries(bb);
    const disposed: THREE.BufferGeometry[] = [];
    for (const g of r4) g.addEventListener("dispose", () => disposed.push(g));
    bb.showGhost({ bin: "resistor", holes: ["20c", "16c"], ok: true }); // mismo largo, otro lugar y al revés
    for (const g of geometries(bb)) expect(r4.has(g)).toBe(true);
    expect(disposed).toHaveLength(0);
    bb.showGhost({ bin: "resistor", holes: ["10a", "16a"], ok: true }); // otro largo
    for (const g of geometries(bb)) expect(r4.has(g)).toBe(false);
    expect(disposed.length).toBe(r4.size);

    // rojo o azul es solo el color del material: la malla es la misma
    const before = geometries(bb);
    bb.showGhost({ bin: "resistor", holes: ["10a", "16a"], ok: false });
    for (const g of geometries(bb)) expect(before.has(g)).toBe(true);
    const mat = ghostMeshes(bb)[0].material as THREE.MeshStandardMaterial;
    expect(mat.color.getHexString()).toBe(new THREE.Color("#e0261c").getHexString());
    bb.showGhost(null);
    expect(ghostMeshes(bb)).toHaveLength(0);
  });
});

describe("Pote de 16 mm (WH148)", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());
  /** Las patas en 14j, 16j y 18j, en el marco del protoboard. */
  const legs = (bb: Breadboard3D) => ["14j", "16j", "18j"].map((h) => bb.holeLocal(h)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Caja exacta (por vértices) de un objeto, en el marco del pote: X a lo ancho, Y arriba (0 en el protoboard), Z hacia el eje. */
  function localBox(root: THREE.Object3D, obj: THREE.Object3D): THREE.Box3 {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv));
    });
    return box;
  }
  const geos = (root: THREE.Object3D): THREE.BufferGeometry[] => {
    const out: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) out.push((o as THREE.Mesh).geometry);
    });
    return out;
  };

  it("la carcasa mide lo que la huella de freebuild (POT_BODY) y queda a 4 mm del protoboard", () => {
    const [a, w, b] = legs(new Breadboard3D());
    const pot = buildPot(10e3, a, w, b, false);
    const can = pot.group.getObjectByName("can");
    expect(can).toBeDefined();
    const box = localBox(pot.group, can!);
    expect(Math.abs(box.max.x - box.min.x - POT_BODY.w * MM)).toBeLessThan(0.1 * MM);
    expect(Math.abs((box.max.x + box.min.x) / 2)).toBeLessThan(0.05 * MM); // centrada en la pata del medio
    expect(Math.abs(box.min.z + POT_BODY.back * MM)).toBeLessThan(0.1 * MM);
    expect(Math.abs(box.max.z - POT_BODY.front * MM)).toBeLessThan(0.1 * MM);
    expect(Math.abs(box.min.y - 4 * MM)).toBeLessThan(0.2 * MM);
    // el eje sale de la carcasa hacia el frente, a 12,5 mm de alto, y termina 15 mm delante de la cara de montaje
    const shaft = localBox(pot.group, pot.knob);
    expect(Math.abs((shaft.max.y + shaft.min.y) / 2 - 12.5 * MM)).toBeLessThan(0.1 * MM);
    expect(Math.abs(shaft.max.z - (POT_BODY.front + 15) * MM)).toBeLessThan(0.1 * MM);
  });

  it("en modo ejercicio no lleva el valor impreso", () => {
    const [a, w, b] = legs(new Breadboard3D());
    expect(buildPot(10e3, a, w, b, true).group.getObjectByName("marking")).toBeUndefined();
    expect(buildPot(10e3, a, w, b, false).group.getObjectByName("marking")).toBeDefined();
  });

  it("dos potes usan las mismas geometrías, y disposeTree no las libera", () => {
    const [a, w, b] = legs(new Breadboard3D());
    const p1 = buildPot(10e3, a, w, b, false);
    const p2 = buildPot(1e6, a, w, b, false);
    const g1 = geos(p1.group);
    expect(new Set(geos(p2.group))).toEqual(new Set(g1));
    for (const g of g1) expect(g.userData.shared, g.type).toBe(true);
    const disposed: string[] = [];
    for (const g of g1) g.addEventListener("dispose", () => disposed.push(g.type));
    disposeTree(p1.group);
    expect(disposed).toEqual([]);
  });

  it("se selecciona por la carcasa y el eje, no por el aire alrededor del eje (RB+ y la mesa de adelante quedan libres)", () => {
    const bb = new Breadboard3D();
    const [a, w, b] = legs(bb);
    const pot = buildPot(10e3, a, w, b, false);
    pot.group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    /** ¿Un rayo vertical, desde 5 cm arriba de `p`, toca alguna malla del pote (visible o de selección)? */
    const hits = (p: THREE.Vector3) => {
      ray.set(p.clone().setY(p.y + 50 * MM), down);
      return ray.intersectObject(pot.group, true).length > 0;
    };
    // los agujeros de RB+ a dos columnas del cursor quedan delante de la carcasa y al costado de la tuerca
    expect(hits(bb.holeLocal("RB+:14"))).toBe(false);
    expect(hits(bb.holeLocal("RB+:18"))).toBe(false);
    // y se ven desde una cámara de frente, a 45°, centrada en el pote (como la vista Protoboard): el rayo pasa al costado del eje
    for (const h of ["RB+:14", "RB+:18"]) {
      const hole = bb.holeLocal(h);
      const eye = new THREE.Vector3(w.x, hole.y + 120 * MM, hole.z + 120 * MM);
      ray.set(eye, hole.clone().sub(eye).normalize());
      const first = ray.intersectObject(pot.group, true)[0];
      expect(first && first.distance < eye.distanceTo(hole) - 0.5 * MM, h).toBeFalsy();
    }
    // la mesa delante de la carcasa, a los costados del eje
    const front = w.clone().add(new THREE.Vector3(0, 0, (POT_BODY.front + 6) * MM));
    expect(hits(front.clone().add(new THREE.Vector3(7 * MM, 0, 0)))).toBe(false);
    expect(hits(front.clone().add(new THREE.Vector3(-7 * MM, 0, 0)))).toBe(false);
    // el eje y la carcasa sí se seleccionan
    expect(hits(w.clone().add(new THREE.Vector3(0, 0, (POT_BODY.front + 13) * MM)))).toBe(true);
    expect(hits(w.clone().add(new THREE.Vector3(6 * MM, 0, 2 * MM)))).toBe(true);
  });

  it("en los circuitos guía, desde la vista Protoboard la carcasa de un pote no tapa lo que se mide", () => {
    const eye = new THREE.Vector3(...VIEWS.protoboard.pos);
    const ray = new THREE.Raycaster();
    const hidden: string[] = [];
    const guided = CIRCUITS.filter((c) => c.parts.some((p) => p.kind === "pot"));
    expect(guided.map((c) => c.id).sort()).toEqual(["pote", "salida"]);
    for (const c of guided) {
      const bench = new Bench();
      bench.loadCircuit(c.id);
      const bb = new Breadboard3D();
      bb.group.position.set(-0.02, BENCH_TOP, 0.1); // donde lo pone main.ts
      bb.build(bench.circuit, bench);
      bb.group.updateMatrixWorld(true);
      const pots: THREE.Object3D[] = [];
      bb.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && String(o.userData.pick).startsWith("pot:")) pots.push(o);
      });
      /** ¿Se ve el agujero (medio milímetro arriba de la superficie), o lo tapa un pote? */
      const seen = (hole: string) => {
        const p = bb.holeWorld(hole).add(new THREE.Vector3(0, 0.5 * MM, 0));
        ray.set(eye, p.clone().sub(eye).normalize());
        return !ray.intersectObjects(pots, false).some((h) => h.distance < p.distanceTo(eye) - 0.3 * MM);
      };
      const potStrips = new Set(c.parts.filter((p) => p.kind === "pot").flatMap((p) => legHoles(p).map(stripName)));
      // las patas de las piezas (menos los potes) y las puntas de los puentes que no van a la tira de una pata de pote
      for (const p of c.parts) if (p.kind !== "pot") for (const h of legHoles(p)) if (!seen(h)) hidden.push(`${c.id} ${p.id} ${h}`);
      for (const j of c.jumpers) for (const h of [j.a, j.b]) if (!potStrips.has(stripName(h)) && !seen(h)) hidden.push(`${c.id} ${j.id} ${h}`);
      // las tiras de las patas quedan detrás de la carcasa: cada pata que se usa sale por puentes puestos a una tira que se ve
      const used = [...c.parts.flatMap((p) => legHoles(p)), ...c.jumpers.flatMap((j) => [j.a, j.b])].map(stripName);
      for (const p of c.parts) {
        if (p.kind !== "pot") continue;
        for (const leg of legHoles(p)) {
          const strip = stripName(leg);
          if (used.filter((x) => x === strip).length < 2) continue; // pata suelta
          const reach = new Set([strip]);
          for (let grew = true; grew; ) {
            grew = false;
            for (const j of c.jumpers) {
              if (j.present === false) continue;
              const [sa, sb] = [stripName(j.a), stripName(j.b)];
              if (reach.has(sa) !== reach.has(sb)) {
                reach.add(sa).add(sb);
                grew = true;
              }
            }
          }
          if ([...reach].every((x) => potStrips.has(x))) hidden.push(`${c.id} ${p.id} ${leg}: la tira no sale de atrás de la carcasa`);
        }
      }
    }
    expect(hidden).toEqual([]);
  });

  it("el eje gira sobre su propio eje: con el cursor hacia b, en sentido horario visto de frente", () => {
    let fc = emptyFree(1);
    fc = addPart(fc, defaultPart(fc, "pot", ["14j", "16j", "18j"]));
    const bench = new Bench();
    bench.loadCircuit(fc.def);
    const bb = new Breadboard3D();
    bb.build(bench.circuit, bench);
    bench.setPot("P1", 1);
    bb.syncPot(bench.pots.get("P1")!);
    const shaft = bb.group.getObjectByName("shaft")!;
    expect(shaft.rotation.z).toBeCloseTo(potKnobAngle(1), 9);
    expect(shaft.rotation.z).toBeLessThan(0); // alrededor de +Z (hacia quien mira de frente): negativo es horario
    expect(shaft.rotation.x).toBe(0);
    expect(shaft.rotation.y).toBe(0);
  });
});

describe("Potes: cuándo se rearman", () => {
  beforeAll(stubCanvas);
  afterAll(() => vi.unstubAllGlobals());

  it("syncPot reusa la malla si no cambió nada y la rearma si cambia el valor", () => {
    const bench = new Bench();
    bench.loadCircuit("pote");
    const bb = new Breadboard3D();
    bb.build(bench.circuit, bench);
    let group!: THREE.Object3D;
    // el grupo de la pieza es el primero con ese id en el recorrido (sus hijos lo heredan)
    bb.group.traverse((o) => {
      if (o.userData.pick === "pot:P1") group ??= o;
    });
    const part = bench.pots.get("P1")!;
    const first = group.children[0];
    bb.syncPot(part);
    expect(group.children[0]).toBe(first);
    part.nominal *= 2;
    bb.syncPot(part);
    expect(group.children[0]).not.toBe(first);
  });
});
