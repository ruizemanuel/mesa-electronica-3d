import type { CircuitDef } from "./circuits";
import { floatingRails, shortedStrips } from "./freebuild";

/** En un práctico compartido no se muestra: delataría las fallas puestas a propósito. */
export function freeHint(def: CircuitDef): string | null {
  const rail = floatingRails(def)[0];
  if (rail) return `${rail.replace("-", "−")} no está unido a nada: los cables de la fuente van a RT+ y RB−. Uní los rieles con un puente.`;
  const s = shortedStrips(def)[0];
  if (!s) return null;
  const where = s.strip.startsWith("riel") ? `el ${s.strip}` : `la tira ${s.strip}`;
  // Dos patas juntas de un TO-92 o un pote a veces se buscan: un transistor como diodo, un pote como reóstato.
  return s.threeLeg
    ? `Dos patas de ${s.id} están en ${where}: el protoboard las une y quedan en corto. Si no lo buscabas, mové una.`
    : `Las dos patas de ${s.id} están en ${where}: las une el protoboard y ${s.id} queda en corto.`;
}
