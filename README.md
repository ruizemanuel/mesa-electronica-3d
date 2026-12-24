# Mesa de electrónica · SimReady

**Demo: <https://mesa-electronica-3d.vercel.app>** · [Novedades de cada versión](https://github.com/ruizemanuel/mesa-electronica-3d/releases)

Mesa de trabajo 3D en el navegador para practicar mediciones reales de **tensión, corriente, resistencia y potencia** con un multímetro digital y una fuente de laboratorio, y para ver **señales** con un **osciloscopio de 2 canales** y un **generador de funciones**, sobre circuitos armados en un protoboard: resistores, **diodos y LED**, **zener**, **capacitores**, **transistores** y **potenciómetros**.

El entorno (mesa, lámpara, herramientas, taza, silla) usa assets **OpenUSD de [NVIDIA SimReady](https://huggingface.co/datasets/nvidia/simready-assets)** (CC-BY-4.0), convertidos a GLB. Los instrumentos y el protoboard están modelados a escala real y son interactivos.

## Cómo correrlo

```bash
pnpm install
pnpm dev          # http://127.0.0.1:5173
pnpm test         # tests de la física (MNA, transitorio, AC, diodos, capacitores, instrumentos, térmica, fusibles) y de la corrección de ejercicios, del armado libre y de los links de prácticos
pnpm build
pnpm check:comments [ref]   # ¿en src/ y tools/ cambiaron solo comentarios o tipos contra ref (HEAD si no se da)? Sale con 0 si es así, con 1 si cambió el código y con 2 si no pudo comprobarlo; mira solo los .ts, .mjs y .js: ni el CSS, ni Python, ni lo que está en otras carpetas
```

Los GLB ya convertidos y comprimidos están en `public/models/` (5,7 MB en total). Para regenerarlos o agregar otros assets:

```bash
python -m venv .venv
.venv/Scripts/python -m pip install usd-core pillow numpy   # (Linux/mac: .venv/bin/python)
pnpm assets:fetch     # baja de Hugging Face los assets de tools/assets.json (~550 MB a .cache/)
pnpm assets:convert   # USD -> GLB crudo con texturas reducidas, en .cache/glb/ (~26 MB)
pnpm assets:optimize  # meshopt + texturas WebP, en public/models/ (~5,7 MB + versión liviana de la mesa)
```

Los tres aceptan los ids de los assets a procesar (`pnpm assets:convert lamp_table_bedside_a01`); sin ids, van todos.

La compresión usa [glTF Transform](https://gltf-transform.dev) y three.js la decodifica con `MeshoptDecoder`, sin archivos wasm aparte. La geometría de escritorio no se simplifica. Para celulares se genera además `furniture_workbench_standard_e01.lite.glb`: la chapa perforada pasa de 371 mil a 73 mil triángulos, con normales planas recalculadas (el USD trae los bordes de los agujeros suavizados y, sin eso, la simplificación deja un sombreado en estrella).

## Celulares y rendimiento

- **Calidad según el dispositivo:** las pantallas táctiles y los equipos de gama baja (el navegador informa 4 GB de memoria o menos, o 2 núcleos o menos) usan la mesa liviana, sombras de 2048 px y resolución de hasta 1,5×. Si un equipo no detectado igual anda lento (menos de 28 FPS ya en la resolución mínima), la app pasa sola a la versión liviana, sin recargar. Se puede forzar con `?calidad=alta` o `?calidad=baja`.
- **Vertical y horizontal:** en vertical el panel va debajo de la vista 3D; acostado, al costado y más angosto.
- **Resolución adaptativa:** mide los FPS y baja o sube la densidad de píxeles de a 0,25 para mantener la fluidez.
- **Sombras a demanda:** el mapa de sombras solo se recalcula cuando se mueve algo que proyecta sombra (puntas, perillas, cables), no al mover la cámara.
- **Táctil:** para apoyar una punta se apoya el dedo y se arrastra; la mira va 64 px por encima del dedo y la punta se apoya al soltar. Las perillas se giran arrastrando y los textos de ayuda cambian a gestos táctiles.

- **Pantalla del osciloscopio a demanda:** el canvas de 800×480 se redibuja solo si cambió algo, y con un ritmo que depende de cuánto se ve: nada si queda fuera de cuadro, unas 6 veces por segundo si se ve chiquito y 15–25 si está cerca o si la copia del panel está a la vista.
- **Presupuesto de simulación:** el análisis transitorio tiene un tope de pasos y de milisegundos por cuadro (más bajo en calidad liviana). Si una señal muy rápida no entra, la simulación va en cámara lenta (el panel lo indica); en el osciloscopio no se nota.

Medido en un Moto G32 (Adreno 610): de 13 FPS a unos 30–35 en la vista general y 55 en las vistas cercanas; con el osciloscopio y el generador, 35 en la vista general y 53 en la del osciloscopio.

`tools/usd_to_glb.py` compone el stage completo con `usd-core` (referencias, payloads, variantes e instancias), descarta las mallas de colisión y guía, pasa de Z-up a Y-up, lee los materiales `UsdPreviewSurface` (albedo / ORM / normal + `UsdTransform2d`) y hornea el tiling en las UV.

## Video showcase

`tools/record-showcase.mjs` graba un video de demo cuadro a cuadro (1920×1080, 60 fps, H.264) manejando la app con Playwright en modo `?capture`: el tiempo de la simulación avanza solo cuando el grabador pide un cuadro, así el resultado es fluido aunque cada cuadro tarde más en renderizarse. Necesita Chrome instalado y `ffmpeg` en el PATH.

```bash
pnpm dev                     # en otra terminal
pnpm record                  # -> media/showcase.mp4
pnpm record:preview          # cuadros sueltos en media/preview/ para revisar encuadres
pnpm record:led              # -> media/led.mp4: clip de 11 s del LED que se quema sin resistencia
pnpm record:osc              # -> media/osciloscopio.mp4: clip de 18 s del filtro RC con barrido de frecuencia
pnpm record:bjt              # -> media/transistores.mp4: clip de 21 s del emisor común (ganancia, recorte y AUTOSET)
pnpm record:novedades        # -> media/novedades.mp4: clip de 39 s de la v0.5.0 (un ejercicio corregido y el emisor común)
pnpm record:armado           # -> media/armado.mp4: clip de 34 s de la v0.6.0 (armado libre y práctico compartido)
pnpm record:recorrido        # -> media/recorrido.mp4: clip de 30 s de la v0.7.0 (el recorrido de la primera visita)
node tools/record-showcase.mjs --url tu-dominio.app   # texto de la placa final
```

Cualquiera acepta además `--preview`, `--app <url>` (otra dirección de la app, con `?capture`), `--out`, `--fps` y `--chrome <ruta>`.

La imagen de vista previa del link (`public/og.jpg`, 1200×630) también sale de la escena real: con `pnpm dev` corriendo, `node tools/og-image.mjs` la regenera; con `OG_CAM='[[x,y,z],[tx,ty,tz]]'` se prueba otra cámara (posición y punto al que mira, en metros) sin tocar el código.

## Qué se simula (y con qué precisión)

| Parte | Modelo |
|---|---|
| Circuito | Análisis nodal modificado (MNA) exacto, con gmin de 1 pS como SPICE. Cables, puentes y puntas tienen su resistencia (30 / 15 / 50 mΩ). Con diodos y transistores, el sistema no es lineal: se resuelve con **Newton-Raphson**, linealizando cada juntura en cada iteración y limitando el paso de tensión como SPICE (`pnjlim`). Cada paso arranca desde la solución anterior, así converge en 1 o 2 iteraciones. |
| Análisis transitorio | Con capacitores o con el generador encendido, el circuito se integra en el tiempo con un **paso propio**, más fino que los 20 ms del bucle: 64 puntos por período de la señal, 250 por pantalla del osciloscopio y 16 por constante de tiempo (de 0,25 µs a 1 ms). Cada capacitor se reemplaza por su **modelo de compañía con integración trapezoidal**; después de cada discontinuidad (flanco de la cuadrada, puente que se saca, cambio CV/CC de la fuente) se dan pasos de **Euler implícito**, en medios pasos para que la matriz no cambie, y así no aparece el *ringing* del trapezoidal. Con el generador, el período se divide en una cantidad entera de pasos para que los flancos caigan justo al principio de uno. La matriz se factoriza una vez por cuadro y se guarda la respuesta a cada entrada (fuentes, historia de cada capacitor, corriente de cada juntura): cada paso es una superposición y **Newton-Raphson se resuelve solo en las junturas** (un sistema de k×k). Cuesta ≈ 0,7 µs por paso en una PC, así entran miles por cuadro. |
| Capacitores | **Cerámicos** X7R (1 nF – 470 nF, ±10 %, con su código «104») y **electrolíticos** (1 µF – 1000 µF, ±20 %, 25 V o 16 V) con ESR = tan δ / ωC y la lata del tamaño real. El electrolítico tiene **polaridad**: al revés conduce como un diodo (≈ 1 mA con 1,5 V inversos) y se calienta según la superficie de la lata; arriba de 125 °C se infla y queda abierto. Con los 200 mA del generador solo se entibia. Se pueden descargar (un corto con el destornillador). |
| Generador de funciones | Senoidal, cuadrada y triangular de 0,1 Hz a 20 kHz, amplitud hasta 20 Vpp y offset ±10 V (se recortan entre sí). **Salida de 50 Ω**: en el RC se suma a R en la constante de tiempo; en el pasabajos, la fc medida contra la amplitud programada da un poco menor que la teórica (comparando con CH1, que mide la entrada real del filtro, no). La masa del BNC va a la **tierra del enchufe**. |
| Osciloscopio | 2 canales, 8 bits (25 niveles por división, con ruido de medio nivel), recorte a ±5 div, puntas ×10 de **10 MΩ**. Base de tiempo de 1 µs a 1 s/div (ROLL desde 100 ms/div), posición horizontal, **disparo por flanco** con histéresis e interpolado a fracción de muestra (la traza queda quieta), modos AUTO / NORMAL / SINGLE y RUN/STOP. Acoplamiento DC, AC (≈ 7 Hz) o GND. **Mediciones** (Vpp, promedio y eficaz sobre períodos enteros, frecuencia y **fase** entre canales), **cursores** de tiempo (con la tensión de la traza en cada uno) y de tensión, y **AUTOSET**. Su masa también es la del enchufe: apoyar la pinza en un nodo que no es la masa del generador lo cortocircuita (**lazo de masa**), y el panel lo advierte. |
| Resistores | Valor real dentro de la tolerancia (±5 % carbón, ±1 % metal film), coeficiente térmico (carbón ≈ −400 ppm/°C, metal ≈ +35 ppm/°C), modelo térmico de 1.er orden (~150 °C a potencia nominal), humo arriba de 230 °C, se quema (abierto) a 340 °C. Código de colores IEC 60062. |
| Diodos | Modelo de Shockley `I = Is·(e^(V/nVt) − 1)` con resistencia serie. **1N4007** con el modelo SPICE clásico (0,55 V a 1 mA, 0,91 V a 1 A). Cada muestra tiene su propia Vf dentro de la dispersión del lote, la Vf baja ≈ 2 mV/°C al calentarse y hay modelo térmico de 1.er orden (Rth 50 °C/W). |
| LED de 5 mm | Rojo (Vf ≈ 1,8 V), verde (2,1 V), azul y blanco (≈ 3 V) a 20 mA, máximo 30 mA. El brillo sigue a la corriente y cae con la temperatura de juntura. Rth ≈ 350 °C/W: a 20 mA queda tibio; sin resistencia, con la fuente limitada a 0,5 A, la juntura pasa los 170 °C en medio segundo y se abre. Con la prueba de diodos (1 mA) se prende apenas, como uno real. |
| Zener BZX79-C5V1 | La ruptura es una segunda exponencial, del cátodo al ánodo, con la resistencia dinámica de la hoja de datos: 5,1 V a 5 mA (cada muestra dentro de 4,8–5,4 V, el rango del C5V1), rz ≈ 40 Ω y −0,8 mV/°C. En directa conduce como un diodo común. 500 mW, Rth 380 °C/W. |
| Transistores BC547B y 2N2222A | **Gummel-Poon de continua** (el `.model` de SPICE: efecto Early, fugas de base y alta inyección) con los modelos de los fabricantes (Philips para el BC547B, Fairchild para el 2N2222A) y sus resistencias internas. Cada muestra tiene su β dentro del rango de hFE de la hoja de datos (BC547B: 200 a 450) y su Vbe dentro de la dispersión del lote. Al calentarse, Vbe baja 2 mV/°C y β sube (XTB = 1,5: ≈ 1,5 veces de 25 a 125 °C, como en las curvas de las hojas de datos); modelo térmico de 1.er orden (Rth 250 y 200 °C/W, τ ≈ 15 s), se quema (abierto) a 260 °C. El transitorio usa el mismo modelo, y el análisis AC lo linealiza en el punto de trabajo (gm, rπ y ro). Desde el panel se cambia el tipo, cada uno con su pinout. |
| Potenciómetro lineal | Pista de carbón con su valor real dentro de ±20 % (serie de 16 mm, de 1 kΩ a 1 MΩ) y la resistencia residual de los topes (0,5 %, mínimo 5 Ω); el cursor la divide en dos. Se gira en la mesa (arrastrando o con la rueda) o con el slider del panel. |
| Fuente 0–30 V / 0–3 A | Regulación CV/CC con límite de corriente, R de salida 2 mΩ, displays con su propio error ±(0,5 % + 2 díg.). Al girar una perilla muestra el valor programado. |
| Multímetro 6000 cuentas | Con señales que varían integra durante cada lectura: **V⎓ muestra el promedio** y **V~ el valor eficaz verdadero** (TRUE RMS) de la componente alterna, con un ancho de banda de ≈ 8 kHz (−1 % a 1 kHz). V⎓ con **10 MΩ** de entrada (efecto de carga real), Ω ratiométrico (incluye los 0,1 Ω de las puntas, de ahí que exista REL), **prueba de diodos** con fuente de 1 mA y tensión a circuito abierto limitada a ≈ 3,2 V (muestra la caída hasta 3,000 V y OL en inversa), mA con shunt de 1,8 Ω y fusible de 440 mA, 10A con 0,03 Ω y fusible de 11 A. Como en muchos multímetros reales, Ω, ▶| y ·))) comparten una posición de la llave y se alternan con **SELECT**. Autorango con histéresis, ~3 lecturas/s, calibración fija por rango y ruido de ±1 cuenta. |
| Errores reales | Medir con la punta en la borna de corriente es un corto (y quema el fusible si la fuente lo permite), alerta **LEAd**, V~ sobre continua da ≈ 0, Ω con el circuito energizado da lecturas inválidas, Ω en circuito incluye los caminos en paralelo. |

