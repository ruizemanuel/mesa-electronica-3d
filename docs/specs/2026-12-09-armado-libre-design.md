# Armado libre (v0.6.0): diseño

Estado: borrador para aprobar · 2026-12-09

## Para qué

Hoy la mesa trae 16 circuitos guía fijos. El armado libre deja que cualquiera arme su propio circuito en el protoboard, con las mismas piezas e instrumentos, y lo comparta con un link. El caso principal es un docente que arma un práctico y se lo pasa a sus alumnos: el link abre la mesa con ese circuito, sus consignas y los mismos valores reales para todos. El proyecto es una pieza de portfolio con ángulo educativo (los instrumentos reales son caros para los estudiantes), así que el armado tiene que sentirse físico, como el resto de la mesa.

Entra también el «Dar vuelta» del TO-92: en el armado libre la orientación física del transistor importa, y hoy el error de pinout no se puede producir.

## Cómo se usa

1. **Armar** (escritorio). Se entra a **Armado libre** desde el selector de circuito, con el protoboard vacío, o con **Editar una copia** desde cualquier circuito guía. Aparece una bandeja con piezas al lado del protoboard. Se toma una pieza, se clava pata por pata en los agujeros, se tiran puentes, se apoyan las pinzas del generador y las puntas del osciloscopio, y se ajustan los instrumentos. Se puede medir todo el tiempo, como en un circuito guía. En el panel se escribe un título y las consignas, y se toca **Compartir**.
2. **Abrir el link** (escritorio y teléfono). Quien lo abre ve la mesa con ese circuito, que funciona como un circuito guía:
   - las mismas piezas, con los mismos valores reales;
   - las consignas en la Guía;
   - la fuente, el generador y el osciloscopio como los dejó quien lo armó, con las salidas apagadas.

   Se puede medir, quitar puentes desde el panel y cambiar o reemplazar piezas. En escritorio, **Editar una copia** lo pasa al armado libre.
3. **Tapar los valores** es una opción al compartir. Pone la cinta del modo ejercicio y oculta los valores en el panel y en los carteles, para que haya que medirlos. No hay corrección automática. Quien armó el circuito ve los valores reales en su mesa, así que tiene las respuestas.

## Objetivos

- Armar en escritorio con una bandeja 3D sobre la mesa, y colocar piezas y puentes de agujero a agujero.
- Compartir con un link que contiene el circuito entero, sin servidor.
- Que quien abre el link vea exactamente los mismos valores reales que quien lo armó.
- Abrir y usar los prácticos compartidos en el teléfono.
- «Dar vuelta» del TO-92 en todos los circuitos, y cambio de tipo que respeta la orientación física.
- Pistas para los dos errores típicos del protoboard: un riel que no está unido a la fuente y una pieza con las dos patas en la misma tira.

## No objetivos (v0.6.0)

- Corrección automática de prácticos armados libremente (los ejercicios siguen siendo los de `TEMPLATES`).
- Servidor, cuentas, links cortos o lista de prácticos guardados.
- Armar desde el teléfono (la bandeja y la edición no aparecen con `IS_TOUCH`).
- Piezas o física nuevas: se usan las que ya existen (resistores, diodos, LED, zener, capacitores, TO-92 y potenciómetros).
- Versión en inglés (sigue diferida).
- Exportar el cuaderno y el tour de la primera visita (vienen después, en la misma 0.6.0 o más adelante).

## Anti-objetivos (fracaso aunque funcione)

- Links compartidos que dejan de abrir, o que abren con otros valores, en una versión futura.
- Romper los links `?ejercicio=` ya compartidos o cambiar los valores reales de los circuitos guía.
- Que la mesa normal o el teléfono pierdan FPS (referencia: ~35 FPS en la vista general del Moto G32 y ~53–55 en la del osciloscopio).
- Que el texto de un link (título, consignas, IDs) pueda inyectar HTML en la página.
- Que agregar una pieza apague la fuente, suelte las puntas o cambie los valores reales de las otras piezas.

