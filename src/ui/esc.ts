const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapa un texto para ponerlo en HTML, en el contenido o dentro de un atributo. Todo lo que viene de un link pasa por acá. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

/** Las consignas como renglones de una lista, cada una escapada. */
export const tasksHtml = (tasks: readonly string[]): string => tasks.map((t) => `<li>${esc(t)}</li>`).join("");

/** Las consignas como las escribe el autor en el campo de texto: una por renglón, sin espacios de más y sin renglones vacíos. */
export const parseTasks = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t !== "");

/** El título a mostrar: el nombre de reemplazo si el autor lo dejó vacío (o de puros espacios). */
export const titleOr = (title: string, fallback: string): string => (title.trim() === "" ? fallback : title);