La potencia no la mide un multímetro: se anota V e I en el **cuaderno de mediciones** y la calculadora hace P = V·I, con la incertidumbre que suman los dos instrumentos.

## Recorrido de la primera visita

En la primera visita la mesa ofrece hacer una medición guiada de un minuto: girar la llave del multímetro, apoyar las dos puntas sobre R1 y prender la fuente, hasta leer 5 V.

- **Se hace en la mesa.** Un anillo marca el punto y la tarjeta dice qué hacer. Vale cualquier orden, y también hacerlo desde el panel. «Hacelo por mí» cumple el paso con las mismas acciones de la mesa.
- **El final muestra lo que marca el multímetro.** Si la fuente está prendida y no hay lectura (HOLD, 0 V, límite de corriente), avisa en vez de felicitar.
- **Aparece una sola vez**, y nunca con un link compartido. Es lo único que la app guarda en el navegador (`localStorage`). Se repite con «Hacer el recorrido», en la sección «Controles» del panel.

## Circuitos

Ley de Ohm, serie (divisor), paralelo, mixto y **efecto de carga del voltímetro** (divisor de 4,7 MΩ: en teoría 5,00 V, el instrumento lee ≈ 4,05 V). Para medir corriente se quita un **puente** y el multímetro se pone en serie, como en un protoboard real. En el **divisor con potenciómetro** (10 kΩ) el cursor toma de 0 a 5 V; con una carga de 10 kΩ en la salida, la tensión ya no es la calculada.

