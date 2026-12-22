const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Todo texto que viene de un link pasa por acá. Escapa también las comillas: puede ir dentro de un atributo. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

export const tasksHtml = (tasks: readonly string[]): string => tasks.map((t) => `<li>${esc(t)}</li>`).join("");

export const parseTasks = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t !== "");

export const titleOr = (title: string, fallback: string): string => (title.trim() === "" ? fallback : title);
