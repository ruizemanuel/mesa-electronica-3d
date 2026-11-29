/**
 * Accesibilidad de los controles del panel.
 *
 * Controles segmentados (`.seg`): patrón "radio group" del APG. El contenedor es role="radiogroup" con
 * su aria-label, cada botón es role="radio" con aria-checked, y solo el elegido entra en el orden de
 * tabulación (foco itinerante). Las flechas mueven el foco y eligen la opción (la selección sigue al
 * foco); Inicio y Fin van a la primera y a la última. La opción elegida la sigue marcando la clase
 * "on", que es lo que actualiza el panel: `syncRadioGroups` copia ese estado a los atributos.
 *
 * Botones que se prenden y apagan (CH1, OUTPUT, puentes…): aria-pressed, con `setPressed`.
 */

const setAttr = (el: Element, k: string, v: string) => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};

const KEYS: Record<string, number | "first" | "last"> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: "first", End: "last" };

/** Convierte los `.seg` de `root` en grupos de radio. `changed` se llama después de elegir con el teclado. */
export function initRadioGroups(root: HTMLElement, changed: () => void): void {
  root.querySelectorAll<HTMLElement>(".seg").forEach((g) => {
    if (g.dataset.rg) return;
    g.dataset.rg = "1";
    setAttr(g, "role", "radiogroup");
    const radios = [...g.querySelectorAll<HTMLButtonElement>(":scope > button")];
    for (const b of radios) {
      setAttr(b, "role", "radio");
      // los que muestran un símbolo (↗, ▲) tienen el nombre en el title
      if (!b.hasAttribute("aria-label") && b.title) setAttr(b, "aria-label", b.title);
    }
    g.addEventListener("keydown", (e) => {
      const k = KEYS[e.key];
      if (k === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      const enabled = radios.filter((b) => !b.disabled && !b.hidden);
      if (!enabled.length) return;
      const i = enabled.indexOf(document.activeElement as HTMLButtonElement);
      const next = k === "first" ? enabled[0] : k === "last" ? enabled[enabled.length - 1] : enabled[(Math.max(0, i) + k + enabled.length) % enabled.length];
      e.preventDefault();
      next.focus();
      if (!next.classList.contains("on")) next.click();
      changed();
    });
  });
  syncRadioGroups(root);
}

/** Copia la opción elegida (clase "on") a aria-checked y deja solo esa en el orden de tabulación. */
export function syncRadioGroups(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[role="radiogroup"]').forEach((g) => {
    const radios = [...g.querySelectorAll<HTMLButtonElement>(':scope > [role="radio"]')];
    const checked = radios.find((b) => b.classList.contains("on"));
    for (const b of radios) {
      const on = b === checked;
      setAttr(b, "aria-checked", String(on));
      setAttr(b, "tabindex", on || (!checked && b === radios[0]) ? "0" : "-1");
    }
  });
}

/** Estado de un botón de encendido/apagado. */
export function setPressed(el: Element | null | undefined, on: boolean): void {
  if (el) setAttr(el, "aria-pressed", String(on));
}