Con diodos:

- **LED con resistencia limitadora**: 330 Ω y un LED rojo a 5 V (≈ 9 mA). El puente J3 cortocircuita la resistencia: con 0,5 A de límite el LED se quema; con 25 mA la fuente entra en CC y sobrevive. El color se cambia en el panel (misma R, distinta corriente).
- **Diodo en directa e inversa**: 1N4007 con 1 kΩ. Se puede **dar vuelta** desde el panel; con la prueba de diodos se encuentra el cátodo.
- **Curva I-V**: LED (o 1N4007) con 100 Ω ±1 %. Se mide Vd y V_R a distintas tensiones de la fuente, se anotan en el cuaderno y la tarjeta **Curva I-V** arma el gráfico (I = V_R / R, o la corriente medida en serie), con el modelo nominal superpuesto. Compara hasta tres componentes.
- **Regulador con zener**: un BZX79-C5V1 en inversa con 470 Ω. La fuente va de 7 a 12 V y la salida apenas se mueve (regulación de línea); con carga, la corriente sale de la que iba al zener, hasta que deja de conducir. Para medir Vz como la hoja de datos, se ajusta la fuente hasta que pasen 5,00 mA.
- **Rectificador de media onda con filtro** (parte 2): el generador hace de transformador (50 Hz, ±10 V), un 1N4007, 4,7 kΩ de carga y un electrolítico de 47 µF que se desconecta quitando un puente. Se ve la media onda pura y, con el capacitor, el ripple (con CH2 en acoplamiento AC). La fórmula ΔV ≈ I/(f·C) da ≈ 0,8 V y el ripple medido ≈ 20 % menos: es una cota, porque el capacitor se recarga antes de terminar el período. Se puede cambiar C y R, y dar vuelta el electrolítico.

