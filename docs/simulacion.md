# Cómo funciona la simulación

La física de la mesa vive en `src/sim/`: TypeScript puro, sin DOM ni three.js, con tests al lado de cada módulo. Este documento explica las convenciones, los modelos y los números que el código da por sabidos.

## Las piezas y cómo encajan

- `circuits.ts` define cada circuito: qué pieza va en qué agujero, los puentes, la fuente, el generador y las puntas del osciloscopio. El primero de `CIRCUITS` es el circuito por defecto, y el panel los lista en ese orden dentro de cada grupo.
- `bench.ts` es la mesa. Arma el netlist con lo que hay conectado (protoboard, cables, fuente, generador, osciloscopio y multímetro), lo resuelve y avanza el tiempo, la temperatura, los fusibles y los instrumentos.
- `mna.ts` resuelve en continua, `transient.ts` en el tiempo y `ac.ts` en frecuencia. Los tres leen el mismo netlist.
- `resistor.ts`, `diode.ts`, `capacitor.ts`, `bjt.ts` y `pot.ts` son las piezas físicas: el valor real de cada muestra, su temperatura y su daño.
- `dmm.ts`, `psu.ts`, `fgen.ts` y `scope.ts` son los instrumentos.
- `exercise/`, `freebuild.ts` y `share.ts` usan todo eso para los ejercicios, el armado libre y los links.

En cada cuadro, `Bench.step(dt)` elige el análisis. Sin capacitores y con el generador apagado alcanza una solución de continua. Con capacitores, o con el generador encendido, avanza paso a paso en el tiempo.

### Nodos

Una tira de cinco agujeros es un nodo: `T14` es 14a–14e y `B14` es 14f–14j. Cada riel es un nodo continuo: `RT+`, `RT-`, `RB+` y `RB-` (T de arriba, B de abajo). Los rieles tienen agujero en 5 grupos de 5 columnas.

La referencia de las tensiones es el borne − de la fuente (`GROUND`). La tierra del enchufe (`EARTH`) es otro nodo: ahí van la masa del osciloscopio, la malla del generador y el borne GND de la fuente. La fuente flota respecto de esa tierra.

### Unidades

Casi todo va en unidades base: V, A, Ω, F, s, Hz y W. Las excepciones:

- Las temperaturas, en °C, y lo que depende de ellas (°C/W, V/°C).
- Las medidas de las carcasas y el arco de los puentes, en mm. Las distancias entre agujeros, en pasos de 2,54 mm.
- La longitud de onda de un LED, en nm.
- La posición vertical de un canal del osciloscopio (`pos`), en divisiones. Los cursores, en fracción de la pantalla, de 0 a 1.
- La fase entre canales y la del análisis AC, en grados. La del generador, en fracción de período, de 0 a 1.
- La ganancia del diagrama de Bode y la atenuación de los ejercicios, en dB.
- La exactitud de un rango del multímetro, en % de la lectura (`pct`) y en dígitos (`dgt`). La tolerancia de un componente, en cambio, va en fracción: 0,05 es ±5 %.

## Convenciones de signo

- Fuente de tensión V(pos, neg): impone v(pos) − v(neg). Su corriente `iV` va de `pos` a `neg` **por dentro** de la fuente, así que una fuente que entrega potencia tiene `iV` negativa.
- Fuente de corriente I(from, to): la corriente va de `from` a `to` por dentro de la fuente. Es decir, entra al circuito por `to`.
- Resistor y capacitor: la corriente va de `a` a `b`.
- Diodo: tensión y corriente van de ánodo a cátodo. En inversa son negativas.
- Transistor: `icQ` e `ibQ` son positivas cuando entran por el colector y por la base. En un PNP en activa son negativas.
- Zener: la ruptura va del cátodo al ánodo. La corriente del zener es la directa menos la de ruptura (`diodeI`), y la potencia suma las dos.
- La potencia de un diodo o un transistor se mide en sus bornes: incluye las resistencias serie.

## Dispositivos no lineales

Diodos y transistores comparten una representación, `Nonlinear`: **junturas**, cuya tensión controla corrientes, y **ramas**, las corrientes que salen de un nodo y entran en otro.

- **Diodo**: una juntura y una rama. Shockley, I = Is·(e^(Vj/(n·Vt)) − 1), con una resistencia serie Rs y un nodo interno entre las dos.
- **Transistor NPN**: dos junturas, B-E y B-C, y tres ramas: la de transporte (C→E) y las dos de base (B→E y B→C).
- **Transistor PNP**: las junturas y las ramas van al revés (E-B y C-B; E→C, E→B y C→B). Las ecuaciones son las mismas.

