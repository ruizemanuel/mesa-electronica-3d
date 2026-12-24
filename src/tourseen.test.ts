import { describe, expect, it } from "vitest";
import { markSeen, shouldOffer, type SeenStore } from "./tourseen";

const memoria = (): SeenStore => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};
const bloqueado = (): SeenStore => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

describe("shouldOffer", () => {
  it("se ofrece en la primera visita y no vuelve a ofrecerse", () => {
    const m = memoria();
    expect(shouldOffer("", false, () => m)).toBe(true);
    expect(shouldOffer("", false, () => m)).toBe(true);
    markSeen(() => m);
    expect(shouldOffer("", false, () => m)).toBe(false);
  });

  it.each(["?practico=abc", "?armado=abc", "?ejercicio=ohm-1234", "?practico=", "?armado", "?ejercicio=", "?calidad=alta&practico=abc"])("no se ofrece con un link compartido, aunque esté roto: %s", (search) => {
    expect(shouldOffer(search, false, memoria)).toBe(false);
  });

  it("los parámetros que no son un link compartido no cuentan", () => {
    expect(shouldOffer("?calidad=baja&utm_source=x", false, memoria)).toBe(true);
  });

  it("no se ofrece con ?capture", () => {
    expect(shouldOffer("?capture", true, memoria)).toBe(false);
  });

  it("con el almacenamiento bloqueado se ofrece en cada visita y no tira error", () => {
    expect(shouldOffer("", false, bloqueado)).toBe(true);
    expect(() => markSeen(bloqueado)).not.toThrow();
  });

  it("si solo falla al escribir (cuota llena), tampoco tira error", () => {
    const lleno: SeenStore = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    expect(() => markSeen(() => lleno)).not.toThrow();
  });
});