Capacitores y señales:

- **Carga y descarga RC**: una cuadrada de 0 a 5 V sobre 10 kΩ y 100 nF. Con los cursores de tiempo se mide τ en el 63,2 % del salto (≈ 1 ms, más los 50 Ω del generador). A 1 kHz ya no le da el tiempo de cargarse.
- **Filtro RC pasabajos**: 1 kΩ y 100 nF (fc ≈ 1,59 kHz). Se barre la frecuencia y se busca dónde la salida cae al 70,7 % y atrasa 45° (el osciloscopio mide la fase); a 10 × fc, −20 dB. Comparando con CH1 los 50 Ω del generador no cuentan (CH1 mide la entrada real del filtro); comparando con la amplitud programada, sí, y la fc da menor. Con una cuadrada, el filtro redondea los flancos.

Transistores:

- **Transistor como llave de un LED**: un BC547B con RB en la base. Saturado, Vce ≈ 0,06 V y Ic/Ib ≈ 22, muy por debajo de su β: la corriente la fija el colector. Quitando el puente de la base se corta; con RB de 220 o 470 kΩ sale de saturación y el LED brilla menos. Si lo cambiás por un 2N2222A (pinout E-B-C) en los mismos agujeros, el colector y el emisor quedan cambiados de tira y el LED brilla mucho menos (activa inversa) hasta que lo das vuelta.
- **Amplificador emisor común**: polarización con divisor, RC = 4,7 kΩ y RE = 1 kΩ, y la senoidal del generador entrando por un capacitor de 470 nF. La salida es ≈ 4,5 veces más grande e invertida (RC / (RE + re), casi sin depender de β); arriba de ≈ 1,3 Vpp se recorta abajo (saturación) y arriba de ≈ 2,5 Vpp también arriba (corte). A 20 Hz la ganancia cae por el capacitor de entrada.
- **Curvas de salida**: P1 fija Ib y P2, la resistencia de colector (y con ella Vce). Con Vce, Ic e Ib anotados en el cuaderno, la tarjeta **Curvas de salida** arma hasta tres curvas, con la del modelo nominal superpuesta: región activa, saturación y efecto Early. A 80 mW el transistor se calienta ≈ 20 °C y β sube mientras medís.

