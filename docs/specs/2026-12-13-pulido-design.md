# Pulido del repo después de la v0.6.0

## Para qué

Dejar el código ordenado antes de sumar features (exportar el cuaderno, el tour): cerrar los detalles chicos anotados, cumplir la regla de no alocar por cuadro, partir los archivos que crecieron demasiado y aplicar la regla de comentarios nueva. Para quien usa la mesa no cambia nada, salvo los tres detalles visibles.

## Objetivos

1. **Detalles visibles** (cada uno con su test):
   - Un link `?practico=` / `?armado=` con un salto de línea en el título se rechaza como cualquier otro campo inválido. El campo de texto ya no deja escribirlo; hoy solo pasa con un link armado a mano.
   - Con los valores tapados, las notas de las tarjetas de curvas (I-V, salida, Bode) no nombran «Ver valores teóricos», porque ese control no aparece.
   - En el armado libre, cada puente de la lista del panel tiene su botón «Quitar», como las piezas, así que se borra con el teclado solo.
2. **Una sola fuente de verdad**:
   - los agujeros de los pines de la fuente (`RT+:2`, `RB-:2`), hoy en `main.ts` y en `freebuild.ts`;
   - las medidas del pote que `tray3d.ts` copia de `semis3d.ts`.
3. **El test de la bandeja** toma la celda del compartimento y no la de todas las mallas ocultas.
4. **Sin alocaciones por cuadro**: `Cable.update` y `syncPot` (`potKey`) dejan de armar strings, y `bncWorld()` y la animación de cámara de `world.tick` (dos `Vector3` por cuadro mientras dura) reusan sus vectores. Los FPS del teléfono no bajan (referencia: 35,8 / 35,6 / 59,9).
5. **Partir archivos largos**, moviendo código sin cambiar comportamiento:
   - `main.ts` (1624 líneas): la sesión libre (links, compartir, entrar y salir) va a `src/freesession.ts`, las pistas contextuales a `src/hints.ts` y el armado de las puntas y las pinzas del generador a `src/scene/pins.ts`.
   - `exercise.ts` (1789): pasa a una carpeta `src/sim/exercise/` con un archivo por sección: tipos y formato, generación (plantillas), referencias de continua, referencias de alterna y transitorio, referencias de transistores, y corrección. `exercise.ts` queda como índice que reexporta, así que los imports de afuera no cambian.
   - `panel.ts` (1401): cada sección del panel (generador, osciloscopio, piezas, cuaderno con curvas) va a su archivo en `src/ui/panel/`, como funciones que reciben el panel. La clase `Panel` queda con el armado general y `update()`.
6. **Regla de comentarios** aplicada a `src/` y `tools/`, tests incluidos. La regla (adaptada de la de vercel-labs/ui): casi ningún comentario; solo cuando alguien leería mal el código sin él (física u hoja de datos que da distinto que el libro, convención de signo, de dónde sale un valor a escala real, restricción de rendimiento por cuadro, invariante de los links compartidos); tres líneas como máximo, terminadas en punto; nunca qué hace el código, qué es un valor ni cómo se conectan las piezas; sin banners, historia, relleno ni código comentado. En la práctica:
   - Se borra lo que dice qué hace el código, los banners y la historia.
   - Lo que queda dice por qué, en tres líneas como máximo.
   - Las cabeceras largas de `mna.ts`, `transient.ts`, `ac.ts` y `scope.ts` (convenciones de signo y modelos) pasan a `docs/simulacion.md`.
   - Los porqués que hoy no están en el código entran como comentario de una línea: el 4,7 kΩ / 47 µF del rectificador y el XTB = 1,5 del BC547B.

## No objetivos

- No va el `bb.build` incremental (25–57 ms al editar): es una optimización con riesgo propio y solo afecta al armado libre en la PC. Queda anotado.
- `bench.ts` (1062) no se parte: es una sola clase cohesiva.
- No hay release: los tres detalles visibles salen a producción con el push a `main`.

## Anti-objetivos

- Un cambio de comportamiento escondido dentro de un movimiento de código o de una limpieza de comentarios.
- Una limpieza de comentarios que borre un porqué real (física, escala, compatibilidad de links, rendimiento).

## Cómo se verifica

- Detalles y alocaciones: TDD, más typecheck y la suite completa.
- Movimientos de archivos: typecheck, suite completa y una pasada en Chrome por circuito guía, armado libre, ejercicio y práctico compartido.
- Comentarios: un script compara cada archivo transpilado con `removeComments` antes y después del cambio. Si el JavaScript no es idéntico, el cambio tocó código.
- FPS en el teléfono al final, contra producción.

## Enfoques

- **Elegido: por capas, en este orden**: detalles → alocaciones → partir archivos → comentarios. Los cambios de comportamiento van primero y chicos. Los movimientos van después, con la suite como red. Los comentarios van al final porque su verificación mecánica (JS idéntico) solo vale si en ese paso no cambia nada más, y porque así el código ya movido se limpia una sola vez.
- **Descartado: archivo por archivo** (partir y limpiar comentarios a la vez). Mezcla movimientos y limpieza en el mismo diff y pierde la verificación mecánica.
- **Descartado: primero los comentarios.** Achica los archivos antes de partirlos, pero los archivos nuevos del corte tendrían que revisarse otra vez.

## Decisiones mías (el usuario puede corregirlas)

- Los puntos de corte de cada archivo.
- «Quitar» en la lista de puentes, en vez de una tecla.
- Los comentarios también se limpian en los tests.
- Sin release.
