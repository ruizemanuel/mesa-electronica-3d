# Recorrido de la primera visita

## Para qué

Quien entra por primera vez encuentra la mesa apagada y una sola ayuda: la pista del panel. Con el tamaño de un teléfono, esa pista queda debajo de la parte visible, así que no ve ninguna indicación. Además, el gesto central (tomar una punta y apoyarla en un agujero) no se adivina.

El recorrido lleva al visitante a hacer su primera medición en cerca de un minuto: 5 V sobre un resistor, con sus manos.

## Objetivos

1. Que el visitante haga una medición real en cuatro pasos, con los mismos gestos que va a usar después.
2. Que ande igual con mouse, con el dedo y con el teclado.
3. Que no moleste: se ofrece, no se impone, y no vuelve a aparecer solo.

## No objetivos

- Explicar el osciloscopio, el generador, el modo ejercicio o el armado libre.
- Un sistema general de recorridos. Hay uno solo, sobre «Ley de Ohm: un resistor».
- Medir cuánta gente lo termina.
- Release: sale a producción con el push a `main`.

## Anti-objetivos

- Tapar la mesa o impedir que se la use mientras la tarjeta está a la vista.
- Trabarse: que alguien haga algo válido, o en otro orden, y el recorrido no lo reconozca.
- Festejar una medición que no ocurrió: el final muestra lo que marca el multímetro.

## Cuándo aparece

Al terminar la carga se ofrece una tarjeta con «Empezar» y «Explorar por mi cuenta», si se cumple todo esto:
- no hay marca de visita anterior en `localStorage`;
- la URL no trae `?practico=`, `?armado=` ni `?ejercicio=`, ni siquiera rotos;
- no está `?capture` (el grabador y la imagen del link siguen igual).

La marca se guarda al elegir cualquiera de los dos botones. También se guarda si el visitante ignora la tarjeta y usa la mesa por su cuenta (cambia de circuito o de modo, gira la llave, coloca una punta o prende la fuente): en ese caso la oferta se cierra sola.

Es el primer dato que la app guarda en el navegador. Si el navegador no lo permite, la oferta aparece en cada visita y todo lo demás funciona.

Para repetirlo, la sección «Controles» del panel tiene el botón «Hacer el recorrido». Vuelve a la práctica guiada de «Ley de Ohm» con la llave en OFF y la punta roja en VΩ, y arranca directo en el paso 1. Si había un ejercicio abierto, sale de él, igual que al elegir «Práctica guiada». El armado libre se conserva, como al cambiar de circuito.

## Los pasos

| Paso | Qué hace el visitante | Cumplido cuando | Cámara | Anillo |
|---|---|---|---|---|
| 1 | Gira la llave a V⎓ | llave en `VDC` y punta roja en la borna VΩ | Multímetro | la llave |
| 2 | Toma la punta roja y la apoya en R1 | la roja está de un lado de R1 | puntas → Protoboard | la punta; después, la tira |
| 3 | Lo mismo con la negra, del otro lado | la negra está del otro lado de R1 | puntas → Protoboard | la punta; después, la tira |
| 4 | Aprieta OUTPUT | la salida está prendida y el multímetro marca al menos 1 V | Fuente | el botón |
| Final | Lee el resultado | — | Multímetro | ninguno |

Los dos lados de R1 son la tira 14a–e y la 14f–j. También valen los puntos que J1 y J2 unen a cada una: el riel + de arriba y el borne + de la fuente de un lado, el riel − de abajo y el borne − del otro. Miden la misma tensión. El anillo marca un agujero libre de cada tira (14c y 14h).

**El paso sale del estado de la mesa, no de una cuenta de clics.** Es el primero de la lista que todavía no se cumple. Así vale hacerlo en la mesa, en el panel o con el teclado, y también en otro orden; si el visitante deshace algo, el recorrido vuelve a ese paso.

**El final queda fijo.** Una vez alcanzado no vuelve a un paso anterior: la guía pide después apagar la fuente, quitar J1 y pasar a mA, y el recorrido no puede protestar por eso. La tarjeta se cierra con sus botones, o sola en cuanto el visitante toca la llave, HOLD, REL, una punta, un puente o la fuente.