En los circuitos con generador, el osciloscopio arranca con las puntas puestas y escalas razonables (como lo dejaría un ayudante de laboratorio); las puntas y la pinza de masa se pueden mover como las del multímetro. Con «Ver valores teóricos» el panel muestra τ, fc, ganancia y fase o ripple con los valores nominales y con los reales.

En 3D, el electrolítico tiene la funda con la franja del negativo y la válvula en cruz del techo (que se abomba si se infla); el cerámico, su gota naranja con el código impreso.

En 3D, los transistores son TO-92 con la cara plana y el código impreso, el zener es de vidrio (DO-35) con su banda, y el potenciómetro es el de 16 mm de los kits (WH148): va parado y el eje estriado gira con el cursor.

En 3D, el LED de 5 mm tiene la pata del ánodo más larga (el sobrante queda como codo al calzarla en el protoboard), el borde plano del lado del cátodo y el marco interno visible a través del epoxi; encendido, el epoxi emite, aparece un halo y una luz ilumina la placa. El 1N4007 tiene la banda del cátodo y la leyenda impresa.

## Ejercicios con corrección automática

Cada circuito guía (salvo el divisor con potenciómetro) tiene un **modo Ejercicio** (selector «Práctica guiada / Ejercicio» del panel): los valores de los componentes salen al azar y quedan **tapados** (los resistores llevan una cinta de papel con su nombre, como hace un docente; los capacitores, sin su código ni su valor impreso; el panel y las etiquetas no muestran valores ni temperaturas). Hay consignas del tipo «medí la potencia en R2», «medí τ», «encontrá fc», «¿cuántos dB atenúa a 12 kHz?», «medí el β del transistor», «¿cuánto amplifica?» o «medí Vz con 5 mA», y la respuesta se escribe con su unidad (coma o punto, y prefijo en la lista o escrito: `4,7 mA`, `1,59k`); β y la ganancia, en veces.

