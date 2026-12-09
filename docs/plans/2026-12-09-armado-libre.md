# Armado libre (v0.6.0): plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** armar circuitos propios en el protoboard con una bandeja 3D, compartirlos como prácticos en un link, y sumar el «Dar vuelta» del TO-92.

**Architecture:** todo circuito libre es un `CircuitDef` con una semilla propia y un número de muestra por pieza. Lo editan funciones puras de `src/sim/freebuild.ts`, cada una devuelve un circuito nuevo, así deshacer es una pila. `Bench.editCircuit()` aplica los cambios sin reiniciar la mesa, y `src/sim/share.ts` codifica el circuito en el link: JSON v1 comprimido con `deflate-raw`, en base64url. En la interfaz, `src/editor.ts` maneja qué hay en la mano y los clics, `src/scene/tray3d.ts` dibuja la bandeja y `main.ts` y `panel.ts` conectan todo.

**Tech Stack:** TypeScript, three.js, Vite, vitest, pnpm. `CompressionStream`/`DecompressionStream` nativos: andan en Node 24, el de los tests.

**Spec:** `docs/specs/2026-12-09-armado-libre-design.md`. Leelo antes de cada tarea: este plan dice qué y dónde, el spec dice por qué.

## Global Constraints

- Usar pnpm, nunca npm. Antes de cada commit: `pnpm typecheck` y `pnpm test` limpios.
- Toda física nueva o cambiada lleva tests en `src/sim/*.test.ts`, contra soluciones independientes.
- Textos de la app en español rioplatense (voseo), con coma decimal (`formatSI`, `formatFreq`, `formatCap`).
- No alocar por cuadro en el bucle ni en la simulación. Reconstruir el protoboard al editar es aceptable (una vez por edición).
- Repo en LF: después de escribir con Python, `tr -cd '\r' < archivo | wc -c` tiene que dar 0. Los scripts de Python abren con `open(p, "w", encoding="utf-8", newline="\n")`.
- `SAMPLE_ORDER`, el orden de `CIRCUITS` y el sorteo secuencial de los circuitos guía no se tocan: de ellos dependen los links `?ejercicio=`.
- Límites del link: título hasta **80** caracteres; consignas hasta **2000** en total (las más largas de los guías tienen ~1340, así que una copia entra). Hasta **60** piezas y puentes. Ids con `^[A-Za-z][A-Za-z0-9]{0,5}$`.
- Un agujero por pata, punta de puente o pinza del generador. Las puntas del multímetro y del osciloscopio no ocupan agujeros.
- Lo que viene en un link es entrada no confiable: se valida al decodificar y se escapa siempre al meterlo en el HTML.
- En el teléfono (`IS_TOUCH`) no se arma: no hay bandeja ni sección «Armado», y `?armado=` abre como práctico.
- Referencia de FPS en el Moto G32: ~35 en la vista general y ~53–55 en la del osciloscopio. No pueden bajar.
- Commits en español: título corto y bullets con el qué y el porqué. Terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Ramas: la Tarea 1 va a `main` (está completa por sí sola). Las Tareas 2 a 9 van en la rama `armado-libre`, que se sube a origin como respaldo y se mergea a `main` al final de la Tarea 9. El release, el clip y el post en X **no** son parte de este plan: llevan confirmación explícita del usuario.
- Cada cambio visual se verifica en Chrome (`pnpm dev`, http://127.0.0.1:5173/) antes de darlo por terminado.

## Review Focus

1. **Editar con la simulación andando** (fuente encendida, generador con OUTPUT, capacitores cargados): no puede aparecer NaN, la simulación no se puede trabar y los instrumentos siguen leyendo. Test en la Tarea 3.
2. **Links cortados o ensuciados** por apps de mensajería (truncados, con un `.` o `)` pegado al final, partidos en dos): tienen que dar un aviso claro y abrir la mesa por defecto, nunca una página rota. Tests en la Tarea 4.
3. **Texto hostil o con Unicode** en el título y las consignas (`<script>`, `&`, emojis, tildes, saltos de línea): tiene que ida y vuelta exacto y mostrarse escapado. Tests en las Tareas 4 y 5.
4. **Parámetros de la URL combinados** (`?practico=` junto con `?ejercicio=`, o `?armado=` en el teléfono): precedencia definida y sin estados mezclados. Test en la Tarea 4.
5. **Ids que chocan** en una copia de un guía (`RC`, `RB`, `LED1`, `JL`) al agregar piezas: los ids automáticos los saltean. Test en la Tarea 2.

---

### Task 1: «Dar vuelta» del TO-92 y cambio de tipo que conserva la orientación

**Files:**
- Modify: `src/sim/bjt.ts` (`BjtPart`)
- Modify: `src/sim/bench.ts` (`setBjt`, `build`, `bjtReadingsFrom`; métodos nuevos)
- Modify: `src/sim/circuits.ts` (helper nuevo; tareas de «llave» y «emisor»)
- Modify: `src/sim/exercise.ts` (`bjtPoint`, diagnósticos cerca de la línea 1657)
- Modify: `src/scene/breadboard3d.ts` (`addBjt`, `makeBjtMeshes`, `bjtKey`, `bjtHoles`, `bjtCenterWorld`)
- Modify: `src/ui/panel.ts` (`PanelActions`, `renderBjts`)
- Modify: `src/main.ts` (acciones `setBjt` y `flipBjt`, cartel `bjt:`)
- Test: `src/sim/transistors.test.ts`

**Interfaces:**
- Produces:
  - `BjtPart.reversed: boolean` y `BjtPart.flip(): void`. `renew()` no cambia la orientación.
  - `Bench.bjtHoles(def: BjtDef): { c: string; b: string; e: string }`: con `reversed`, C y E van intercambiados.
  - `Bench.flipBjt(id: string): void`.
  - `flatFaceFront(pinout: readonly BjtPin[], holes: { c: string; b: string; e: string }): boolean` en `circuits.ts`: verdadero si la columna de la pata `pinout[0]` es menor que la de `pinout[2]`.
  - `PanelActions.flipBjt(id: string): void`.

- [ ] **Step 1: Escribir los tests que fallan** (`describe("Dar vuelta el TO-92")` en `transistors.test.ts`, con los helpers `load`, `op` y `vab` del archivo):
  - `it("dado vuelta, el BC547B de «llave» da lo mismo que el netlist con C y E intercambiados a mano")`:
    - `b = load("llave")`, `b.flipBjt("Q1")`.
    - Referencia: `b2` con un clon de `llave` cuyo Q1 tiene `legs: { c: "15f", b: "14f", e: "13f" }`, con la misma semilla.
    - La tensión de cada tira 12–18 (filas a y f) respecto de `RB-:2` coincide a 1e-6 V. La corriente de LED1 (`truth().diodes`) coincide a 1e-9 A.
  - `it("dado vuelta en «llave», el LED conduce ≈ βR·Ib (activa inversa)")`:
    - `|I_LED|` dentro de ±25 % de `BJT_MODELS.BC547B.spice.br * |sol.ibQ("Q1")|`.
    - `|I_LED|` menor que 0,4 × la corriente con Q1 al derecho (≈ 9,5 mA).
  - `it("cambiar BC547B por 2N2222A conserva la orientación física: C y E cambian de tira")`:
    - Después de `setBjt("Q1", "2N2222A")`, `bjtHoles` da `{ c: "15f", b: "14f", e: "13f" }`.
    - `flatFaceFront(BJT_MODELS["2N2222A"].pinout, holes)` es `true`.
    - Al volver a BC547B da `{ c: "13f", b: "14f", e: "15f" }`.
  - `it("dar vuelta dos veces vuelve al original, y reemplazar no cambia la orientación")`: `flipBjt`, `setBjt("Q1")`, y `reversed` sigue en `true`.

- [ ] **Step 2: Correr y ver que fallan.** `pnpm test src/sim/transistors.test.ts`. Esperado: FAIL, `flipBjt is not a function`.

- [ ] **Step 3: Implementar**
  - **`BjtPart`**: `reversed` y `flip()`, como en `DiodePart`.
  - **`Bench.setBjt(id, type)`**: si `BJT_MODELS[old].pinout[0] !== BJT_MODELS[type].pinout[0]`, invierte `reversed` antes de `renew`.
  - **Usos de `bjtHoles`**: `build()`, `bjtReadingsFrom()` y `bjtPoint()` de `exercise.ts` pasan por `bjtHoles`. `twin()` **no** copia `reversed`, igual que con los diodos.
  - **Diagnóstico**: en `exercise.ts`, al lado del de diodos, `${q.id} está dado vuelta: C y E quedaron cambiados de tira.`
  - **3D**: `breadboard3d.ts` guarda la parte en `bjtObjs` y arma la cápsula con los agujeros efectivos, que salen de los `legs` más `part.reversed`. `bjtKey` incluye `reversed`. `bjtHoles(id)` devuelve los agujeros efectivos. `to92Frame` ya gira la cara plana sola.
  - **Panel**: `renderBjts` muestra los agujeros de `bench.bjtHoles(q)` y suma un botón `data-flip` «Dar vuelta» en las dos variantes, tapada y a la vista, como los diodos.
  - **`main.ts`**:
    - Acción `flipBjt`: `bench.flipBjt`, `refreshDmm`, `audio.click`. Aviso: `${id} dado vuelta: la cara plana quedó ${front ? "hacia vos" : "para atrás"}. Ahora C está en ${c}, B en ${b} y E en ${e}.`
    - Aviso de `setBjt`: `${id} cambiado por un ${type} en los mismos agujeros, con la cara plana para el mismo lado. Su pinout es ${order}: ahora C está en ${c} y E en ${e}.`
    - Cartel `bjt:`: agrega `cara plana ${front ? "hacia vos" : "para atrás"}` y, con `reversed`, `· <b>dado vuelta</b>`.
  - **Textos de `circuits.ts`**:
    - Tarea 6 de «llave»: `Cambiá el transistor por un 2N2222A en el panel. Queda en los mismos agujeros y con la cara plana para el mismo lado, pero su pinout es E-B-C: el colector quedó en la tira 15 y el emisor en la 13. El LED brilla mucho menos (≈ X mA): el transistor trabaja en activa inversa, con un β de ≈ 6. Dalo vuelta (botón «Dar vuelta»): con la cara plana para atrás, el colector vuelve a la tira 13 y el LED prende como antes.` La X sale de la corriente que mida el test con el 2N2222A, formateada con coma decimal.
    - En la tarea 3 de «emisor», cambiar `o con un 2N2222A.` por `o con un 2N2222A, si después de cambiarlo lo das vuelta para que el colector siga en la tira 14.`

- [ ] **Step 4: Correr y ver que pasan.** `pnpm test`, todo en verde (incluidos `exercise*.test.ts`). `pnpm typecheck` limpio.

- [ ] **Step 5: Verificar en Chrome**, en el circuito «llave» con la fuente encendida:
  - «Dar vuelta»: el TO-92 gira 180° y el LED baja de brillo.
  - Cambiar a 2N2222A: la cara plana no se mueve y el LED baja de brillo. «Dar vuelta»: vuelve a prender.
  - El cartel y el aviso dicen lo esperado.

- [ ] **Step 6: Commit en `main` y push.** Título: `«Dar vuelta» del TO-92 y cambio de tipo que respeta la orientación`.

---

### Task 2: Modelo de edición del armado libre (`src/sim/freebuild.ts`)

**Files:**
- Modify: `src/sim/circuits.ts`:
  - `sample?: number` en `ResistorDef`, `DiodeDef`, `CapacitorDef`, `BjtDef` y `PotDef`;
  - `seed?: number` en `CircuitDef` (doc: «Circuito libre: semilla del sorteo por pieza»);
  - `pos?` y `neg?` opcionales en `GenDef`;
  - `"Armado libre"` en `CircuitGroup`.
- Create: `src/sim/freebuild.ts`
- Test: `src/sim/freebuild.test.ts`

**Interfaces:**
- Consumes: `Bench.bjtHoles`, `Bench.diodeHoles` y `Bench.capHoles` (Tarea 1 y existentes).
- Produces (todas puras; las que editan devuelven un `FreeCircuit` nuevo y no mutan el de entrada):
  - **Tipos:**
    - `type TrayBin = "resistor" | "led" | "diode" | "capacitor" | "bjt" | "pot" | "jumper"`.
    - `interface FreeCircuit { def: CircuitDef; nextSample: number; hidden: boolean }`. `def.name` es el título, `def.tasks` las consignas y `def.seed` la semilla. `def.gen` está siempre presente, aunque no tenga pinzas.
    - `type PartValue = { nominal?: number; tolerance?: 0.05 | 0.01; power?: PowerRating; type?: DiodeType | BjtType; pos?: number }`.
  - **Constantes:**
    - `FREE_ID = "libre"` y `SHARED_ID = "practico"`;
    - `LIMITS = { title: 80, tasks: 2000, items: 60, span: 10 } as const`;
    - `ID_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/`.
  - **Geometría:**
    - `holePitch(hole: string): { x: number; y: number }`, en pasos de 2,54 mm. x es la columna. y vale a=0, b=1, c=2, d=3, e=4, f=7, g=8, h=9, i=10, j=11, RT−=−3,5, RT+=−2,5, RB−=13,5 y RB+=14,5.
    - `footprint(p: PartDef): string[]`: las patas y, en el pote, los 3 × 3 agujeros de las tres filas anteriores en el orden a–j, en sus tres columnas. Con patas en f, son e, d y c.
    - `occupancy(def: CircuitDef): Map<string, string>`: agujero → id del dueño. Las pinzas del generador son `"gen+"` y `"gen-"`.
    - `overlaps(def: CircuitDef): string[]`: agujeros usados dos veces.
    - `threeLegHoles(first: string): [string, string, string] | null`: misma fila, columnas `c`, `c+1` y `c+2`. Da `null` en los rieles o si se sale de la columna 30.
  - **Validación:** `checkPlacement(def: CircuitDef, holes: string[], ignore?: string): string | null` devuelve `null` si se puede, o uno de estos mensajes:
    - `Fuera del protoboard.`
    - `El agujero ${h} ya está ocupado por ${owner}.`
    - `Las dos patas no pueden ir en el mismo agujero.`
    - `Demasiado largo: las patas no llegan (máx. 10 agujeros).`
    - `Llegaste al máximo de 60 piezas y puentes.`
  - **Edición:**
    - `emptyFree(seed: number): FreeCircuit`:
      - id `FREE_ID`, nombre «Mi circuito», grupo «Armado libre», `vset: 5`, `iset: 0.1`;
      - `gen: { wave: "sine", freq: 1000, vpp: 1, offset: 0 }`;
      - sin piezas ni puentes, `tasks: []`, `nextSample: 1`, `hidden: false`.
    - `nextId(def: CircuitDef, prefix: string): string`: el primer `prefix + n` (n ≥ 1) que no use ninguna pieza ni puente.
    - `defaultPart(fc: FreeCircuit, bin: Exclude<TrayBin, "jumper">, holes: string[]): PartDef`. Los valores por defecto son la tabla del spec; los prefijos, R, LED, D, C, Q y P; `sample = fc.nextSample`.
    - `addPart(fc, part): FreeCircuit` y `addJumper(fc, a, b): FreeCircuit` tiran `Error(mensaje de checkPlacement)` si no se puede.
    - `removeItem(fc, id)`, `flipPart(fc, id)` y `replacePart(fc, id)`. `replacePart` le da `sample = nextSample` y suma 1.
    - `flipPart` intercambia a↔k en el diodo, a↔b en el capacitor (solo si `kindOf(nominal) === "electrolitico"`) y c↔e en el TO-92.
    - `setPartValue(fc, id, v: PartValue)` conserva `sample`. Si un TO-92 pasa a un tipo con otra `pinout[0]`, intercambia c↔e.
    - `setGenClip(fc, which: "pos" | "neg", hole: string | null)` y `setMeta(fc, m: { title?: string; tasks?: string[]; hidden?: boolean })`.
  - **Puentes:**
    - `jumperColor(def, a, b): string`: `WIRE.red` si un extremo está en RT+ o RB+; si no, `WIRE.black` si está en RT− o RB−; si no, alterna `[yellow, green, blue, orange]` según cuántos puentes sin riel hay.
    - `jumperArc(a: string, b: string): number`, en mm: determinística y creciente con el largo. La fórmula es del builder.
  - **Pistas:** `floatingRails(def): RailName[]` y `shortedParts(def): string[]` (ver la sección Pistas del spec).
  - **Copias:**
    - `freeFromGuided(b: Bench, seed: number): FreeCircuit`: copia `b.circuit` con los valores y tipos actuales. Pasa la orientación a las patas (`diodeHoles`, `capHoles`, `bjtHoles`), asigna `sample` de 1 a n y `present` de `b.jumperPresent`. El título es `Copia de «${name}»` y las consignas, `tasks`. Toma el generador y el osciloscopio de `snapshot` (abajo).
    - `copyOfShared(fc: FreeCircuit, seed: number): FreeCircuit`: si `fc.hidden`, usa la `seed` nueva y deja `hidden: false`; si no, conserva todo. En los dos casos el id es `FREE_ID`.
    - `snapshot(b: Bench, fc: FreeCircuit): FreeCircuit` vuelca el estado de la mesa:
      - `vset` e `iset`;
      - del generador, `wave`, `freq`, `vpp` y `offset` (las pinzas quedan como están en `fc`);
      - el `ScopeDef` completo, desde `b.probes` (solo agujeros) y `b.scope`;
      - `present` de los puentes y `pos` de los potes.

- [ ] **Step 1: Escribir los tests que fallan** (`freebuild.test.ts`):
  - `it("ningún circuito guía usa un agujero dos veces, contando la huella del pote")`: `overlaps(c)` vacío para cada uno de `CIRCUITS`.
  - `it("pote con patas en 14f–16f: ocupa además e, d y c de las columnas 14 a 16")`: 12 agujeros, incluidos `14c` y `16e`.
  - `it("checkPlacement da el mensaje exacto")`, con un caso por cada mensaje.
  - `it("threeLegHoles")`: `"14f"` da `["14f", "15f", "16f"]`; `"29c"`, `"RT+:5"` y `"RB-:7"` dan `null`.
  - `it("ids automáticos: saltean los de una copia de «llave» (RC, RB, LED1, J1–J4)")`: en la copia, un resistor nuevo es `R1`, un LED `LED2`, un puente `J5` y un TO-92 `Q2`. *(Review Focus 5)*
  - `it("color de los puentes")`: a RT+ rojo, a RB− negro; el primer puente sin riel amarillo, el segundo verde.
  - `it("flipPart intercambia a/k, a/b solo en el electrolítico y c/e")`.
  - `it("setPartValue de BC547B a 2N2222A intercambia C y E en las patas; replacePart da sample nuevo; setPartValue lo conserva")`.
  - `it("removeItem libera los agujeros")`.
  - `it("floatingRails: una pata en RT− sin puente a RB− lo marca; con el puente RT−→RB−, no")`. Caso aparte: un circuito que no toca RB+ no lo marca.
  - `it("shortedParts: R1 en 14a–14c está en corto; en 14d–14g, no")`.
  - `it("copia de «llave» con Q1 dado vuelta y LED1 verde")`: las patas de Q1 son `{ c: "15f", b: "14f", e: "13f" }`, LED1 es `led-verde`, los `sample` van de 1 a n, el título es `Copia de «Transistor como llave de un LED»` y `overlaps` queda vacío.
  - `it("copyOfShared: sin tapar conserva seed y samples; tapado cambia la seed y destapa")`.
  - `it("las copias de todos los guías entran en LIMITS")`: título ≤ 80, consignas ≤ 2000, ítems ≤ 60.

- [ ] **Step 2: Correr y ver que fallan.** `pnpm test src/sim/freebuild.test.ts`. Esperado: FAIL, el módulo no existe.

- [ ] **Step 3: Implementar `freebuild.ts` y los cambios de tipos en `circuits.ts`.** Al volverse opcionales `pos` y `neg` de `GenDef`, el typecheck marca los usos en `bench.ts` y en `main.ts`. Por ahora alcanza con guardas `if (g.pos)` y `if (g.neg)`: la lógica de una sola pinza llega en la Tarea 3.

- [ ] **Step 4: Correr.** `pnpm test` y `pnpm typecheck` en verde.

- [ ] **Step 5: Commit.** Crear la rama `armado-libre` y commitear ahí. Título: `Modelo de edición del armado libre`.

---

### Task 3: `Bench` con sorteo por pieza y edición sin reiniciar

**Files:**
- Modify: `src/sim/bench.ts`
- Test: `src/sim/freebench.test.ts`

**Interfaces:**
- Consumes: `FreeCircuit`, `emptyFree`, `addPart`, `defaultPart`, `setPartValue`, `removeItem` y `setGenClip` (Tarea 2).
- Produces:
  - `partKey(p: PartDef): string`, exportada: `${kind}|${id}|${sample ?? 0}|${valor}`. El valor es nominal, tolerancia y potencia en el resistor; el tipo en el diodo y el TO-92; `nominal` en el capacitor y el pote.
  - `loadCircuit(def)`: si `def.seed !== undefined`, cada pieza sale de `new Rng(hashSeed(`${p.id}:${p.sample ?? 0}`, def.seed))`. Si no, el sorteo secuencial de hoy, sin cambios. `samplePart(p, rng)` recibe el generador.
  - `editCircuit(def: CircuitDef): void`. Conserva los objetos cuya `partKey` no cambió. Las piezas que salen van a un caché privado `retired: Map<string, Part>`, por `partKey`, de donde se reusan si vuelven (mover o deshacer conservan temperatura y estado). El caché se vacía en `loadCircuit`. Crea las piezas nuevas con el sorteo por pieza y borra su `guess` y su `capState`. Mantiene `jumperPresent` de los ids existentes; los nuevos toman `present ?? true`. Pone `lastSig = ""`. **No** toca la fuente, el generador, el osciloscopio, el multímetro ni las puntas.
  - `build()` con una sola pinza: `lead:gen-` solo si `g.neg` y `lead:gen+` solo si `g.pos`. `groundLoop()` da `false` sin `g.neg`.

- [ ] **Step 1: Escribir los tests que fallan** (`freebench.test.ts`, con `b.scope.running = false` en los que simulan mucho tiempo):
  - `it("valores fijos de la v1 del sorteo por pieza (no cambiar nunca)")`: con `seed = 20261209` y `sample` 1 a 5, el r25 de un R1 de 1 kΩ, el `vfOffset` de un D1 1N4007, los `farads` de un C1 de 100 nF, el `betaScale` de un Q1 BC547B y el r25 de un P1 de 10 kΩ. Cada uno con `toBeCloseTo(valor, 12)`: el valor sale de la primera corrida y queda escrito en el test, con un comentario de que cambiarlo rompe los links compartidos.
  - `it("agregar o quitar otras piezas no cambia los valores reales de R1, y otro Bench con el mismo def da lo mismo")`.
  - `it("editCircuit no toca la fuente, las puntas ni las piezas sin cambios")`. Antes de editar: `psu.output = true`, `vset 7`, la punta roja en `14d` y R1 con `tempC = 60`. Después de agregar R2: lo mismo, y `parts.get("R1")` es el mismo objeto (`toBe`).
  - `it("mover una pieza conserva su objeto aunque salga un momento del circuito")`: sacar R1 con `editCircuit` y volver a ponerlo en otros agujeros da el mismo objeto.
  - `it("cambiar el valor conserva el sample y da lo mismo que un Bench nuevo con ese def")`.
  - `it("editar con la fuente y el generador andando no da NaN")`. *(Review Focus 1)*
    - Circuito RC libre: R1 en 8d–14d, C1 en 14e–14f, puente 14j–RB−:14, pinzas en 8b y RB−:28.
    - Fuente y OUTPUT encendidos; `step(0.02)` 10 veces.
    - `editCircuit` agrega R2 y mueve C1; otras 10 veces `step(0.02)`.
    - `truth()` da todo finito, `scope.push` no recibe NaN (`bench.sampler`) y `dmm.display` no es NaN.
  - `it("con una sola pinza del generador la simulación anda y groundLoop da false sin pinza negra")`.

- [ ] **Step 2: Correr y ver que fallan.** `pnpm test src/sim/freebench.test.ts`.

- [ ] **Step 3: Implementar en `bench.ts`.** `editCircuit` recorre `def.parts` una vez y no corre por cuadro.

- [ ] **Step 4: Correr.** `pnpm test` (los ejercicios y los guías tienen que seguir dando los mismos valores) y `pnpm typecheck`.

- [ ] **Step 5: Commit.** Título: `Banco con sorteo por pieza y edición sin reiniciar la mesa`.

---

### Task 4: El link (`src/sim/share.ts`)

**Files:**
- Modify: `src/sim/freebuild.ts` (agregar `validateFree`)
- Create: `src/sim/share.ts`
- Create: `src/sim/share.fixtures.ts` (links v1 guardados)
- Test: `src/sim/share.test.ts`

**Interfaces:**
- Consumes: `FreeCircuit`, `LIMITS`, `ID_RE`, `checkPlacement`, `overlaps` y `freeFromGuided` (Tarea 2).
- Produces:
  - `validateFree(fc: FreeCircuit): string | null`, en `freebuild.ts`. Exige:
    - agujeros `isValidHole`, sin `overlaps`, ids con `ID_RE` y únicos, y como mucho `LIMITS.items` ítems;
    - título y consignas dentro de `LIMITS`;
    - valores de las listas del panel: `eSeriesValues(10, 1e7)` (con tolerancia relativa de 1e-9), tolerancia en {0,05; 0,01}, potencia en {0,25; 0,5; 1; 2}, `CAP_VALUES`, `POT_VALUES`, `DIODE_TYPES`, `BJT_TYPES`, `WAVES`, `TDIVS` y `VDIVS`;
    - acoplamiento DC, AC o GND, `pos` del pote entre 0 y 1, `vset` entre 0 y 30, `iset` entre 0 y 3, y números finitos.
  - `class ShareError extends Error`. Su mensaje es el del aviso: `El link del práctico está roto o es de una versión más nueva de la mesa.`
  - `encodeCircuit(fc: FreeCircuit): Promise<string>` devuelve `"1." + base64url(deflateRaw(JSON))`, sin relleno `=`.
  - `decodeCircuit(text: string): Promise<FreeCircuit>`. Acepta solo `^1\.[A-Za-z0-9_-]+$`; cualquier otra cosa tira `ShareError`. Después de reconstruir, pasa `validateFree`.
  - `type Startup = { kind: "practico" | "armado"; payload: string } | { kind: "ejercicio"; key: string } | null`.
  - `parseStartup(search: string, touch: boolean): Startup`. Precedencia: `practico` > `armado` > `ejercicio`. Con `touch`, `armado` pasa a `practico`.
- **Esquema JSON v1** (claves cortas; queda fijo para siempre):

  ```
  { s: seed, n: nextSample, t: título, c: [consignas], h: 0|1, v: [vset, iset],
    p: [[tipo, id, sample, [agujeros...], ...valor]],
    j: [[a, b, color, present]],
    g: [pos|"", neg|"", onda, freq, vpp, offset],
    o?: [ch1|"", ch2|"", gnd|"", tdiv, hpos, [vdiv, pos, on, acopl], [vdiv, pos, on, acopl], [src, nivel, flanco]] }
  ```

  - **Tipos de pieza:** `r` (valor `nominal, tolerance, power`), `d` (valor `type`), `c` (valor `nominal`), `q` (valor `type`) y `p` (valor `nominal, pos`).
  - **Agujeros:** en el orden de `LEGS[kind]`.
  - **`color`:** índice en `[red, black, yellow, green, blue, orange, white]` de `WIRE`.
  - **Booleanos:** van como 0/1.

- [ ] **Step 1: Escribir los tests que fallan** (`share.test.ts`):
  - `it("ida y vuelta exacta de la copia de cada circuito guía")`: `toEqual` sobre todo el `FreeCircuit`.
  - `it("los links v1 guardados siguen decodificando igual")`:
    - El link se arma una sola vez con `freeFromGuided` de «emisor» y `seed = 4242`, y queda guardado en `share.fixtures.ts`.
    - Al decodificar: misma semilla, las patas de Q1, el generador a 1 kHz y 0,5 Vpp, las consignas de «emisor».
    - En un `Bench`, los mismos r25 y `betaScale`, escritos en el test.
  - `it("rechaza links rotos")`. *(Review Focus 2)* Cada caso tira `ShareError`:
    - truncado (`slice(0, -12)`), con `.` o `)` pegado al final, partido por la mitad, `""` y `"2.xxx"`;
    - agujero `99z`, dos piezas en el mismo agujero e id `<img`;
    - título de 81 caracteres y consignas de 2001;
    - tipo `BC548`, 61 ítems, R de 1234 Ω y `vset` 31.
  - `it("ida y vuelta de texto con Unicode y caracteres peligrosos")`: título `Medí Vₒ < 5 V & ¿qué? 😀`, consignas `["<script>alert(1)</script>", "línea 2 «con comillas»"]`. *(Review Focus 3)*
  - `it("parseStartup: precedencia y teléfono")`. *(Review Focus 4)*
    - `"?practico=1.a&ejercicio=serie-1"` da `practico`.
    - `"?armado=1.a"` con `touch` da `practico`; sin `touch`, `armado`.
    - `"?ejercicio=serie-4821"` da `ejercicio`; `""` da `null`.
  - `it("la copia de «pasabajos» (las consignas más largas) entra en menos de 3000 caracteres")`.

- [ ] **Step 2: Correr y ver que fallan.** `pnpm test src/sim/share.test.ts`.

- [ ] **Step 3: Implementar `validateFree` y `share.ts`.** Para generar el link de los fixtures, una corrida con `console.log` y después se pega en el archivo (sin dejar el log).

- [ ] **Step 4: Correr.** `pnpm test` y `pnpm typecheck`.

- [ ] **Step 5: Commit.** Título: `Link de prácticos: formato v1 comprimido y validado`.

---

### Task 5: Práctico compartido y valores tapados fuera de los ejercicios

**Files:**
- Create: `src/ui/esc.ts`. Mover ahí `esc` desde `exerciseview.ts`, que pasa a importarlo.
- Test: `src/ui/esc.test.ts`
- Modify: `src/main.ts`, `src/ui/panel.ts`

**Interfaces:**
- Consumes: `decodeCircuit`, `encodeCircuit`, `parseStartup`, `ShareError` (Tarea 4); `freeFromGuided` y `SHARED_ID` (Tarea 2); `Bench.loadCircuit` con semilla (Tarea 3).
- Produces:
  - `esc(s: string): string` y `tasksHtml(tasks: string[]): string`, que da `<li>` escapados.
  - En `main.ts`:
    - `let shared: FreeCircuit | null`;
    - `function valuesHidden(): boolean`, que vale `session !== null || (bench.circuit.id === SHARED_ID && shared?.hidden === true)`. Reemplaza a `session` en todos los usos que solo deciden si se tapan los valores: carteles y `bb.build`;
    - `function openShared(fc: FreeCircuit): void`.
  - En `Panel`:
    - `setShared(info: { title: string; hidden: boolean } | null): void`;
    - el getter `hidden` vale `session !== null || shared?.hidden`;
    - con un práctico cargado, el selector suma la opción `practico` con el título escapado, la descripción es el título más `Práctico compartido. Los valores reales son los mismos para todos los que abren este link.`, y la Guía usa `tasksHtml(c.tasks)`;
    - con los valores tapados no se ofrecen «Ver valores teóricos» ni «Ver valores reales».

- [ ] **Step 1: Escribir los tests que fallan** (`esc.test.ts`): `tasksHtml(["<script>alert(1)</script>", "a & b"])` da `"<li>&lt;script&gt;alert(1)&lt;/script&gt;</li><li>a &amp; b</li>"`. *(Review Focus 3)*

- [ ] **Step 2: Correr y ver que fallan.** `pnpm test src/ui/esc.test.ts`.

- [ ] **Step 3: Implementar.**
  - **Al arrancar**, en lugar del bloque `?ejercicio=`:
    - `parseStartup(location.search, IS_TOUCH)`, salvo con `CAPTURE`;
    - con `practico`, `decodeCircuit(...).then(openShared).catch(() => toast(ShareError.message, "bad"))`;
    - `armado` queda para la Tarea 7; hasta entonces abre como práctico;
    - `ejercicio` sigue como hoy.
  - **`openShared`**: `bench.loadCircuit({ ...fc.def, id: SHARED_ID })`, `rebuildBoard()` con `valuesHidden()`, `panel.setShared(...)`, `panel.render()`. La URL queda con `?practico=` y sin `?ejercicio=`.
  - **Salir del práctico**: al elegir otro circuito, `shared` se conserva en memoria y la opción sigue en el selector.
  - **En desarrollo**, `window.shareCurrent()` hace `encodeCircuit(freeFromGuided(bench, 1234))` y muestra el link `?practico=` en la consola, para probar sin la Tarea 8. Va dentro del bloque `import.meta.env.DEV || CAPTURE` del final de `main.ts`.

- [ ] **Step 4: Correr.** `pnpm test` y `pnpm typecheck`.

- [ ] **Step 5: Verificar en Chrome**:
  - Con `shareCurrent()` desde «llave», abrir el link en otra pestaña. Las piezas y los valores reales tienen que coincidir con los de la mesa original: compararlos con «Ver valores reales».
  - Las consignas aparecen en la Guía. Un link a mano con `<script>` en el título se ve escapado.
  - Con `h: 1` (armado a mano en la consola): hay cinta, los valores no se muestran y no hay corrección.
  - Un link truncado da el aviso y la mesa por defecto.

- [ ] **Step 6: Commit.** Título: `Prácticos compartidos por link, con valores tapados opcionales`.

---

### Task 6: Escena: bandeja, vista «Armado», fantasmas y liberación de memoria

**Files:**
- Modify: `src/scene/util.ts` (`disposeTree`)
- Test: `src/scene/util.test.ts` (crear si no existe)
- Modify: `src/scene/breadboard3d.ts` (`build` y cada `make*Meshes` liberan antes de `clear`; `showGhost`)
- Create: `src/scene/tray3d.ts`
- Modify: `src/scene/world.ts` (vista `armado` al final de `VIEWS`)
- Modify: `src/main.ts`:
  - la bandeja entra en las raíces del `Picker` y en el `ShadowInvalidator`;
  - `buildGenPins` tolera pinzas sin colocar, con una pose de reposo sobre la mesa delante del generador;
  - las teclas 1–6 siguen yendo a las seis vistas de antes;
  - con la bandeja oculta, `skip` descarta los ids `tray:`. El raycaster de three.js también pega en objetos invisibles: así funcionan los `hit` de los puentes.

**Interfaces:**
- Consumes: `TrayBin` y `footprint` (Tarea 2).
- Produces:
  - `disposeTree(obj: THREE.Object3D): void`: libera la geometría, los materiales y su `map` de cada malla, puntos o línea.
  - `class Tray3D { readonly group: THREE.Group; setVisible(v: boolean): void; setHighlight(bin: TrayBin | null): void }`. Cada compartimento lleva el tag `tray:<bin>` y el cuerpo, `tray:body`. Exporta `TRAY_BINS: TrayBin[]` y `TRAY_LABEL: Record<TrayBin, string>`, con las etiquetas en español: «Resistores», «LED», «Diodos», «Capacitores», «Transistores», «Potenciómetros» y «Cables».
  - `Breadboard3D.showGhost(g: { bin: TrayBin; holes: string[]; ok: boolean } | null): void`: una pieza translúcida sobre los agujeros, roja si `!ok`. En las piezas de dos patas y los puentes, `holes` es `[primera pata, agujero bajo el cursor]`. Antes de elegir la primera pata alcanza con `showMarker`, que ya existe.
  - `VIEWS.armado = { name: "Armado", ... }`: encuadra el protoboard y la bandeja. El panel solo muestra su botón en Armado libre (Tarea 8).

- [ ] **Step 1: Escribir el test que falla** (`util.test.ts`): `it("disposeTree libera geometrías, materiales y texturas")`. Arma un grupo con dos mallas, una con una textura en `map`, escucha el evento `dispose` de cada recurso y espera los cinco.

- [ ] **Step 2: Correr y ver que falla.** `pnpm test src/scene/util.test.ts`.

- [ ] **Step 3: Implementar.**
  - La bandeja es un organizador de ~100 × 70 mm a la derecha del protoboard (punto de partida x ≈ 0,04–0,14 m, z ≈ 0,07–0,14 m), lejos de las puntas en reposo y sus cables.
  - Cada compartimento tiene un par de piezas de muestra, que reusan los constructores existentes.
  - Arranca invisible (`setVisible(false)`). Mientras está oculta no suma mallas visibles al cuadro.

- [ ] **Step 4: Correr.** `pnpm test` y `pnpm typecheck`.

- [ ] **Step 5: Verificar en Chrome**, desde la consola de desarrollo, con la bandeja visible y la vista `armado`:
  - las escalas tienen sentido junto al protoboard;
  - no tapa las puntas ni el multímetro;
  - las etiquetas se leen;
  - un fantasma rojo y uno normal se ven bien.

  Cambiar diez veces de circuito y mirar `renderer.info.memory.geometries` en la consola: no tiene que crecer.

- [ ] **Step 6: Commit.** Título: `Bandeja de piezas, vista Armado y fantasmas en el protoboard`.

---

### Task 7: Editor y modo Armado libre (`src/editor.ts`)

**Files:**
- Create: `src/editor.ts`
- Modify: `src/ui/panel.ts` (grupo «Armado libre» del selector y botón «Editar una copia»)
- Modify: `src/main.ts`:
  - el estado `free: FreeCircuit | null`;
  - la entrada al modo: la opción `libre` del selector y «Editar una copia»;
  - los clics y carteles del `Picker` pasan por el editor en Armado libre;
  - las teclas `Supr`, `Ctrl+Z` y `Esc`;
  - las acciones de valor y tipo de las piezas pasan por el editor en Armado libre;
  - la URL `?armado=`.

**Interfaces:**
- Consumes: todo lo de `freebuild.ts` (Tarea 2), `Bench.editCircuit` (Tarea 3), `encodeCircuit` (Tarea 4), `Tray3D`, `showGhost` y `VIEWS.armado` (Tarea 6).
- Produces:

  ```ts
  export type Hold =
    | { kind: "bin"; bin: TrayBin; first: string | null }
    | { kind: "move"; id: string; before: FreeCircuit; first: string | null }
    | { kind: "gen"; which: "pos" | "neg"; before: FreeCircuit };
  export interface EditorHost {
    bench: Bench; bb: Breadboard3D; tray: Tray3D;
    toast(html: string, kind?: "info" | "bad" | "ok"): void;
    /** Se llama después de cada edición aplicada (main reconstruye, re-renderiza y sincroniza la URL). */
    changed(fc: FreeCircuit): void;
    hidden(): boolean;
  }
  // en panel.ts: `PanelActions.copyToFree(): void` y
  // `Panel.setFree(info: FreeInfo | null)`, con
  // `FreeInfo = { title: string; tasks: string[]; hidden: boolean; shareUrl: string; editUrl: string }`.
  // Esta tarea usa solo `title` (para la opción del selector); la Tarea 8 dibuja la sección con el resto.
  export class Editor {
    fc: FreeCircuit | null; hold: Hold | null;
    constructor(host: EditorHost);
    get active(): boolean;
    start(fc: FreeCircuit): void;   // loadCircuit completo, bandeja visible, cámara a VIEWS.armado
    stop(): void;                   // bandeja oculta; fc se conserva
    apply(next: FreeCircuit): void; // apila deshacer (máx. 50), editCircuit, bb.build, host.changed
    undo(): void;
    pickBin(bin: TrayBin): void;
    pickPlaced(id: string): void;   // pieza, puente o "gen+"/"gen-" a la mano
    pickGen(which: "pos" | "neg"): void;
    hover(hole: string | null): void;
    click(hole: string | null): void;
    cancel(): void;                 // Esc: "move"/"gen" vuelven a `before`; "bin" suelta
    discard(): void;                // Supr o clic en la bandeja
    label(hole: string | null): string;
    setValue(id: string, v: PartValue): void;
    replace(id: string): void;
    flip(id: string): void;
    remove(id: string): void;
  }
  ```

- [ ] **Step 1: Implementar `Editor`.**
  - **Comportamiento del clic** (spec, sección Colocar, mover y quitar):
    - Piezas de dos patas: un clic por pata; para el diodo y el LED, el primero es el ánodo.
    - TO-92 y pote: `threeLegHoles` sobre el agujero clicado.
    - Puentes: un clic en cada punta.
    - Si `checkPlacement` falla, aviso con su mensaje y la pieza sigue en la mano.
  - **Mover**: al tomar una pieza colocada, sale del circuito con `editCircuit` y no apila deshacer. Al soltarla se apila el `before`.
  - **Cartel**: `label()` dice qué hacer, por ejemplo `Clic: ánodo de LED1 · Esc cancela · Supr descarta`, con el agujero en el formato de `holeLabel`.

- [ ] **Step 2: Conectar en `main.ts`.**
  - **Selector**: el grupo «Armado libre» tiene la opción `libre`: «Mi circuito» si `free` existe; si no, «Protoboard vacío», que crea `emptyFree(random)`.
  - **«Editar una copia»**: botón en la sección de circuito del panel, oculto con `IS_TOUCH`. En un guía usa `freeFromGuided`; en un práctico, `copyOfShared`. El aviso dice si los valores reales cambiaron.
  - **Picker en Armado libre**:
    - un clic sobre `tray:<bin>` hace `pickBin`;
    - un clic sobre `resistor:`, `diode:`, `cap:`, `bjt:`, `pot:` o `jumper:` hace `pickPlaced`;
    - con algo en la mano, el agujero bajo el cursor (`holeUnderRay` o `targetFromPick`) va a `hover` y a `click`;
    - un clic en `tray:*` con algo en la mano hace `discard`.
  - **Puntas**: siguen andando como hoy. Si se toma una punta, el editor suelta lo que tenga (`cancel`).
  - **Teclado**: `Esc` hace `editor.cancel()`; `Delete`/`Supr` hace `discard()`; `Ctrl+Z` hace `undo()`.
  - **Acciones del panel en Armado libre**: `setResistor`, `setDiode`, `setCap`, `setBjt` y `setPotNominal` van a `editor.setValue`; los reemplazos, a `editor.replace`; `flipDiode`, `flipCap` y `flipBjt`, a `editor.flip`. `setPot` sigue directo a `bench.setPot`: la posición se toma en `snapshot`.
  - **URL**: `host.changed` reprograma, con unos 300 ms de espera, `encodeCircuit(snapshot(bench, fc))` y `history.replaceState(?armado=...)`. Al arrancar, `parseStartup` con `armado` hace `editor.start(fc)`; en el teléfono ya llega como `practico`.

- [ ] **Step 3: Correr.** `pnpm test` y `pnpm typecheck`.

- [ ] **Step 4: Verificar en Chrome** desde el protoboard vacío:
  - Armar el circuito del LED: R 330 Ω, LED rojo y puentes a RT+ y RB−. Encender la fuente: el LED prende.
  - Mover el LED a otra tira con la fuente encendida: sigue andando cuando se lo vuelve a conectar.
  - Dar vuelta el LED: se apaga. Ctrl+Z: vuelve.
  - Poner un TO-92 y un pote, y probar los rechazos: agujero ocupado, fuera del protoboard, largo excesivo.
  - Colocar las dos pinzas del generador y ver la señal con el osciloscopio.
  - Recargar la página: el circuito sigue (`?armado=`).
  - «Editar una copia» de «emisor»: anda igual que el guía.

- [ ] **Step 5: Commit.** Título: `Editor del armado libre: bandeja, piezas, puentes y deshacer`.

---

### Task 8: Panel «Armado», compartir y pistas

**Files:**
- Modify: `src/ui/panel.ts`:
  - la sección «Armado»;
  - los botones «Quitar»;
  - la sección del generador en Armado libre, con «Tomar pinza roja» y «Tomar pinza negra»;
  - el botón de la vista Armado, solo en Armado libre;
  - las tarjetas del cuaderno que dependen de `analysis`, que no aparecen en los circuitos libres.
- Modify: `src/main.ts` (acciones nuevas, pistas en `computeHint`)

**Interfaces:**
- Consumes: `Editor` (Tarea 7); `setMeta`, `snapshot`, `floatingRails` y `shortedParts` (Tarea 2); `encodeCircuit` (Tarea 4).
- Produces:
  - `PanelActions`:
    - `setFreeMeta(m: { title?: string; tasks?: string[]; hidden?: boolean }): void`;
    - `shareFree(): void` (genera los dos links y copia el de compartir con `shareText`);
    - `undoFree()` y `clearFree()`;
    - `removePart(id: string)` y `pickGenClip(which: "pos" | "neg")`.
  - La sección «Armado» se dibuja a partir de `Panel.setFree(info: FreeInfo | null)` (definido en la Tarea 7), que ahora usa todos los campos.

- [ ] **Step 1: Implementar la sección «Armado»** (solo con `setFree` distinto de `null`, arriba de «Componentes»):
  - **Campos**: título (`maxlength=80`), consignas (`textarea`, una por línea, `maxlength=2000`) y la casilla «Tapar los valores al compartir».
  - **Botones**: «Compartir», «Deshacer» y «Vaciar el protoboard». Vaciar se puede deshacer.
  - **Links**: el link para compartir, en un campo de solo lectura, con «Copiar» y «Abrir en otra pestaña». Debajo, el link para seguir editando, con la nota del spec: `Guardalo para corregir el práctico más adelante con los mismos valores; no se lo pases a los alumnos si tapaste los valores.`
  - **Ayuda**: una línea con los controles: `Tomá una pieza de la bandeja y clavala pata por pata · ${TAP} sobre una pieza para moverla · Esc cancela · Supr descarta · Ctrl+Z deshace`.
  - **Convenciones**: los textos se escapan con `esc`. Los botones siguen las de `a11y.ts`.

- [ ] **Step 2: Implementar las pistas.** En `computeHint`, solo con `editor.active`, después de la de «sosteniendo»:
  - **riel suelto**: `RT− no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente.` (o el mismo texto con RB+ y RT+);
  - **pieza en corto**: `Las dos patas de ${id} están en la tira ${tira}: las une el protoboard y ${id} queda en corto.`;
  - en un práctico compartido no aparecen.

- [ ] **Step 3: Correr.** `pnpm test` y `pnpm typecheck`.

- [ ] **Step 4: Verificar en Chrome**, el flujo completo:
  - Armar, escribir título y consignas, tapar los valores y compartir.
  - Abrir el link en otra pestaña: ve el práctico con cinta y las consignas. «Editar una copia» ahí da otros valores reales y destapa.
  - En la pestaña original, «Ver valores reales» muestra las respuestas.
  - Las pistas aparecen con un puente a RT− suelto y con un resistor en 14a–14c, y no en el práctico.
  - «Quitar» del panel funciona.

- [ ] **Step 5: Commit.** Título: `Panel de armado: compartir prácticos, links y pistas del protoboard`.

---

### Task 9: Verificación final, teléfono, README y merge

**Files:**
- Modify: `README.md` (sección «Armado libre»)
- Modify: `index.html`, solo si las descripciones enumeran funciones (revisar; `public/og.jpg` no cambia)

- [ ] **Step 1: Teléfono** (procedimiento del archivo local de instrucciones: `adb reverse`, Playwright por CDP, una sola pestaña, nunca `browser.close()`):
  - abrir un `?practico=` con y sin valores tapados, y comprobar que se lee, se mide y la Guía muestra las consignas;
  - un `?armado=` abre como práctico, y no aparecen la bandeja, la sección «Armado» ni «Editar una copia»;
  - FPS en la vista general (~35) y en la del osciloscopio (~53–55);
  - `CompressionStream("deflate-raw")` anda en el Chrome del Moto G32.

- [ ] **Step 2: Escritorio.** Repetir el flujo de la Tarea 8 con 20 piezas y comprobar que reconstruir al editar no da un tirón visible. Revisar que los circuitos guía y un link `?ejercicio=` viejo abran igual que en producción.

- [ ] **Step 3: README** con una sección corta: qué es, cómo se arma, cómo se comparte y la opción de tapar.

- [ ] **Step 4:** `pnpm test`, `pnpm typecheck` y `pnpm build` limpios, y `tr -cd '\r'` en 0 en los archivos tocados.

- [ ] **Step 5: Merge.** Commit del README en `armado-libre`, merge a `main` y push. Vercel despliega. Verificar la versión publicada con un link generado ahí. El release y el clip quedan pendientes de confirmación del usuario.
