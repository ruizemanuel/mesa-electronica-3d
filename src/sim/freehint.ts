import type { CircuitDef } from "./circuits";
import { floatingRails, shortedStrips } from "./freebuild";

/**
 * La pista del armado libre para el circuito (texto plano, sin HTML), o null si no hay nada que decir. Solo ayuda a
 * quien arma: en un práctico compartido no se muestra, porque delataría las fallas puestas a propósito.
 * Primero un riel suelto (RT− o RB+ sin camino a la fuente) y después una pieza en corto: si hay más de una, la primera.
 */
export function freeHint(def: CircuitDef): string | null {
  const rail = floatingRails(def)[0];
  if (rail) return `${rail.replace("-", "−")} no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente.`;
  const s = shortedStrips(def)[0];
  if (!s) return null;
  const where = s.strip.startsWith("riel") ? `el ${s.strip}` : `la tira ${s.strip}`;
  // un TO-92 o un pote con dos patas juntas a veces es a propósito (un transistor como diodo, un pote como reóstato)
  return s.threeLeg
    ? `Dos patas de ${s.id} están en ${where}: el protoboard las une y quedan en corto. Si no lo buscabas, mové una.`
    : `Las dos patas de ${s.id} están en ${where}: las une el protoboard y ${s.id} queda en corto.`;
}