- **La referencia sale de la física, no de la fórmula.** Se simula la medición en un banco gemelo con los mismos componentes reales: el voltímetro de 10 MΩ cargando el circuito, el amperímetro en serie con su shunt, los 50 Ω del generador, las puntas de 10 MΩ del osciloscopio y lo que cambian los resistores y los diodos al calentarse (la lectura válida va de recién conectado a régimen térmico). Las frecuencias de corte, fases y atenuaciones salen de un **análisis AC** (MNA con números complejos); τ, del Thévenin que ve el capacitor con la cuadrada en régimen periódico; el ripple y la media del rectificador, de simular el transitorio.
- **La tolerancia es la del instrumento.** Multímetro: ±(% + dígitos) del rango que elige el autorango para ese valor (el multímetro de la app siempre cumple su especificación; hay un test que lo verifica con miles de lecturas). Osciloscopio: los niveles del conversor (25 por división) y la separación de los puntos de la pantalla para los cursores, con escalas razonables. No depende de cómo quedaron los instrumentos: si no, un rango grueso «compraría» tolerancia. Al terminar cada consigna se muestran la medición de referencia y la cuenta de la tolerancia.
- **Si la respuesta está fuera, explica qué pasó** cuando reconoce el error: el prefijo, la tensión de otro componente o la de la fuente, la resistencia medida en el circuito (con los caminos en paralelo) o con la fuente encendida, el valor sin el voltímetro, el 50 % en vez del 63,2 %, 5τ, ω en vez de f, el punto de −6 dB, olvidarse los 50 Ω del generador, el valor eficaz en vez del pico a pico, 10·log en vez de 20·log, la fuente en otra tensión que la pedida… y avisa si hay un componente quemado o dado vuelta.
- **Puntaje:** tres intentos por consigna (10, 7 y 4 puntos). «Compartir resultado» abre la hoja de compartir del celular (o copia el resumen en la PC), con el link del ejercicio: `?ejercicio=serie-4821` arma exactamente el mismo circuito, con las mismas muestras de componentes.