## Restricciones

- three.js + Vite + TypeScript, sin framework. El panel se arma como texto HTML (`panel.ts`). Se usa pnpm.
- La física pura vive en `src/sim/`, sin DOM y con tests contra soluciones independientes. Antes de cada commit, `pnpm typecheck` y `pnpm test` tienen que dar limpio.
- No alocar por cuadro, ni en el bucle ni en la simulación. Reconstruir el protoboard al editar es aceptable porque pasa una vez por clic, no en cada cuadro.
- Textos en español rioplatense con voseo y coma decimal (`formatSI`, `formatFreq`, `formatCap`).
- Piezas a escala real. En el protoboard real entra una pata por agujero.
- `SAMPLE_ORDER` y el orden de `CIRCUITS` no se tocan: de ellos dependen los links de ejercicio.
- Todo cambio visual se verifica en Chrome y en el teléfono (procedimiento en el archivo local de instrucciones del proyecto).

## Enfoques considerados

**Cómo se eligen las piezas**

1. **Bandeja 3D sobre la mesa (elegido).** Es un organizador con compartimentos por tipo, que aparece solo en Armado libre. La pieza se toma de la bandeja y se clava en 3D. El valor se elige después en el panel, con los selectores que ya existen. Es coherente con una mesa donde todo se toca en 3D y luce en los clips. Cuesta más modelado y una vista nueva.
2. **Paleta en el panel.** Botones por tipo y el mismo colocado en 3D. Es más barato y andaría en el teléfono, pero se pierde lo físico y no aporta nada nuevo para mostrar.

**Dónde vive el circuito compartido**

1. **Todo en el link (elegido).** El circuito va comprimido en la URL, con un formato versionado. No hay backend ni costos, no se publica texto de terceros en el dominio, y el link no depende de que exista un servicio. La contra es que los links son largos (de unos cientos a ~2000 caracteres con consignas largas) y que un práctico compartido no se puede corregir: hay que compartir otro link.
2. **Servidor con id corto (descartado).** Suma backend, costos, moderación de texto ajeno publicado en el dominio y abuso. No encaja con un sitio estático MIT.

El usuario eligió las dos recomendaciones.

## Diseño

### Estados de la mesa

- **Circuito guía**: como hoy.
- **Armado libre**: el circuito es editable y la bandeja está visible. La URL se sincroniza en cada cambio con `?armado=<payload>` (`history.replaceState`, como `syncUrl()` con los ejercicios), así recargar no pierde el trabajo y la barra de direcciones ya sirve para seguir armando en otra máquina.
- **Práctico compartido**: se abre con `?practico=<payload>`, con el mismo formato. Se comporta como un circuito guía cuyo `CircuitDef` sale del link, opcionalmente con los valores tapados.

`?armado=` y `?practico=` llevan el mismo payload. La diferencia es solo con qué estado abren. Un `?armado=` abierto en un teléfono abre como práctico, porque el teléfono no arma.

El circuito libre o compartido aparece en el selector de circuito como una opción más: un grupo «Armado libre» con «Protoboard vacío» y, si hay uno en curso, «Mi circuito» o el título del práctico. Cambiar a un circuito guía y volver sin recargar recupera el circuito libre en curso (alcanza con guardarlo en memoria). El botón «Ejercicio» queda deshabilitado para estos circuitos, como hoy con los que no tienen plantilla.

### Bandeja 3D y vista «Armado»