**Dos encuadres para las puntas.** En la vista Protoboard, las puntas en reposo quedan fuera de cuadro. Mientras no hay una punta en la mano, la cámara muestra juntos el protoboard y las puntas, con el anillo en la que hay que tomar. Al tomarla, va a la vista Protoboard, con el anillo en la tira. Ese encuadre es propio del recorrido: no suma un botón de vista ni una tecla.

**La cámara se mueve solo al cambiar de paso o de encuadre.** Espera 0,6 s después de cada acción, para que se vea el efecto. Si el visitante la mueve, se queda donde la dejó.

### Desvíos previstos

- **Puntas al revés.** Vale. El multímetro marca −5 V y el final explica el signo: la punta roja quedó del lado negativo.
- **Punta en otro lugar.** El paso no avanza y la tarjeta dice dónde quedó y que R1 está en la tira 14.
- **Punta roja en mA o en 10A.** Es parte del paso 1: la tarjeta pide pasarla a VΩ.
- **La fuente está prendida y el multímetro no marca.** Pasa con HOLD o REL puestos, o con la fuente en 0 V o limitando la corriente. Si un segundo después de prenderla no hay lectura, la tarjeta lo dice y pide revisar esas tres cosas. «Hacelo por mí» saca HOLD y REL y vuelve la fuente a 5 V y 0,1 A.
- **Puente J1 o J2 quitado.** Tiene prioridad sobre cualquier paso, porque sin él la lectura sería 0. La tarjeta pide reponerlo.
- **Una punta en la mano.** Va antes que todo, también que el puente: cualquier clic la suelta, así que la tarjeta pide apoyarla. Tomar de nuevo una punta ya apoyada vuelve a su paso.
- **Cambio de circuito o de modo.** El recorrido se cierra sin aviso.

## La tarjeta

```
┌ Paso 3 de 4 ──────────────────────────┐
│ Ahora la punta negra: hacé clic en la │
│ tira de abajo de R1.                  │
│ Multímetro: 0,000 V                   │
│ [Hacelo por mí]              [Saltar] │
└───────────────────────────────────────┘
```

- **Lugar.** Va abajo y al centro de la zona 3D, por debajo de los avisos. En el teléfono también está ahí, no en el panel. Nunca tapa el anillo ni lo que hay que tocar en ese paso.
- **Lectura en vivo.** Desde el paso 3 muestra lo que marca el multímetro. En el paso 4 la cámara está en la fuente, y así igual se ve saltar la lectura de 0 a 5 V.
- **«Hacelo por mí».** Cumple el paso con las mismas acciones de la mesa, así que se ven y se oyen la llave, la punta y el botón. Hace un paso por vez.
- **«Saltar».** Cierra el recorrido y deja la mesa como está.
- **Final.** «Medís 4,99 V sobre R1», con la lectura del momento, y dos botones: «Seguir con la corriente», que cierra y lleva el panel a la sección «Guía», y «Cerrar».

La pista del panel muestra el mismo texto que la tarjeta en los cuatro pasos, y vuelve a ser la de siempre en el final. Las pistas de siempre piden prender la fuente antes de colocar las puntas, y las dos ayudas se contradirían.

### Textos

| Momento | Con mouse | Con el dedo |
|---|---|---|
| Oferta | Esta mesa se usa como una de verdad. ¿Hacemos la primera medición? Lleva un minuto. | igual |
| 1 | Encendé el multímetro: girá la llave hasta **V⎓** (clic a la derecha de la llave, dos veces). | Encendé el multímetro: tocá dos veces a la derecha de la llave, hasta **V⎓**. |
| 2, sin punta | Tomá la **punta roja**: hacé clic en ella. | Tocá la **punta roja** para tomarla. |
| 2, en la mano | Hacé clic en la tira de arriba de **R1**. | Apoyá el dedo y arrastrá: soltá cuando la mira esté en la tira de arriba de **R1**. |
| 3 | Lo mismo con la **punta negra** y la tira de abajo. | igual que el 2, con la negra |
| 4 | Prendé la fuente: botón **OUTPUT**. | igual |
| Final | Medís **{lectura}** sobre R1. Es una medición real: el resistor, las puntas y el multímetro tienen sus errores. | igual |