Hay tests que cierran el lazo: arman cada ejercicio en el banco, miden como un alumno con el multímetro y el osciloscopio de la app (cursores en la carga del RC, barrido de frecuencia del pasabajos, ripple en AC) y verifican que la corrección acepta esas lecturas; y otros contra soluciones a mano (divisor con la carga del voltímetro, τ = C·(R + 50 Ω), fc con CH1 como referencia).

## Armado libre y prácticos compartidos

Además de los circuitos guía, en la PC se puede **armar un circuito propio** en el protoboard, escribirle un título y las consignas, y **compartirlo por link** como práctico.

- **Cómo se arma.** Se entra desde el selector de circuito («Protoboard vacío») o con **Editar una copia**, que está en cualquier circuito guía en modo Práctica guiada. Aparece una **bandeja** con resistores, LED, diodos, capacitores, transistores, potenciómetros y puentes. Se toma una pieza y se clava pata por pata (el cartel dice qué agujero y qué tira), se tiran puentes de agujero a agujero y se apoyan las pinzas del generador y las puntas del osciloscopio. Se mide todo el tiempo, como en un circuito guía. `Ctrl+Z` deshace; un clic sobre una pieza la levanta para moverla, y el panel permite quitarla, cambiarle el valor, darla vuelta o reemplazarla por otra muestra. Cada pieza sortea sus valores reales (dentro de la tolerancia) por separado, así que agregar o quitar una no cambia los de las otras. El panel avisa de un riel sin conectar y de una pieza en corto.
- **Cómo se comparte.** En la sección «Armado» del panel se escriben el título y las consignas y se toca **Compartir**: copia un link `?practico=` y muestra otro, `?armado=`, para seguir editando. El circuito entero viaja en el link (comprimido con `CompressionStream`, sin servidor; hasta 60 piezas y puentes): quien lo abre ve las mismas piezas con los mismos valores reales, las consignas en la Guía y la fuente, el generador y el osciloscopio como los dejó quien lo armó, con las salidas apagadas. Se mide, se quitan puentes y se cambian o reemplazan piezas como en un circuito guía; en la PC, **Editar una copia** lo pasa al armado libre.
- **Tapar los valores.** La casilla «Tapar los valores al compartir» pone en el práctico la cinta de papel del modo Ejercicio y oculta los valores en el panel y en los carteles, para que haya que medirlos. No hay corrección automática, y no es una protección: el link lleva los valores, y quien armó el circuito los ve en su mesa.
- **En el celular no se arma.** No hay bandeja, ni sección «Armado», ni «Editar una copia»: los dos links (`?practico=` y `?armado=`) abren como práctico, que se mide igual.

## Accesibilidad

