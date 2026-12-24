# Recorrido de la primera visita: plan de implementación

**Meta:** que quien entra por primera vez mida 5 V sobre R1 con sus manos, en cuatro pasos.
**Spec:** `docs/specs/2026-12-24-recorrido-design.md` (aprobado). Manda sobre este plan.
**Rama:** `recorrido`, desde `main`. Al arrancar, este plan se copia a `docs/plans/2026-12-24-recorrido.md`.
**Reglas:** pnpm; typecheck y tests limpios antes de cada commit; nada que aloque por cuadro con la cámara quieta; textos con voseo; sin release.

## Tarea 1. La lógica, sin DOM (`src/sim/tour.ts`)
- `tourState(bench, holding, sinceOutput)` devuelve el paso (1 a 4 o `"fin"`), la variante del texto y qué marca el anillo.
- El paso es el primero que no se cumple. Un puente quitado va antes que todos.
- Lados de R1: `T14`, `RT+` y `psu+` de uno; `B14`, `RB-` y `psu-` del otro.
- El fin exige OUTPUT prendido, HOLD y REL apagados y al menos 1 V en pantalla. Sin lectura después de 1 s, lo avisa.
- Tests primero, con un `Bench` real: en orden, en otro orden, deshaciendo un paso, puntas al revés, rieles, bornes, otro lugar, borna equivocada, puente quitado, HOLD, REL y fuente en 0 V.

## Tarea 2. Cuándo se ofrece (`src/tourseen.ts`)
- `shouldOffer(search, capture, store)` y `markSeen(store)`, con el almacenamiento por parámetro.
- Tests: primera visita, visita repetida, los tres tipos de link (también vacíos), `?capture` y almacenamiento que tira error.

## Tarea 3. La tarjeta (`src/ui/tourcard.ts` y `style.css`)
- `tourText(state, touch)` con los textos exactos del spec, y el HTML de oferta, paso y final.
- Los botones no se recrean entre pasos, para no perder el foco. Región con nombre y `aria-live`.
- Tests del texto de cada variante, con mouse y con el dedo, y del signo negativo en el final.

## Tarea 4. Conectar todo (`src/tour.ts`, `main.ts`, `panel.ts`)
- `createTour(deps)` con `start()`, `tick()`, `hint()` y `close()`, al estilo de `freesession.ts`.
- El estado se evalúa 5 veces por segundo, junto con el panel. El anillo se ubica después de mover la cámara.
- El final queda fijo acá, no en `tourState`. La oferta y el final se cierran solos si cambia la mesa.
- «Hacelo por mí» usa las acciones que ya existen: girar la llave, apoyar la punta, OUTPUT y puente.
- Encuadre nuevo de las puntas, propio del recorrido: no entra en `VIEWS`, que arma botones y teclas.
- En el panel: botón «Hacer el recorrido» en «Controles», y `scrollTo` hasta «Guía».

## Tarea 5. Verificar y publicar
- Chrome, en tamaño de PC y de teléfono: recorrido completo con mouse, con toque y solo con teclado, «Saltar», cambio de circuito a mitad y repetirlo desde un ejercicio y desde el armado libre.
- En cada paso se controla que el anillo esté a la vista y que la tarjeta no lo tape.
- Teléfono real: recorrido con el dedo y FPS contra producción. **Te aviso para que lo conectes.**
- README, revisión final de la rama, merge a `main` y comprobación en producción.

## Lo que más puede fallar (cada punto lleva su prueba)
- La tarjeta corta el arrastre de la punta en el teléfono (Tarea 5).
- Un clic apurado cerca de R1 quita J1 sin querer (Tarea 1).
- Dos toques rápidos en «Hacelo por mí» saltean un paso (Tarea 4, en Chrome).
- Se gira el teléfono o cambia el tamaño a mitad y el anillo queda corrido (Tarea 5).
- «Equipo lento» baja la calidad durante el recorrido y su aviso se encima con la tarjeta (Tarea 5).

## Cómo lo ejecutaría
- Lo implemento yo en esta sesión y, al final, un revisor nuevo mira toda la rama. Las tareas 1, 3 y 4 dependen mucho entre sí, y un subagente por tarea costaría más sin ganar control.
- La alternativa es un subagente y una revisión por tarea, como en el pulido.
- Si la revisión final deja algo abierto, paro antes del merge.