- Es un organizador de componentes a escala real (del orden de 100 × 70 mm), con siete compartimentos: **Resistores, LED, Diodos (1N4007 y zener), Capacitores, Transistores, Potenciómetros y Cables**. Cada compartimento muestra un par de piezas de muestra, que pueden reutilizar los constructores existentes (cuerpos de resistor, `buildLed`, `buildTo92`, `buildPot`, `cap3d`).
- **Ubicación propuesta**: a la derecha del protoboard, entre él y el multímetro (x ≈ 0,04–0,14 m, z ≈ 0,07–0,14 m en coordenadas de la mesa). No puede quedar debajo de las puntas en reposo ni de sus cables. El builder ajusta el lugar mirándolo en Chrome.
- Existe solo en Armado libre: se crea o se muestra al entrar y se oculta al salir. En la mesa normal y en el teléfono no suma nada al cuadro.
- **Vista nueva «Armado»** en `VIEWS`, que encuadra el protoboard y la bandeja juntos. Al entrar a Armado libre la cámara va a esa vista.
- Clic en un compartimento: la pieza queda en la mano, con el mismo mecanismo de sostener que las puntas (`setHolding`, generalizado de `ProbeId` a algo como «punta o pieza»). Clic en la bandeja con una pieza en la mano la descarta.

**Valores por defecto al tomar una pieza**

| Compartimento | Pieza | Id |
|---|---|---|
| Resistores | 1 kΩ, ±5 %, ¼ W | `R` |
| LED | LED rojo | `LED` |
| Diodos | 1N4007 | `D` (`DZ` si después pasa a zener; el id no cambia al cambiar el tipo) |
| Capacitores | 100 nF cerámico | `C` |
| Transistores | BC547B | `Q` |
| Potenciómetros | 10 kΩ, cursor al medio | `P` |
| Cables | puente | `J` |

A cada prefijo se le suma el primer número libre. El valor se cambia después en el panel, con los selectores de «Componentes» que ya existen.

### Colocar, mover y quitar

**Piezas de dos patas** (resistor, diodo, LED, capacitor):
- Primer clic: el agujero de la primera pata. Segundo clic: el de la segunda. Para el diodo y el LED, primero el ánodo; para el electrolítico, primero la pata +. El cartel lo dice.
- Entre los dos clics se ve la pieza fantasma desde la primera pata hasta el agujero bajo el cursor. Las dos patas no pueden ir en el mismo agujero.
- La distancia máxima es del orden de 10 pasos (≈ 25 mm). El builder la ajusta para que el 3D no quede raro. Valen los agujeros de los rieles, como hoy (`20i`–`RB-:20`).

**TO-92 y potenciómetro**:
- Un solo clic en el agujero de la pata izquierda. Las otras dos van en las dos columnas siguientes de la misma fila. Solo en filas a–j, no en los rieles.
- El TO-92 queda con la cara plana hacia el alumno y la primera pata de su pinout en la columna más chica, que es la convención de los circuitos guía.
- El potenciómetro ocupa además los agujeros que tapa su cuerpo. Esa huella tiene que salir de la misma geometría que dibuja `buildPot`: el cuerpo se extiende hacia atrás.

**Ocupación**: un agujero admite una sola pata, punta de puente o pinza del generador. Si alguno está ocupado o fuera del protoboard, el fantasma se pone rojo y el clic se rechaza con un aviso. Las puntas del multímetro y del osciloscopio no ocupan agujeros: se apoyan, como hoy.

**Mover**: en Armado libre, un clic sobre una pieza o un puente ya colocados lo vuelve a la mano. Es la misma pieza: mismos valores reales, temperatura y estado. Después se clava de nuevo. Esc mientras se mueve la devuelve adonde estaba. Supr, o un clic en la bandeja, la descarta.

**Deshacer**: Ctrl+Z deshace la última edición: colocar, mover, quitar, cambiar valor o tipo, dar vuelta. Es una pila de instantáneas del circuito libre (es chico: copiar el `CircuitDef` alcanza), de unas 50 entradas. No deshace ajustes de instrumentos ni movimientos de puntas.

**Vaciar**: un botón «Vaciar el protoboard» en el panel, con Ctrl+Z para recuperarlo.

### Puentes