El transistor usa el modelo de Gummel-Poon de continua, el de los `.model` de SPICE, con los nombres de SPICE en minúscula. Los parámetros que faltan valen lo mismo que en SPICE:

| Parámetro | Qué modela | Si falta |
| --- | --- | --- |
| `nf`, `nr` | coeficientes de emisión | 1 |
| `ise`, `isc` | fugas de baja corriente de B-E y B-C (bajan el β a corrientes chicas) | 0 |
| `ne`, `nc` | coeficientes de emisión de esas fugas | 1,5 y 2 |
| `vaf`, `vaRev` | tensiones de Early directa (VAF) e inversa (VAR) | ∞ |
| `ikf`, `ikr` | codos de alta inyección directa (IKF) e inversa (IKR) | ∞ |
| `rb`, `rc`, `re` | resistencias serie | 0 |

Vt = kT/q queda fija en su valor a 25 °C. Lo que cambia con la temperatura son los parámetros de cada pieza (ver [Componentes](#componentes)).

`Nonlinear.eval` da las corrientes de rama y sus derivadas respecto de cada tensión de juntura, el jacobiano. En el transistor ese jacobiano no es diagonal, por el efecto Early y la alta inyección. La continua y el transitorio lo usan en Newton-Raphson, y el análisis AC, como transconductancias.

Cada juntura tiene una clave (`D1`, `Q1:be`, `Q1:bc`). Con ella se guarda su última tensión, para arrancar la solución siguiente cerca del resultado.

## Continua: MNA y Newton-Raphson

`mna.ts` usa análisis nodal modificado: las incógnitas son las tensiones de los nodos y las corrientes de las fuentes de tensión. Un capacitor es un circuito abierto.

**gmin.** Como SPICE, agrega 1 pS de cada nodo a masa y en paralelo con cada juntura. Sin eso, un nodo flotante haría singular la matriz. A cambio, un circuito abierto no da cero justo, sino unos pA. Lo que queda por debajo de 1 fA, 1 fV o 1 fW es ruido numérico, y `formatSI` lo muestra como 0.

**Cables ideales.** `Netlist.wire` une dos nodos en uno solo, sin resistencia. Lo usa la teoría para los puentes y los cables del generador. Un cable de 1 µΩ no sirve: su conductancia de 1 MS tapa el pS de gmin en el redondeo, y un puente suelto deja singular la matriz. Los cables de la fuente sí quedan en 1 µΩ, para que un puente entre los rieles dé una corriente enorme y no un lazo sin solución.

**Newton-Raphson.** Con un diodo o un transistor el sistema deja de ser lineal. En cada iteración, cada rama se reemplaza por su modelo linealizado, i ≈ ieq + Σ g·vj: una fuente de corriente más transconductancias controladas por las junturas. Dos cuidados evitan que la exponencial lo haga diverger:

- El salto de tensión de cada juntura se limita como en SPICE 3 (`pnjlim`).
- Más allá de 80·n·Vt, la exponencial sigue por su recta tangente.

Converge cuando cada juntura cambia menos de 1e-6 en términos relativos, más 1 nV. Las corrientes finales salen del modelo linealizado de la última resolución, así cumplen la ley de corrientes de Kirchhoff.

## Transitorio

`transient.ts` integra con paso fijo sobre el mismo netlist.

### Modelos de compañía

Cada capacitor se reemplaza por una conductancia Geq en paralelo con una fuente de corriente Ieq, que guarda la historia:

| Método | Geq | Ieq |
| --- | --- | --- |
| Trapezoidal (2.º orden, el habitual) | 2C/h | Geq·v(n) + i(n) |
| Euler implícito (1.er orden, amortigua) | C/h | Geq·v(n) |

El trapezoidal tiene un defecto conocido. Después de un salto brusco (el flanco de una cuadrada, un puente que se saca), la corriente del capacitor oscila de paso a paso, sobre todo si hay constantes de tiempo mucho más cortas que el paso. Por eso, como en SPICE, los 3 pasos que siguen a una discontinuidad van con Euler implícito. Se dan en dos medios pasos de h/2, que tienen la misma Geq = C/(h/2) = 2C/h: así la matriz no cambia.

Una discontinuidad es un flanco de la cuadrada, un ajuste del generador, un cambio de CV a CC o cualquier cambio de conexiones. Este último se detecta comparando una firma con los elementos del netlist, los agujeros de las puntas y la llave y la borna del multímetro.

### Superposición

La matriz no depende de los valores de las fuentes ni de la historia. Se factoriza una sola vez y se guarda la respuesta del circuito a cada entrada por separado, X_j = A⁻¹·e_j. Las entradas son las fuentes, la Ieq de cada capacitor y la corriente de cada rama no lineal. En cada paso, la solución es x = Σ u_j·X_j.

Las ramas no lineales son las únicas entradas que dependen de la solución. Sus corrientes salen de las tensiones de juntura, que se buscan con Newton-Raphson (con `pnjlim`) en un sistema de k×k, con k la cantidad de junturas:

- vj = base + M·f(vj), donde base es la tensión que ponen las demás entradas, f son las corrientes de rama y M es la respuesta de cada juntura a cada rama.
- El residuo es r = v − base − M·f y el jacobiano, J = I − M·G, con G = ∂f/∂vj.
- Arranca desde la solución del paso anterior.

Cada paso cuesta O(N·entradas) en lugar de una eliminación gaussiana O(N³), y así entran miles de pasos por cuadro.

La constante de tiempo de cada capacitor sale de la misma respuesta. Al inyectar 1 A en el capacitor, con los diodos apagados, v = 1/(Geq + 1/R_th), y τ = C·R_th.

### El paso de integración

`Bench.chooseH` toma el más chico de estos:

- 1 ms;
- la pantalla del osciloscopio dividida por 250;
- cada τ del circuito dividida por 16 (con una τ menor que 16 µs, se cuenta como 16 µs);
- el período del generador dividido por 64.

El piso es de 0,25 µs y lo toca solo la pantalla, con bases de 5 µs/div o menos: el circuito, con la τ contada desde 16 µs, no pide menos de 1 µs. Con 16 puntos por τ, el error del trapezoidal queda en ≈ 0,1 %.

El período del generador se divide en una cantidad entera de pasos, y par si la onda no es senoidal, para que los flancos caigan justo en un paso. Por la misma razón, la fase es un contador entero de pasos y no un tiempo.

### Tiempo real y cámara lenta

`Bench.budget` limita los pasos y los milisegundos de CPU por cuadro. Si no alcanzan, la simulación va más lenta que el tiempo real y `speed` dice cuánto. Los tests y el grabador no ponen tope de milisegundos: el resultado no depende de la máquina.

## Pequeña señal: AC y Bode

`ac.ts` reemplaza cada elemento por su admitancia a la frecuencia f:

- Resistor: 1/R. Capacitor: jωC.
- Fuente de tensión: la que se elige como entrada vale 1∠0 V; las demás son un corto. Las de corriente quedan abiertas.
- Diodo: gd = Is/(n·Vt)·e^(Vj/(n·Vt)) en el punto de trabajo, en serie con Rs. Sin punto de trabajo se toma Vj = 0: apagado.
- Transistor: el modelo híbrido-π, que sale del jacobiano de Gummel-Poon. gm = ∂Ic/∂Vbe, rπ = 1/(∂Ib/∂Vbe) y ro = 1/(∂Ic/∂Vce), con rb, rc y re. No lleva las capacidades de juntura: hasta 20 kHz, el máximo de la mesa, no pesan.

El sistema complejo (G + jB)·x = b se resuelve como uno real de 2N × 2N:

```
[G −B] [xr]   [br]
[B  G] [xi] = [bi]
```

En el diagrama de Bode (`bode.ts`), cada punto medido sale de tres lecturas del osciloscopio: la frecuencia, el Vpp de cada canal y la fase. La ganancia es 20·log₁₀(Vsal/Vent), y la fase es negativa si la salida atrasa. La curva teórica es la del libro: valores nominales, sin puntas y con la fuente de laboratorio como masa de señal. La relación CH2/CH1 no depende de los 50 Ω del generador, porque CH1 mide después de ellos.

## Instrumentos

Los instrumentos forman parte del circuito: cargan, caen tensión y tienen error. Los cables también:

| Conexión | Resistencia |
| --- | --- |
| Cable de la fuente, con su contacto | 30 mΩ |
| Punta del multímetro | 50 mΩ |
| Puente del protoboard | 15 mΩ |
| Cable del generador | 50 mΩ |
| Masa de la punta del osciloscopio | 100 mΩ |

### Multímetro

6000 cuentas, con autorango. Como en muchos reales, Ω, prueba de diodos y continuidad comparten una posición de la llave y se alternan con SELECT. Cada función tiene su circuito:

- **V**: 10 MΩ entre VΩ y COM. De ahí sale el efecto de carga del voltímetro.
- **Ω y continuidad**: medición ratiométrica. Una fuente de 1 V alimenta la incógnita a través de una resistencia de referencia, la mitad del fondo de escala, y R = Rref·Vx/(1 V − Vx). La lectura vale en cualquier rango. La continuidad suena por debajo de 30 Ω.
- **Prueba de diodos**: 1 mA, con la tensión a circuito abierto limitada a ≈ 3,2 V por un diodo de recorte contra 2,6 V. Muestra la caída en directa, y OL por encima de 3,000 V, en inversa o con las puntas abiertas.
- **mA**: un shunt de 1,8 Ω (1,8 mV por mA) y un fusible de 440 mA.
- **A**: un shunt de 30 mΩ (30 mV por A) y un fusible de 11 A.

Las bornas mA y A tienen el shunt siempre conectado: medir tensión con la punta ahí es un cortocircuito, como en los reales. El fusible sigue una versión simplificada de la curva I²t, t ≈ k/((I/In)² − 1), a partir del 110 % de su corriente nominal.

**Error.** La exactitud es ±(% de la lectura + dígitos) del rango (`RANGES`). Cada rango tiene una ganancia y un offset propios, que salen de la semilla de calibración y no del orden de uso, y cada lectura suma ruido y redondeo. La suma queda siempre dentro de la especificación.

**Autorango.** Sube cuando la lectura desborda y baja cuando entra en el 90 % del rango anterior. Por esa histéresis, un valor en el último 10 % de un rango también se puede ver en el siguiente, según de dónde venga (`autoRanges`).

**Señales que varían.** Da ≈ 3 lecturas por segundo. Entre una y otra integra, como el conversor de doble rampa de uno real. V⎓ muestra el promedio. V~ muestra el valor eficaz verdadero de la parte alterna, con un ancho de banda de 8 kHz: −1 % a 1 kHz y −30 % a 8 kHz.

### Fuente

0–30 V y 0–3 A, con limitación de corriente:

- En **CV** es una fuente de tensión con 2 mΩ en serie.
- En **CC** es una fuente de corriente con 10 MΩ en paralelo.

Pasa a CC cuando la corriente supera el límite, y vuelve a CV cuando la tensión llega a la programada. En el transitorio, el paso en el que cambia se vuelve a calcular con el otro modelo. Los displays tienen su propia exactitud, ±(0,5 % + 2 díg.), distinta de la del multímetro.

### Generador de funciones

De 0,1 Hz a 20 kHz, con salida de 50 Ω. La amplitud y el offset que se programan son los de circuito abierto («High-Z»): con una carga de 50 Ω llega la mitad. La salida no pasa de ±10 V, así que la amplitud y el offset se recortan entre sí. Con OUTPUT apagado, un relé desconecta la salida.

La malla de su BNC y la masa del osciloscopio van a la tierra del enchufe. Si se apoyan en nodos distintos, esos nodos quedan en corto: es un lazo de masa (`groundLoop`).

### Osciloscopio

Dos canales, 10 × 8 divisiones, con puntas ×10 de 10 MΩ. Las escalas son las de la punta.

**Adquisición.** El banco le pasa una muestra por paso (`push`). Las guarda en un buffer circular, separadas por lo menos un intervalo de muestreo: 10·t/div ÷ 1000. A escalas lentas eso diezma la señal y, como en uno real, una señal rápida puede aparecer con otra frecuencia (alias). La pantalla se arma interpolando 1001 puntos alrededor del disparo, que se ubica con precisión de fracción de muestra: así la traza queda quieta.

**Disparo.** Por flanco, con una histéresis de 0,15 div, en AUTO, NORMAL o SINGLE, con RUN/STOP. En AUTO, si no hay disparo en un barrido más 60 ms, se dispara solo y vuelve a esperar el mismo plazo. A partir de 100 ms/div pasa a ROLL.

**Vertical.** Acoplamiento DC, AC (un pasaaltos de ≈ 7 Hz, τ = 22,7 ms) o GND. El conversor es de 8 bits, 25 niveles por división, con ≈ 0,4 niveles de ruido, y recorta a ±5,12 div.

**Mediciones.** Salen de los puntos ya cuantizados. El promedio y el valor eficaz se calculan sobre períodos enteros si hay al menos dos cruces. Si la señal se sale del conversor, no valen.

**AUTOSET.** Mira los últimos 0,2 s de cada canal, así que necesita más de ≈ 10 Hz para encontrar el período. Elige la escala más fina en la que la señal ocupa ≈ 6 div y entra entera, una base de tiempo que muestra por lo menos 2,5 períodos y el disparo en el nivel medio. Respeta el acoplamiento AC.

## Componentes

Cada pieza es una muestra de su lote: sortea su valor real una vez, dentro de la tolerancia, y lo conserva hasta que se la reemplaza. La temperatura sigue un modelo de primer orden: tiende a 25 °C + P·Rth con una constante de tiempo propia.

Los modelos de diodos y transistores llevan estos campos: `rth`, la resistencia térmica juntura-ambiente (°C/W); `tau`, la constante de tiempo térmica (s); `tjMax`, la temperatura máxima de la hoja de datos, y `tBurn`, la que lo destruye (°C); `tc`, cuánto cambia su tensión directa a corriente constante (V/°C); y los `…Sigma`, la dispersión entre muestras.

### Resistor

- ±5 % de carbón (4 bandas) o ±1 % de metal film (5 bandas).
- El carbón baja de 300 a 500 ppm por °C. El metal film sube de 20 a 50 ppm por °C.
- Rth = 125 °C ÷ potencia nominal: a potencia nominal el cuerpo llega a ≈ 150 °C, típico de un ¼ W.
- Por encima de 230 °C humea y su valor empieza a correrse, un daño que queda. Por encima de 340 °C se quema y queda abierto.

### Diodos y LED

La corriente de saturación se despeja de una tensión directa conocida: `vf` a la corriente `iref`.

- **1N4007**: el modelo SPICE clásico (Is ≈ 7 nA, n ≈ 1,81, Rs ≈ 34 mΩ). Da 0,55 V a 1 mA y 0,91 V a 1 A.
- **LED de 5 mm**: la tensión directa sale del material (AlGaInP el rojo, GaP el verde, InGaN el azul y el blanco). Los de InGaN tienen un n efectivo alto. 20 mA nominales, 30 mA máximos y Rth ≈ 350 °C/W en el encapsulado de epoxi.
- **BZX79-C5V1** (DO-35, 500 mW): de la hoja de datos, Vz de 4,8 a 5,4 V a 5 mA, resistencia dinámica típica ≈ 40 Ω (máxima 60), −0,8 mV/°C, Vf máxima de 0,9 V a 10 mA y Rth = 380 °C/W.

La ruptura del zener es un segundo diodo, del cátodo al ánodo, sobre la misma juntura. Su coeficiente de emisión sale de la resistencia dinámica a la corriente de prueba: rz = n·Vt/Izt + rsz, donde rsz es la parte óhmica.

El brillo de un LED es proporcional a la corriente (vale 1 con 20 mA y la juntura a 25 °C) y cae ≈ 0,5 % por cada °C de la juntura. Al pasar `tBurn` la pieza queda abierta; en un LED, lo que se corta es el hilo de oro.

### Capacitores

- **Cerámicos** (X7R, ±10 %) hasta 470 nF y **electrolíticos** (±20 %) desde 1 µF.
- ESR de un electrolítico = tan δ/(ωC) a 1 kHz, con tan δ ≈ 0,14.
- La lata es la típica de 25 V, y de 16 V en el de 1000 µF. Su Rth sale de la convección natural sobre la superficie, con h ≈ 12 W/m²·K.
- Polarizado al revés, el óxido del ánodo conduce como un diodo, que se modela en paralelo con el ánodo en la pata −. Da ≈ 3 µA de fuga con la polaridad correcta y ≈ 1 mA con 1,5 V al revés, que crece rápido de ahí en adelante.
- Se calienta con esa fuga y con la ESR. Por encima de 125 °C se infla, abre la válvula del techo y queda abierto. Hace falta una fuente que entregue corriente: con los 50 Ω del generador solo se entibia.

### Transistores

- **2N2222A** (PN2222A): el modelo SPICE de la hoja de datos de Fairchild (Is = 14,34 fA, BF = 255,9, VAF = 74 V, IKF = 0,28 A). TO-92 de 625 mW, Rth = 200 °C/W, Ic máxima de 600 mA y Vceo de 40 V.
- **BC547B**: el modelo SPICE de Philips del BC546B, que es el mismo chip (los BC546, 547 y 548 se separan por la tensión de ruptura). 500 mW, Rth = 250 °C/W, Ic máxima de 100 mA, Vceo de 45 V y hFE del grupo B de 200 a 450.

No llevan las capacidades de juntura. La dispersión de β entre muestras es la que dejan los rangos de hFE de las hojas de datos.

**Temperatura.** A corriente de colector constante, Vbe baja 2 mV/°C. Correrla δ voltios es escalar Is por e^(−δ/(nf·Vt)) y la fuga Ise por e^(−δ/(ne·Vt)). El β sube con (T/T0)^XTB: como en SPICE, BF se multiplica por ese factor e Ise se divide. El modelo de Philips trae XTB = 0, es decir, un β fijo, pero la curva de hFE de la hoja de datos sube ≈ 1,5 veces de 25 a 125 °C. Por eso los dos usan XTB = 1,5: (398,15/298,15)^1,5 = 1,54.

**Pinout.** Mirando la cara plana, de izquierda a derecha, el BC547B es C-B-E y el 2N2222A, E-B-C. Al cambiar uno por otro la cápsula queda en su lugar, así que el colector y el emisor cambian de tira.

**Región de trabajo** (`bjtRegion`), para la tabla del panel:

- **En corte**: menos de 1 µA de colector.
- **Activo inverso**: Vce del signo contrario al normal. Pasa con un TO-92 dado vuelta: el emisor hace de colector, con la β inversa (de 6 a 8 en estos modelos).
- **Saturado**: |Vce| por debajo de ≈ 0,3 V.
- **Activo**: el resto.

Las curvas de salida (`outputCurve`) fijan la corriente de base con una fuente de corriente y la Vce con una de tensión.

### Potenciómetro

Lineal, ±20 %, de la serie de 16 mm (WH148, Alpha RV16). El cursor divide la pista en dos resistencias: 0 es junto a la pata a y 1, junto a la b. En los topes queda la resistencia residual de la hoja de datos, 0,5 % del valor y 5 Ω como mínimo: no llega a ser un corto.

## Teoría, realidad y banco gemelo

El banco da tres versiones del mismo circuito:

- `theory()`: valores nominales, piezas sanas, fuente ideal y ningún instrumento. Es la cuenta del libro.
- `truth()`: las muestras reales, con su temperatura y su daño, sin el multímetro.
- `twin()`: otro banco con las mismas muestras, pero sanas, a temperatura ambiente y puestas como en el circuito original. La fuente y el generador conservan sus ajustes y arrancan apagados. Sirve para simular una medición sin tocar la mesa del alumno.

`sampler` recibe cada muestra que ve el osciloscopio antes del acoplamiento y del conversor. Con eso se calculan las referencias.

## Ejercicios

Un ejercicio es solo datos: circuito, semilla, valores elegidos y consignas. De la semilla salen los valores nominales, que quedan ocultos, y las muestras reales. Por eso el link `?ejercicio=<circuito>-<semilla>` arma siempre el mismo circuito.

`templates.ts` tiene una plantilla por circuito guía, menos el divisor con potenciómetro, que no tiene modo ejercicio. Cada una sortea valores hasta que el punto de trabajo es razonable: la fuente en CV, corrientes medibles, resistores tibios (hasta 80 mW en un ¼ W) y transistores lejos de su potencia máxima. Cambiar las listas o los límites de una plantilla cambia lo que arman los links ya compartidos.

### La referencia

La respuesta de referencia no sale de la fórmula del libro: sale de simular la medición en el banco gemelo. El voltímetro carga el circuito, el amperímetro va en serie con su shunt, el generador tiene sus 50 Ω y las puntas del osciloscopio, sus 10 MΩ.

Las lecturas válidas forman un intervalo. Por ejemplo, va de recién conectado a régimen térmico, porque los componentes cambian al calentarse. A ese intervalo se le suma la exactitud del instrumento:

- **Multímetro**: ±(% + dígitos) del rango más grueso en el que el autorango puede mostrar ese valor. En una cuenta, las exactitudes relativas se suman.
- **Osciloscopio**: los niveles del conversor y la separación entre puntos de la pantalla (los cursores), con escalas razonables: la señal ocupa hasta 5 divisiones y la base de tiempo muestra el fenómeno entero.

La tolerancia no depende de cómo dejó el alumno los instrumentos. Si dependiera, un rango grueso «compraría» tolerancia.

| Consigna (`TaskSpec`) | Cómo se mide | Tolerancia |
| --- | --- | --- |
| `dmm` | V entre dos puntos, I en lugar de un puente, o R del componente aislado con la fuente apagada | la del multímetro; en Ω valen con y sin los 0,1 Ω de las puntas (REL) |
| `calc` | P = V·I o R = V/I, con dos lecturas | la suma de las dos; para P también valen V²/R e I²·R |
| `beta` | Ic/Ib, con Ib en serie o como la tensión sobre RB dividida por RB | la suma de las lecturas |
| `atCurrent` | se ajusta la fuente hasta la corriente pedida y se lee una tensión | la del amperímetro más su última cifra, los pasos de 10 mV de la fuente y la del voltímetro (o la del display de la fuente) |
| `tau`, `capFromTau` | cursores hasta el 63,2 % del salto; C = τ/(R + 50 Ω) | ±2 puntos y ±1,5 niveles en la pendiente; para C, también el óhmetro |
| `fc` | donde CH2/CH1 = 0,707, o donde la fase es −45° | la del método más impreciso: ±2 niveles en cada Vpp, o ±1,5 en cada cruce por cero |
| `phase` | cursores entre los cruces por cero | ±2 puntos y ±1,5 niveles en cada cruce |
| `atten`, `gain` | Vpp de CH1 y de CH2 | ±2 niveles en cada uno |
| `slope` | dos atenuaciones, repartidas en las décadas entre f1 y f2 | la suma de las dos, repartida igual |
| `ripple` | Vpp de la salida, en DC o en AC | ±3 niveles: los dos extremos y el ruido |
| `avg` | V⎓ sobre una señal que varía | la del multímetro |

`fc`, `phase`, `atten` y `slope` salen del análisis AC. `gain`, `ripple` y `avg` simulan el circuito en el tiempo: la ganancia incluye la distorsión que haya a esa amplitud.

### La constante de tiempo

Con la cuadrada en régimen periódico y un solo capacitor, la subida es v(t) = Vh + (v0 − Vh)·e^(−t/τ):

- τ = C·R_Thévenin.
- Vh y Vl son las tensiones de Thévenin con el generador arriba y abajo.
- v0 = Vl + (Vh − Vl)·e/(1 + e), con e = e^(−T/(2τ)), es la tensión al empezar la subida.

Con cursores se mide el tiempo hasta el 63,2 % del salto, que puede ser el que programa el generador o el que se ve en CH2. Si el semiperíodo no alcanza para cargar el capacitor del todo, los dos difieren. El intervalo aceptado incluye ambos y τ.

### Los errores típicos

Si la respuesta queda afuera, `judge` busca primero un error de prefijo (mil, un millón o mil millones de veces) y después el de signo, cuando el signo importa. En V e I depende de cómo se apoyen las puntas, y la fase y los dB se piden como atraso y atenuación: ahí no cuenta.

Después compara con los errores conocidos de cada consigna. Algunos son la magnitud de otro componente, la tensión de la fuente, otra tensión de la fuente que la pedida, el 50 % en vez del 63,2 %, ω en vez de f, olvidarse los 50 Ω del generador y el valor eficaz en vez del pico a pico. Si nada coincide, dice si la respuesta está cerca (hasta tres veces la tolerancia) o lejos.

## Armado libre

`freebuild.ts` son funciones puras sobre un circuito. Cada edición devuelve otro circuito y no toca el de entrada, así que deshacer es una pila de instantáneas.

`validateFree` es la puerta de entrada de los links: exige todo lo que la bandeja y el panel garantizan al armar a mano.

- Hasta 60 piezas y puentes, 80 caracteres de título y 2000 de consignas.
- Las piezas de dos patas llegan hasta 10 agujeros. El TO-92 va en tres columnas seguidas de una fila y el potenciómetro, en columnas salteadas: n, n + 2 y n + 4. Los dos pueden ir en cualquier sentido.
- Los agujeros `RT+:2` y `RB-:2` son de los cables de la fuente.
- No puede haber dos cosas en un agujero, contando el cuerpo del potenciómetro y las pinzas del generador. Las puntas del osciloscopio no ocupan.
- Los valores, los tipos y los ajustes tienen que ser de los que ofrece el panel.

**El cuerpo del potenciómetro.** La carcasa del WH148 mide 17 mm de ancho y va de 8,8 mm delante de las patas (la cara de montaje) a 2,2 mm detrás (la tapa). Tapa los agujeros cuyo centro cae dentro de esa proyección, centrada en la pata del cursor. Con la pata a en la columna menor, «delante» es hacia la fila j y el riel − de abajo, donde está el alumno; con la a en la mayor, está girado 180°. El buje y el eje quedan a ≈ 9 mm de altura y no tapan nada, y los 4 mm libres debajo de la carcasa no se aprovechan. Lo que cae fuera del protoboard no ocupa, así que entra en cualquier fila.

**Editar sin reiniciar.** `Bench.editCircuit` acepta el circuito editado sin apagar la mesa. Cada pieza tiene una clave: clase, id, muestra y valor. Mientras no cambia, sigue siendo la misma pieza, con su temperatura y su carga. Las que salen se guardan (hasta 100) y, si vuelven al moverlas o al deshacer, son las mismas.

**Copias.** La copia de un circuito guía pasa la orientación de cada pieza a sus patas y les da muestras nuevas. La copia de un práctico compartido conserva las muestras. Si tenía los valores tapados, vuelve a sortear antes de destaparlos: si no, copiarlo mostraría las respuestas.

## Sorteos y links compartidos

Un link promete armar siempre el mismo circuito, con los mismos valores reales. Esa promesa depende de detalles del código que no se pueden cambiar:

- **El generador de números** (`rng.ts`, mulberry32) y el orden en que cada pieza consume sus sorteos. Por ejemplo, solo los zener sortean Vz: un sorteo más en los otros diodos correría todos los que siguen.
- **Los circuitos guía y los ejercicios** sortean todas las piezas de una misma secuencia, en el orden de `SAMPLE_ORDER` y, dentro de cada tipo, en el de la lista de piezas. Un tipo nuevo va al final.
- **Los circuitos libres** sortean cada pieza por separado, a partir de la semilla del circuito, su id y su número de muestra. No importan las otras piezas ni el orden. El número de muestra solo crece: así una pieza nueva no repite los valores de otra que se sacó.

`samples.test.ts` y `freebench.test.ts` fijan los valores. Si cambia el de un ejercicio o el de un circuito libre, el cambio rompe links ya compartidos. `samples.test.ts` controla además dos cosas que no están en ningún link: cuáles son los 11 primeros circuitos guía y las muestras de la práctica guiada.

### Formato v1

El circuito entero va en la URL, sin backend: `?practico=1.<datos>` y `?armado=1.<datos>`. Los datos son un JSON de claves cortas, comprimido con deflate-raw y escrito en base64url sin relleno.

```
{ s: semilla, n: próxima muestra, t: título, c: [consignas], h: 0|1 (valores tapados), v: [vset, iset],
  p: [[tipo, id, muestra, [agujeros en el orden de LEGS], ...valor]],
  j: [[id, a, b, color, puesto 0|1]],
  g: [pinza roja|"", pinza negra|"", onda, freq, vpp, offset],
  o?: [ch1|"", ch2|"", masa|"", tdiv, hpos, [vdiv, pos, on, acopl], [vdiv, pos, on, acopl], [src, nivel, flanco]] }
```

| Tipo | Pieza | Valor |
| --- | --- | --- |
| `r` | resistor | nominal, tolerancia, potencia |
| `d` | diodo o LED | tipo |
| `c` | capacitor | nominal |
| `q` | transistor | tipo |
| `p` | potenciómetro | nominal, posición del cursor |

- Los agujeros de cada pieza van en el orden de `LEGS`: a y b en un resistor y en un capacitor; ánodo y cátodo en un diodo; C, B y E en un transistor; a, cursor y b en un potenciómetro. En un electrolítico, a es la pata +: invertir ese orden daría vuelta los capacitores de los links ya compartidos.
- Las magnitudes van en unidades base y la tolerancia, en fracción. La posición del cursor va de 0, junto a la pata a, a 1, junto a la b.
- En el osciloscopio, `pos` va en divisiones, y positiva sube la traza. `hpos` va en s, y positiva corre el disparo a la izquierda.
- El color de un puente es un índice: rojo, negro, amarillo, verde, azul, naranja y blanco, en ese orden.
- Los puentes llevan su id, porque las consignas los nombran («quitá JL»), pero no su arco: sale de la geometría (`jumperArc`).
- Lo que el esquema no tiene (id del circuito, grupo, descripción) vuelve con los valores de `emptyFree`.
- Una muestra que falta vale 0, y un cursor que falta va al medio.

**El esquema v1 queda fijo para siempre.** Si el formato cambia, sube la versión y se agrega un caso; una versión vieja nunca se reinterpreta. Lo cuidan los links guardados en `share.fixtures.ts`.

**Lo que llega en un link es entrada no confiable.** `decodeCircuit` revisa los tipos y los largos antes de armar nada, corta el texto a los 100 000 caracteres y lo inflado a los 64 KB (un circuito máximo ocupa ≈ 10 KB) y pasa el resultado por `validateFree`. Cualquier falla sale como `ShareError`, con el mismo aviso para el alumno; el motivo queda para el diagnóstico. Del otro lado, `encodeCircuit` nunca da un link de un circuito inválido.

Al abrir la mesa, si la URL trae más de uno, manda `practico`, después `armado` y después `ejercicio`. En el teléfono no hay edición, así que un link de armado abre como práctico.
