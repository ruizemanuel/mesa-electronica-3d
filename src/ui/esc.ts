const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapa un texto para ponerlo en HTML, en el contenido o dentro de un atributo. Todo lo que viene de un link pasa por acá. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

/** Las consignas como renglones de una lista, cada una escapada. */
export const tasksHtml = (tasks: readonly string[]): string => tasks.map((t) => `<li>${esc(t)}</li>`).join("");