- Se toman del compartimento «Cables»: clic en un agujero y clic en el otro, a cualquier distancia dentro del protoboard.
- El color sale solo: rojo si una punta va a un riel +, negro si va a un riel −, y los demás alternan amarillo, verde, azul y naranja (los de `WIRE`). Se guarda en el circuito.
- La altura del arco se calcula sola a partir del largo, de forma determinística: no hace falta guardarla.
- Los puentes conservan `present`: en el panel se quitan y se ponen como hoy, para medir corriente en serie, tanto en Armado libre como en un práctico compartido. En 3D, en Armado libre un clic sobre el puente lo toma (mover). En un práctico compartido, el clic lo quita o lo pone, como en los circuitos guía.

### Fuente, generador y osciloscopio

- **Fuente**: sus cables siguen fijos a RT+ y RB−, como hoy. RT− y RB+ quedan sueltos, como en un protoboard real, y hay una pista que lo avisa (ver Pistas).
- **Generador**: en Armado libre está siempre disponible, aunque el circuito todavía no lo use. Sus pinzas roja y negra se toman desde el panel (o con un clic en el cable) y se clavan en un agujero, como las puntas. `GenDef.pos` y `GenDef.neg` pasan a ser opcionales. Una pinza sin colocar es un nodo flotante, como una punta libre (`probe:…`), y la detección del lazo de masa (`groundLoop`) tiene que tolerarlo. El análisis transitorio arranca con el generador encendido aunque haya una sola pinza colocada.
- **Osciloscopio**: como hoy. Sus puntas se apoyan donde sea.
- **Al compartir** se guarda el estado de la mesa:
  - de la fuente, `vset` e `iset`;
  - del generador, onda, frecuencia, Vpp, offset y dónde están las pinzas;
  - del osciloscopio, dónde están las puntas y la masa, base de tiempo, posición horizontal, V/div, posición, acoplamiento y encendido de cada canal, y el disparo (es el `ScopeDef` de hoy).

  El multímetro no se guarda: arranca apagado y con las puntas guardadas. Las salidas de la fuente y del generador arrancan apagadas.

### Valores reales: sorteo por pieza

Hoy los valores reales se sortean en secuencia, por tipo, con `rngParts`. En un circuito libre eso no sirve: agregar o quitar una pieza cambiaría los valores de las demás, y quien abre el link vería otros.

- Los circuitos libres y compartidos sortean **cada pieza por separado**. Cada pieza lleva en el circuito un número de muestra `sample`, entero y único dentro del circuito, que sale de un contador que solo crece. Su generador sale de `hashSeed(`${id}:${sample}`, seed)`.
- **Reemplazar** una pieza («otra muestra del lote») le asigna un `sample` nuevo. Así el link reproduce también los reemplazos.
- **Cambiar el valor o el tipo** conserva el `sample`: los valores reales salen determinísticamente de `(seed, sample, valor o tipo)`. Que un resistor de 1 kΩ al +1,2 % siga al +1,2 % al pasar a 2,2 kΩ es aceptable.
- La posición del cursor del potenciómetro se guarda. Se le asigna la `seed` al circuito libre al crearlo (aleatoria) y viaja en el link.
- **Requisito testeable**: para cualquier circuito libre, codificarlo, decodificarlo y armarlo en otro `Bench` da exactamente los mismos valores reales, pieza por pieza. Agregar o quitar otras piezas no cambia los de una pieza dada.
- Los circuitos guía y los ejercicios siguen con el sorteo secuencial de hoy, sin cambios.
- **Editar una copia** de un circuito guía copia las piezas con sus valores y tipos actuales (los que haya cambiado el alumno en el panel) y les asigna `sample` nuevos. Los valores reales de la copia son otros, y conviene avisarlo en el aviso de «Editar una copia».
- **Editar una copia** de un práctico compartido depende de si venía tapado:
  - **sin valores tapados**: conserva la semilla y los `sample`, así que la copia tiene los mismos valores reales (sirve para versionar un práctico);
  - **con valores tapados**: sortea de nuevo (semilla nueva). Si no, cualquiera vería las respuestas en dos clics.

  Para corregir una errata sin cambiar los valores, el autor usa su link `?armado=` (ver Panel), no la copia del práctico.
