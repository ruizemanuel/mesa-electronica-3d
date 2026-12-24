export type SeenStore = Pick<Storage, "getItem" | "setItem">;
const KEY = "mesa-recorrido";
const LINKS = ["practico", "armado", "ejercicio"];

/** `store` es una función porque, con las cookies bloqueadas, leer `localStorage` ya tira un error. */
export function shouldOffer(search: string, capture: boolean, store: () => SeenStore): boolean {
  if (capture) return false;
  const q = new URLSearchParams(search);
  if (LINKS.some((k) => q.has(k))) return false;
  try {
    return store().getItem(KEY) === null;
  } catch {
    return true;
  }
}

export function markSeen(store: () => SeenStore): void {
  try {
    store().setItem(KEY, "visto");
  } catch {
    // Sin almacenamiento se ofrece en cada visita.
  }
}
