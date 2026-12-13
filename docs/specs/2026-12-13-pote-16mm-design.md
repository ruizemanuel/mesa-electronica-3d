# Potenciómetro de 16 mm (WH148) en lugar del de 9 mm

## Intención

El potenciómetro de la mesa es uno de 9 mm (tipo Bourns PTV09) que va acostado, con la perilla para arriba. Sus patas ocupan tres columnas seguidas y el cuerpo tapa las tres filas de atrás: de cada una de esas tiras queda libre un solo agujero, así que el pote se come el protoboard.

Se reemplaza por el pote de 16 mm de los kits de Arduino (WH148 B10K): va parado, con eje estriado y tres patas a 5 mm. No es más chico, pero las patas quedan en la parte de atrás del cuerpo y el eje mira al alumno. Clavado en la fila j, el cuerpo cuelga hacia el borde y cada tira de sus patas conserva cuatro agujeros libres.

El cambio entra en la v0.6.0, antes de publicar el release. El clip y la imagen del release se regraban después.

## Objetivos

- El pote de la mesa (simulación, 3D, bandeja, fantasma y circuitos guía) es el WH148 de una galleta, con patas rectas, a escala real y con las cotas de la hoja de datos.
- Con las patas en la fila j y el eje hacia el alumno, cada tira de las patas conserva sus otros cuatro agujeros.
- Los dos circuitos guía con potes se rearman para la huella nueva y siguen enseñando lo mismo.

## No objetivos

- Elegir entre dos modelos de pote.
- Perilla: el eje va desnudo, como en la foto que pasó el usuario.
- Potes logarítmicos, dobles o con llave.

## Anti-objetivos

- Que el pote nuevo termine dejando menos agujeros libres que el viejo en el uso normal (patas en el borde).
- Que cambien las muestras de los links `?ejercicio=` o de los circuitos guía.
- Que bajen los FPS en el teléfono.

## Medidas

Salen del plano de la hoja de datos de KLS (KLS4-WH148, versión WH148-1B-φ4F, la de patas rectas):

| Cota | Valor |
|---|---|
| Carcasa | Ø17 mm; 11 mm desde la cara de montaje hasta atrás |
| Buje | M7 × 0,75, de 6,2 mm de largo, con tuerca y arandela |
| Eje | Ø6 mm, 18 estrías, con ranura; 15 mm desde la cara de montaje (L15) |
| Patas | tres en fila, a 5 mm; placa de terminales de 15 mm de ancho; 4 mm por debajo del asiento |
| Altura del eje | 12,5 mm sobre la placa (la carcasa queda a 4 mm del protoboard en el centro) |
| Traba antigiro | lengüeta de 2,8 mm a 7,8 mm del centro (agujero de Ø3 en el panel) |
| Fila de patas | 8,8 mm detrás de la cara de montaje, o sea 2,2 mm delante de la cara trasera |

- **Fila de patas.** El plano de la versión de dos filas da 3,8 mm y 8,8 mm. La de una galleta lleva la placa de terminales atrás, así que se toma la fila de atrás (decisión de diseño, leída del plano y de la foto).
- **Recorrido.** KLS no lo da. Se usan 300°: es el del Alpha de 16 mm y el que ya usa la mesa.
- **Valores.** Los mismos de hoy, de 1 kΩ a 1 MΩ, lineales, con ±20 %. La física del pote no cambia.

## En el protoboard

**Patas.** Van en las columnas n, n+2 y n+4 de una misma fila a–j: 5 mm es casi exacto dos pasos de 2,54 mm (5,08 mm). Valen en los dos sentidos:
- con la pata a en la columna menor, el eje mira al alumno;
- con la pata a en la mayor, el pote está girado 180° y el eje mira hacia atrás.

El TO-92 sigue con tres columnas seguidas: el pote deja de compartir esa regla.

**Huella.** Tapa los agujeros cuyo centro cae dentro de la proyección de la carcasa, sin contar sus propias patas. La carcasa mide 17 mm de ancho, centrada en la pata del medio, y va de 2,2 mm detrás de las patas a 8,8 mm delante.
- El buje y el eje no tapan nada: su parte de abajo queda a unos 9 mm de altura.
- Como hoy, no se cuenta el hueco de 4 mm bajo la carcasa: lo que cae debajo queda tapado.

**Resultado con las patas en j y la pata a a la izquierda:**
- las tres tiras de las patas conservan f–i;
- en la fila j quedan tapados los agujeros entre patas y uno a cada lado (n−1, n+1, n+3 y n+5);
- la carcasa tapa el riel − inferior en unas siete columnas: está a 6,35 mm de la fila j;
- el riel + inferior queda libre: está a 8,89 mm, justo afuera de la carcasa.

**Fuente.** Los agujeros reservados de la fuente siguen igual (`RT+:2` y `RB-:2`).

## 3D