Los controles segmentados del panel (borna, forma de onda, acoplamiento, disparo, cursores, modo) son grupos de radio: `role="radiogroup"` con su nombre, cada opción `role="radio"` con `aria-checked`, foco itinerante y flechas para elegir (Inicio y Fin van a los extremos). Los botones que se prenden y apagan (CH1, CH2, OUTPUT, STOP, los puentes, el sonido) llevan `aria-pressed`, los de símbolos (▲ ▼ ◀ ▶ ↗ ↘) tienen nombre, y el foco del teclado se ve. En el celular, el teclado achica la página (`interactive-widget=resizes-content`) para que el campo que se edita quede a la vista. El recorrido de la primera visita se completa solo con el teclado, anuncia cada paso y no toma el foco al aparecer; con `prefers-reduced-motion`, el anillo no late.

## Controles

- Cámara: arrastrar para rotar, botón derecho para desplazar, rueda para zoom. Vistas rápidas: teclas `1`–`6`.
- Llave del multímetro: clic izquierdo/derecho o rueda. **SELECT** alterna Ω → ▶| → ·))) en la misma posición. Bornas: clic en la borna (o en la ficha roja).
- Perillas de la fuente: rueda o arrastre (Shift ×10, Alt ×0,1). `O` enciende/apaga la salida.
- Puntas: clic en la punta (o teclas `R` / `N`) y luego en un agujero, una pata o un borne. `Esc` cancela.
- Puentes: clic para quitar/poner. `Espacio` anota la lectura en el cuaderno.
- Osciloscopio y generador: perillas con la rueda o arrastrando, botones con clic. Con los cursores encendidos (CURSOR), se arrastra sobre la pantalla del osciloscopio o sobre su copia en el panel, también con el dedo; se mueve el cursor más cercano. El panel tiene todos los controles de los dos instrumentos.
- Armado libre: `Esc` cancela lo que se tiene en la mano (lo tomado de la mesa vuelve a su lugar), `Supr` lo descarta (lo tomado de la mesa sale del circuito y `Ctrl+Z` lo trae) y `Ctrl+Z` deshace la última edición.

## Estructura

```
src/sim/            física pura y testeada (mna, transient, ac, resistor, diode, capacitor, bjt, pot, psu, dmm, fgen, scope, circuits, bench, bode, exercise, freebuild, freehint, rng, share, tour)
src/sim/exercise/   ejercicios: plantillas, banco gemelo, referencias por instrumento y corrección
src/scene/          three.js: mundo, protoboard, LED y diodos, capacitores, transistores, zener y potes, multímetro, fuente, osciloscopio, generador, puntas/cables, pines de la fuente y del generador, picking, bandeja de piezas y fantasmas del armado
src/ui/             panel lateral, ejercicios, accesibilidad, curva I-V, curvas de salida, diagrama de Bode, panel del armado, tarjeta del recorrido y pantalla del osciloscopio
src/ui/panel/       tarjetas del panel lateral: componentes, generador, osciloscopio y cuaderno
src/editor.ts       editor del armado libre: lo que se tiene en la mano, los clics sobre el protoboard y deshacer
src/freesession.ts  sesión del armado libre y de los prácticos: el link en la URL, compartir y las copias
src/hints.ts        pistas del panel según el estado de la mesa
src/tour.ts         recorrido de la primera visita: cámara, anillo y tarjeta (src/tourseen.ts, cuándo se ofrece)
docs/simulacion.md  cómo funciona la simulación: convenciones de signo, métodos, modelos, tolerancias y formato de los links
tools/              descarga y conversión de assets SimReady, grabador de video, imagen del link y verificador de comentarios
```

## Licencia

Código: [MIT](LICENSE). Assets 3D: derivados de [NVIDIA SimReady Assets](https://huggingface.co/datasets/nvidia/simready-assets), © NVIDIA, [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/); detalle de los cambios en [ASSETS-LICENSE.md](ASSETS-LICENSE.md).