- **Qué queda fijo entre versiones**:
  - Lo que no cambia es la secuencia de sorteos normalizados de cada pieza (que sale de `seed`, `id` y `sample`) y el orden en que la pieza los consume. Se congela como la v1 del sorteo, con un test de valores fijos.
  - Cómo se convierten esos sorteos en valores físicos sigue los datos actuales del modelo (tolerancias, dispersión de β, Vf, Vz). Cambiar la dispersión de un modelo es un cambio de física deliberado, como cualquier otro.
  - La física puede mejorar entre versiones y cambiar las lecturas, como ya pasa con los circuitos guía. El link no lleva una versión de la física.

### `Bench`: editar sin reiniciar la mesa

`loadCircuit()` resetea todo: apaga la fuente, suelta las puntas, re-sortea las piezas y reconfigura el generador y el osciloscopio. Para editar hace falta una operación nueva, algo como `bench.editCircuit(def)`, que:

- conserva los objetos de las piezas cuyo `id` y `sample` no cambiaron, con su temperatura y su estado;
- crea las piezas nuevas y borra las que ya no están, limpiando `guess` y `capState` de esas;
- deja la fuente, el generador, el osciloscopio, el multímetro y las puntas como estaban.

Abrir un link o entrar a Armado libre sí usa la carga completa, en la variante de sorteo por pieza. Modificar con la fuente encendida está permitido, como en la realidad.

### El link

- **Forma**: `?practico=<v>.<datos>` (y `?armado=` igual). `<v>` es la versión del formato (arranca en `1`) y `<datos>` es base64url de una representación compacta del circuito, comprimida.
- **Codificación propuesta**: JSON con claves cortas, comprimido con `CompressionStream("deflate-raw")` y en base64url. Hay que verificar el soporte en los navegadores objetivo, incluido el Chrome del Moto G32. Es asíncrono: abrir un link espera la decodificación antes de armar la mesa. El builder puede elegir otra codificación compacta, siempre que respete el versionado.
- **Contenido**:
  - versión y semilla;
  - título y consignas;
  - si los valores van tapados;
  - piezas: tipo, id, patas, valor o tipo de modelo, `sample` y posición del pote. La orientación va en las patas mismas (ver «Orientación» abajo), sin banderas de «dado vuelta»;
  - puentes: patas, color y `present`;
  - estado de la fuente, el generador y el osciloscopio (ver arriba).
- **Compatibilidad**: un decodificador de la versión N lee todas las versiones anteriores. Si el formato cambia, sube la versión y se agrega un caso. Nunca se reinterpreta una versión vieja. Va un test con links fijos de la v1 guardados en el repo.
- **Validación al decodificar**. Todo lo que viene en el link es entrada no confiable:
  - agujeros válidos (`isValidHole`);
  - tipos de pieza y de modelo conocidos;
  - valores dentro de los que ofrece el panel;
  - sin superposición de agujeros;
  - ids únicos que cumplan `^[A-Za-z][A-Za-z0-9]{0,5}$`;
  - número de piezas y de puentes con un tope razonable (del orden de 60);
  - título de hasta 80 caracteres y consignas de hasta 2000 en total (las más largas de los circuitos guía tienen unos 1340, así que una copia entra).

  Si algo falla, la mesa abre el circuito por defecto con un aviso: «El link del práctico está roto o es de una versión más nueva de la mesa».