- **Modelo nuevo.** `buildPot` en `src/scene/semis3d.ts` arma la carcasa metálica, la tapa trasera, la placa de terminales marrón con tres remaches y las patas, la traba antigiro, el buje con tuerca y arandela, y el eje moleteado con la ranura.
- **Valor impreso.** Va en la parte de arriba de la carcasa (B10K, con `potMarking` como hoy), donde lo ve la cámara desde adelante: la tapa trasera queda de espaldas al alumno. En modo ejercicio (`hidden`) no va. Es decisión de diseño: la hoja de datos no dice dónde va la marca.
- **Giro.** El eje gira sobre su propio eje, que es horizontal. La ranura muestra la posición del cursor, con 300° de recorrido.
- **Interacción.** Igual que hoy: rueda o arrastre sobre el pote (pick `pot:<id>`) y el slider del panel.
- **Bandeja.** El compartimento de potes muestra los nuevos a escala. Si no entran dos, va uno. La zona de selección de la bandeja se ajusta a la pieza más alta: ahora es el pote, de unos 21 mm.
- **Rendimiento.** Las geometrías se comparten entre potes, como ya se hace con las texturas.

## Simulación y datos

- **Regla del pote.** `src/sim/freebuild.ts` gana una regla propia (agujeros a partir de la pata a: n, n+2, n+4) y las cotas nuevas del cuerpo. Tienen que coincidir con las de `semis3d.ts`, igual que hoy, y un test lo controla.
- **Editor.** Colocar un pote sigue siendo un clic en el agujero de la pata a; las otras dos patas van a +2 y +4. El fantasma tiene la forma nueva.
- **Links.** Los links con el pote viejo (columnas seguidas) dejan de validar y muestran el aviso de link roto. El usuario lo aceptó: el armado libre no se anunció todavía.
- **`src/sim/pot.ts`.** Solo cambia el comentario de la serie de valores.

## Circuitos guía

- **«Divisor con potenciómetro» y «Curvas de salida».** Se rearman con el pote en la fila j, el eje hacia el alumno y nada en los agujeros que tapa.
  - Mantienen las mismas piezas, valores, posiciones del cursor y orden de muestras.
  - Las consignas se actualizan: las tiras nuevas, y el «eje» en lugar de la perilla.
- **«Editar una copia».** La de los dos circuitos tiene que validar como armado libre.
- **Ejercicio de «Curvas de salida».** Este circuito tiene un ejercicio (la plantilla `salida` de `src/sim/exercise.ts`), y tiene que seguir igual: la misma semilla da los mismos valores, las mismas consignas y las mismas respuestas.
  - Por eso el rearmado conserva las mismas conexiones entre piezas (el mismo circuito eléctrico) y el mismo orden de piezas.
  - Las consignas del ejercicio nombran piezas y puentes (RB, JC), no agujeros, así que no cambian.
- **«Divisor con potenciómetro».** No tiene ejercicio.

## Textos y documentación

- La consigna del divisor, el README (el pote «tiene la perilla que gira») y los comentarios que nombran el pote de 9 mm.
- Las notas del release no cambian: ya dicen «potenciómetros».

## Release

- Después del cambio se regraban `media/armado.mp4` y la imagen del release.
- La imagen del link (`public/og.jpg`) no cambia: la mesa por defecto no tiene pote.

## Verificación

- **Tests de la huella.**
  - Patas n, n+2, n+4 en los dos sentidos.
  - Agujeros tapados según la caja: con las patas en j, el riel + inferior queda libre y la fila i también.
  - Se rechazan las patas en columnas seguidas.
- **Tests de los circuitos.** Los dos circuitos guía son válidos como armado libre.
- **Tests del ejercicio.** Para varias semillas, el ejercicio de «Curvas de salida» da las mismas referencias que antes del cambio: se fijan en un test antes de rearmar el circuito. Los tests de `exercise-semis.test.ts` y `bjt.test.ts` siguen pasando.
- **Física.** Los tests del pote no cambian.
- **Chrome.** El pote a escala junto al TO-92 y al resistor, el giro con la rueda, la bandeja y el fantasma.
- **Teléfono.** FPS en «Divisor con potenciómetro» y en la vista general, contra producción.

## Enfoques

1. **Reemplazar el de 9 mm por el WH148 en todo (elegido).** Es lo que pidió el usuario y deja un solo modelo. El costo es rearmar dos circuitos y que se rompan los links con pote generados desde el 9 de diciembre.
2. **Dos modelos a elegir, como el tipo del transistor.** Conserva los links viejos, pero suma un selector, un campo en el link y dos huellas. Además, el usuario pidió reemplazar el modelo, no sumar otro.
3. **Cambiar solo el dibujo y dejar las patas en columnas seguidas.** Es lo más rápido, pero las patas no serían las del pote real y la huella no mejora.

## Queda para quien lo arme

- La disposición exacta de los dos circuitos guía.
- El detalle de la geometría: segmentos, materiales y cómo se modela el estriado.
- La disposición de la bandeja.
- La redacción de las consignas nuevas.
