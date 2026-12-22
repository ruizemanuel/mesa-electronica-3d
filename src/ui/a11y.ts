/**
 * Los `.seg` siguen el patrón "radio group" del APG: la selección sigue al foco y solo el elegido entra en el orden de
 * tabulación. El elegido lo marca la clase "on", que pone el panel: `syncRadioGroups` la copia a los atributos.
 */

const setAttr = (el: Element, k: string, v: string) => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};

const KEYS: Record<string, number | "first" | "last"> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: "first", End: "last" };

export function initRadioGroups(root: HTMLElement, changed: () => void): void {
  root.querySelectorAll<HTMLElement>(".seg").forEach((g) => {
    if (g.dataset.rg) return;
    g.dataset.rg = "1";
    setAttr(g, "role", "radiogroup");
    const radios = [...g.querySelectorAll<HTMLButtonElement>(":scope > button")];
    for (const b of radios) {
      setAttr(b, "role", "radio");
      // Los que muestran un símbolo (↗, ▲) llevan el nombre en el title.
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

export function setPressed(el: Element | null | undefined, on: boolean): void {
  if (el) setAttr(el, "aria-pressed", String(on));
}
