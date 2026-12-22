/**
 * Ejercicios con corrección automática sobre los circuitos guía.
 *
 * Un ejercicio es solo datos (circuito, semilla, valores elegidos y consignas), así se puede guardar en
 * un link. Los valores nominales salen de la semilla y quedan ocultos; las muestras reales de los
 * componentes también salen de la semilla, así el mismo link arma exactamente el mismo circuito.
 *
 * La respuesta de referencia no sale de la fórmula del libro sino de simular la medición en un banco
 * gemelo (las mismas muestras de componentes, sanas y como se armaron): con el voltímetro cargando el
 * circuito, el amperímetro en serie con su shunt, los 50 Ω del generador y las puntas de 10 MΩ del
 * osciloscopio. Las lecturas válidas forman un intervalo (por ejemplo, de frío a caliente, porque los
 * resistores cambian con la temperatura) y la banda aceptada le suma la exactitud del instrumento:
 * - Multímetro: ±(% + dígitos) del rango que elige el autorango para ese valor.
 * - Osciloscopio: los niveles del conversor (25 por división) y la separación entre puntos de la
 *   pantalla (los cursores), con escalas razonables (la señal ocupa hasta 5 divisiones; la base de
 *   tiempo muestra el fenómeno entero).
 * La tolerancia no depende de cómo dejó el alumno los instrumentos: si no, un rango grueso "compraría"
 * tolerancia.
 *
 * Si la respuesta está fuera, se buscan los errores típicos: el prefijo, el signo, la magnitud de otro
 * componente, la tensión de la fuente, el 50 % en vez del 63,2 %, ω en vez de f, olvidarse los 50 Ω
 * del generador, el valor eficaz en vez del pico a pico, otra tensión de la fuente…
 */

export { UNIT_PREFIXES, formatValue, naturalPrefix, parseAnswer } from "./exercise/format";
export type {
  Band,
  DmmMeas,
  Exercise,
  ExerciseSetup,
  GenSetup,
  Mistake,
  Reference,
  Task,
  TaskSpec,
  Unit,
  Verdict,
  VerdictKind,
} from "./exercise/format";
export { MAX_ATTEMPTS, TASK_POINTS, ExerciseSession, benchNotes, exerciseKey, judge, parseExerciseKey, referenceFor, summaryText } from "./exercise/grade";
export type { Attempt, TaskState } from "./exercise/grade";
export { EXERCISE_CIRCUITS, applyExercise, generateExercise, setupText } from "./exercise/templates";