«Arriba» y «abajo» se cambian si la otra punta ya ocupa esa tira.

### Accesibilidad

- La tarjeta es una región con nombre y anuncia cada paso (`aria-live="polite"`). No atrapa el foco ni lo toma al aparecer; sí al repetir el recorrido desde «Controles», porque el visitante lo pidió.
- Va antes que el panel en el orden de Tab. «Hacelo por mí» conserva el foco de un paso al otro: con Tab y Enter se completa todo el recorrido.
- Apoyar una punta en un agujero necesita puntero. Con el teclado, ese paso se hace con «Hacelo por mí».
- El pulso del anillo se apaga con `prefers-reduced-motion`.
- `Esc` sigue soltando la punta que se tiene en la mano; no cierra el recorrido.

## Cómo se arma

- **`src/sim/tour.ts`**: la lógica, sin DOM. A partir del banco y de la punta que se tiene en la mano, dice qué paso toca, qué variante del texto va y qué marca el anillo. Se testea como `freehint.ts`.
- **`src/ui/tourcard.ts`**: el HTML de la tarjeta, los textos y sus botones.
- **`src/tour.ts`**: conecta las dos con la cámara, el anillo, la marca de visita y las acciones de `main.ts`, como hacen `hints.ts` y `freesession.ts`.
- **El anillo** es un elemento HTML sobre la zona 3D, no una malla: se ve siempre del mismo tamaño y nada lo tapa. Se ubica después de mover la cámara, solo si su posición cambió, y se oculta si el punto sale de cuadro.
- **Rendimiento.** Con el recorrido cerrado no hace nada por cuadro. Abierto, reusa sus vectores y no aloca con la cámara quieta. Los FPS del teléfono no bajan de la referencia.

## Enfoques

- **Elegido (lo eligió el usuario): primera medición guiada.** Enseña el gesto difícil y termina con un resultado propio. Cuesta detectar estados y prever desvíos.
- **Descartado: paseo de cámara con carteles.** Es más barato y muestra todos los instrumentos, pero el visitante solo mira.
- **Descartado: demo automática.** Es lo más vistoso, pero lo más caro, y al terminar el visitante todavía no hizo nada.

## Decisiones mías (el usuario puede corregirlas)

- La fuente se prende al final, para que la lectura salte de 0 a 5 V.
- La oferta aparece también para quienes ya conocen la mesa, una sola vez: hoy no hay forma de distinguirlos.
- Con las puntas al revés el recorrido sigue, en vez de corregir al visitante.
- Medir en los rieles o en los bornes de la fuente cuenta como medir R1, porque los puentes los unen.
- El final espera una lectura de verdad, y después de mostrarla no vuelve atrás.
- «Seguir con la corriente» lleva a la guía que ya existe; el recorrido no la continúa.

## A criterio de quien lo construya

- El encuadre exacto de la vista de las puntas y el aspecto del anillo y de la tarjeta, dentro del estilo actual.
- El nombre de la clave en `localStorage`.
- La distribución en teléfono apaisado, mientras no se tape el anillo.

## Cómo se verifica

- **Tests de `src/sim/tour.ts`** con un `Bench` real: los cuatro pasos en orden, en cualquier otro orden y deshaciendo uno; puntas al revés, en los rieles, en los bornes y en otro lugar; borna equivocada, puente quitado, HOLD y REL puestos y fuente en 0 V; y las consignas siguientes de la guía después del final. En el recorrido normal, la lectura simulada queda cerca de ±5 V.
- **Tests de cuándo se ofrece**: primera visita, visita repetida, cada tipo de link, `?capture` y almacenamiento bloqueado.
- **Chrome**, en tamaño de PC y de teléfono: recorrido completo con mouse, con toque y solo con teclado; «Hacelo por mí» en cada paso; «Saltar»; cambio de circuito a mitad; repetirlo desde «Controles», también desde un ejercicio y desde el armado libre. En cada paso, el anillo está a la vista y la tarjeta no lo tapa.
- **Teléfono real**: el recorrido completo con el dedo, y los FPS contra producción.
- El README suma el recorrido en la lista de lo que tiene la mesa.