- **Seguridad**: el título y las consignas se escapan siempre al meterlos en el HTML del panel (hoy el panel arma `innerHTML` con texto). Ningún dato del link llega al DOM sin escapar.
- **Tapar no es seguridad**. Es una ayuda pedagógica para un práctico, no un examen. El payload comprimido no se lee a simple vista. Quien decodifique el link con las herramientas del navegador ve los valores nominales, y no se agrega ofuscación.
- **Orientación**:
  - En un circuito libre no hay una orientación «correcta»: las patas son la orientación. En Armado libre, «Dar vuelta» (de un diodo, un electrolítico o un TO-92) intercambia las patas en el `CircuitDef`. Es una edición más, que se puede deshacer.
  - Por eso el link no lleva banderas de «dado vuelta», y en el práctico compartido `reversed` arranca en falso. «Al revés» en el panel y en los carteles marca solo lo que dé vuelta quien abrió el link, respecto del circuito como venía, igual que en los circuitos guía.
  - Así se pueden armar **prácticos de búsqueda de fallas** (un LED o un transistor puestos al revés a propósito, un riel suelto) sin que la vista del alumno los delate.
- **Compartir**: un botón en el panel genera el link `?practico=`. En escritorio lo copia al portapapeles, con la misma función que el link de ejercicio (`shareText`). Además se muestra en un campo de solo lectura, con «Abrir en otra pestaña» para probar lo que va a ver el alumno.

### Práctico compartido: lo que ve quien lo abre

- La mesa arma el circuito del link con los instrumentos como venían. En la descripción del panel van el título y una línea fija («Práctico compartido. Los valores reales son los mismos para todos los que abren este link»). La sección «Guía» muestra las consignas, una por línea, con el mismo formato que las tareas de los circuitos guía.
- Cambiar piezas desde el panel, reemplazarlas y darlas vuelta funciona como en un circuito guía. Los cambios no modifican el link: el link es del docente.
- **Valores tapados**: `bb.build(..., hidden = true)`, y el panel y los carteles ocultan los valores como en el modo ejercicio. Hoy eso depende de `session !== null` (unas 17 referencias en `main.ts` y 12 en `panel.ts`). Hay que separar «valores tapados» de «hay un ejercicio en curso». Con los valores tapados tampoco se muestran «Ver valores teóricos» ni «Ver valores reales». No hay sección de corrección.
- En escritorio, **Editar una copia** lleva el circuito al Armado libre. Si venía tapado, la copia se destapa, porque el que edita es el autor de su copia.

### Panel

- **Sección «Armado»** (solo en Armado libre, arriba de «Componentes»):
  - título;
  - consignas (textarea, una por línea);
  - «Tapar los valores al compartir»;
  - **Compartir**, **Deshacer** y **Vaciar el protoboard**;
  - el link para seguir editando (`?armado=`), aparte del que se comparte, con una nota: «guardalo para corregir el práctico más adelante con los mismos valores; no se lo pases a los alumnos si tapaste los valores»;
  - una línea de ayuda con los controles (tomar, clavar, Esc, Supr, Ctrl+Z).

  Los campos de texto se guardan en el circuito libre y en la URL.
- **Componentes**: como hoy, con la lista de las piezas colocadas y sus selectores. En Armado libre cada pieza suma un botón «Quitar», útil también para quien no usa el mouse. Los diodos, los electrolíticos y los TO-92 tienen «Dar vuelta».
- **Generador**: la sección aparece en Armado libre aunque las pinzas no estén colocadas, con «Tomar pinza roja» y «Tomar pinza negra», como las puntas del multímetro.
- **Cuaderno**: las tarjetas que no dependen de un circuito en particular (Potencia, Curva I-V, Curvas de salida) quedan disponibles. Las que calculan la teoría con piezas concretas (τ, filtro, rectificador, la curva teórica del Bode) no aparecen en circuitos libres. Si el Bode sin curva teórica sirve con cualquier circuito que tenga el generador, se puede mostrar. Queda a criterio del builder.
- Accesibilidad: los botones nuevos siguen las convenciones de `a11y.ts` (`aria-pressed`, segmentados como radiogroup).

### Pistas

Usan el sistema de pistas contextuales de `main.ts`. La lógica para detectarlas va en `src/sim/`, pura y con tests.

Aparecen **solo en Armado libre**, para ayudar a quien arma. En un práctico compartido no aparecen, porque delatarían las fallas puestas a propósito. Ahí solo quedan los avisos que salen de un síntoma físico (calor, humo, una pieza quemada, un fusible), como pasa en la realidad.

- **Riel suelto**: hay una pata, un puente o una pinza en RT− o RB+, y ese riel no llega por puentes a ningún nodo de la fuente. Texto de ejemplo: «RT− no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente».
- **Pieza en corto**: las dos patas de una pieza de dos patas, o dos patas de un TO-92 o un pote, en la misma tira. Texto de ejemplo: «Las dos patas de R3 están en la tira 14: las une el protoboard y R3 queda en corto».

### «Dar vuelta» del TO-92 y cambio de tipo

- **Física**: `BjtPart` suma `reversed`, igual que `DiodePart`. `bench` suma `bjtHoles(def)`, análogo a `diodeHoles`: con `reversed`, los agujeros de C y E se intercambian. `build()`, las lecturas (`bjtReadingsFrom`) y todo lo que hoy usa `q.legs.c` y `q.legs.e` pasan por ahí. `flipBjt(id)` limpia `guess` como `setBjt`. El modelo ya simula la activa inversa: un BC547B dado vuelta en el circuito de la llave deja el LED casi apagado (β inverso ≈ 6–8).
- **3D**: `to92Frame` ya deduce la orientación de la cara plana a partir de los agujeros de cada pata. Con los agujeros intercambiados, el transistor aparece girado sin código nuevo de geometría (hay que verificarlo).
- **Cambio de tipo** (comportamiento nuevo, en todos los circuitos): cambiar el modelo deja la cápsula orientada igual, como sacar un transistor y poner otro en los mismos agujeros. Como todos los modelos tienen la base al medio, alcanza con invertir `reversed` cuando cambia la primera pata del pinout. En Armado libre, en cambio, se intercambian las patas C y E del `CircuitDef` (ver «Orientación» en El link). Pasar de BC547B (C-B-E) a 2N2222A (E-B-C) produce entonces el error de pinout.
- **Qué significa «al revés» en el TO-92**: se refiere a la cápsula, que es lo que se ve. «Dado vuelta» quiere decir girado respecto de como estaba en el circuito al cargarlo. El cartel dice siempre hacia dónde mira la cara plana y en qué tira quedó cada pata (C, B, E), así la parte eléctrica se lee sin ambigüedad.
- **Textos que cambian**:
  - la tarea 6 de «llave» se reescribe para enseñar el error: «Cambiá el transistor por un 2N2222A: su pinout es E-B-C, así que quedan C y E cambiados y el LED casi no prende. Dalo vuelta…»;
  - la tarea 3 de «emisor» («da lo mismo con cualquier BC547B, o con un 2N2222A») pasa a decir que el 2N2222A hay que darlo vuelta;
  - el aviso de `setBjt` en `main.ts`;
  - el cartel del TO-92, que dice «al revés» cuando corresponde.
- **Ejercicios**: ninguno cambia el tipo de transistor, así que no se rompen sus links. `twin()` sigue armando las piezas «puestas como en el circuito original» (sin copiar `reversed`), como hace con los diodos. Los diagnósticos de `exercise.ts` suman «Q1 está dado vuelta», como ya hacen con diodos y capacitores.

### Teléfono, rendimiento y verificación

- Con `IS_TOUCH` no se muestran la bandeja, la sección «Armado», «Editar una copia» ni la opción «Protoboard vacío». Los links `?practico=` y `?armado=` abren como práctico compartido.
- En el teléfono hay que verificar que un práctico compartido (con y sin valores tapados) se ve y se usa bien, y que los FPS de referencia no bajan con una sola pestaña abierta.
- La bandeja no existe fuera de Armado libre. Al editar se reconstruye el protoboard (`bb.build`) una vez por edición: hay que comprobar que no se nota un tirón con unas 20 piezas.
- Todo lo visual (bandeja, vista Armado, fantasmas, TO-92 dado vuelta, pinzas del generador) se verifica en Chrome de escritorio.

### Tests (`src/sim/*.test.ts`)

- **TO-92 dado vuelta**: un BC547B con `reversed` da el mismo punto de operación que el MNA con C y E intercambiados a mano en el netlist. En el circuito de la llave, Ic cae respecto de la orientación correcta en la proporción que dan los β directo e inverso del modelo.
- **Cambio de tipo**: pasar de BC547B a 2N2222A invierte la orientación eléctrica, y volver a pasar la restituye.
- **Sorteo por pieza**: agregar o quitar piezas no cambia los valores reales de las otras. Codificar, decodificar y armar da valores idénticos. Reemplazar cambia solo la pieza reemplazada.
- **Link**: ida y vuelta exacta; links fijos de la v1 que siguen decodificando igual; rechazo de links con agujeros inválidos, superposición, ids raros, textos largos, tipos desconocidos o versión futura.
- **Edición** (lógica pura de colocar, mover y quitar): ocupación, huella del pote, ids automáticos, colores automáticos de los puentes, deshacer.
- **Pistas**: riel suelto y pieza en corto, con casos positivos y negativos.
- **`editCircuit`**: no toca la fuente, las puntas ni las piezas que no cambiaron.

### Entrega

- La versión pasa a 0.6.0 en `package.json` al hacer el release.
- README con una sección de Armado libre.
- `public/og.jpg` no cambia, porque la mesa por defecto es la misma. Hay que revisar si las descripciones de `index.html` mencionan el armado libre.
- Clip nuevo con el grabador (`record:armado` o similar): armar un circuito chico desde la bandeja, compartirlo y abrir el link. El release, el clip y el post en X se publican con confirmación explícita, como siempre.

## Decisiones

**Del usuario**: el armado libre con bandeja, puentes de agujero a agujero, el link para compartir prácticos y el «Dar vuelta» del TO-92 dentro de este diseño. También delegó el resto en las recomendaciones; aprobó en conversación la bandeja 3D y el «todo en el link».

**Propuestas mías** (las aprobó en conjunto, pero conviene revisarlas):
- quien arma es típicamente un docente y quien recibe, un alumno;
- armar solo en escritorio;
- tapar los valores como opción, sin corrección automática;
- los cables de la fuente fijos a RT+ y RB−;
- el sorteo por pieza;
- el cambio de tipo del TO-92 que conserva la orientación física;
- los colores automáticos de los puentes;
- un agujero por pata;
- `?armado=` y `?practico=`;
- los topes de largo.

**Mis decisiones después de la revisión del builder** (para revisar al leer):
- la copia de un práctico conserva los valores si no venía tapado y los sortea de nuevo si venía tapado;
- el autor recibe aparte un link para seguir editando;
- tapar los valores es pedagógico, sin ofuscación;
- la orientación va en las patas, así se pueden hacer prácticos de búsqueda de fallas;
- las pistas de armado aparecen solo en Armado libre;
- «al revés» del TO-92 se refiere a la cápsula;
- entre versiones queda fija la secuencia de sorteos y no la física.

## Lo que queda para el builder

- La ubicación exacta de la bandeja, su modelado y el encuadre de la vista «Armado».
- La codificación concreta del link (claves, compresión), siempre que respete el versionado, la validación y el escape.
- El largo máximo de las piezas de dos patas y la fórmula del arco de los puentes.
- Cómo se generaliza «sostener» de las puntas a las piezas y las pinzas del generador.
- Si el Bode sin curva teórica aparece en circuitos libres con generador.
- El orden de implementación. Sugerido: «Dar vuelta» del TO-92 (chico, independiente, cierra una deuda); después el modelo de edición y el sorteo por pieza en `sim/`, con tests; después el link; después la bandeja, la vista y la interacción 3D; después el práctico compartido y los valores tapados; al final las pistas y el clip.
