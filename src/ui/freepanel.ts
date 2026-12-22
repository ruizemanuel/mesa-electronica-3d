import { TAP } from "../input";
import { formatCap, kindOf } from "../sim/capacitor";
import { partsOf, type CircuitDef, type JumperDef } from "../sim/circuits";
import { DIODE_MODELS } from "../sim/diode";
import { FREE_ID, LIMITS, SHARED_ID, binPart, type TrayBin } from "../sim/freebuild";
import { POWER_LABEL, formatSI } from "../sim/resistor";
import { esc, parseTasks } from "./esc";
import type { PanelActions } from "./panel";

/** Título que se muestra mientras el autor no escribió ninguno (el del protoboard vacío) y el del práctico de un link sin título. */
export const FREE_TITLE = "Mi circuito";
export const SHARED_TITLE = "Práctico compartido";

/** Lo que da cada compartimento de la bandeja, para su cartel: sale de la pieza que se toma (`binPart`). */
export function binDefaultLabel(bin: TrayBin): string {
  switch (bin) {
    case "resistor": {
      const s = binPart("resistor").spec;
      return `${formatSI(s.nominal, "Ω")} ±${Math.round(s.tolerance * 100)} % · ${POWER_LABEL[s.power]}`;
    }
    case "led":
      return `${DIODE_MODELS[binPart("led").type].name} de 5 mm`;
    case "diode":
      return `${DIODE_MODELS[binPart("diode").type].name} (después puede pasar a zener)`;
    case "capacitor": {
      const c = binPart("capacitor").nominal;
      return `${formatCap(c)} ${kindOf(c) === "ceramico" ? "cerámico" : "electrolítico"}`;
    }
    case "bjt":
      return `${binPart("bjt").type} · NPN TO-92`;
    case "pot":
      return `${formatSI(binPart("pot").nominal, "Ω")} lineal`;
    case "jumper":
      return "cable puente";
  }
}

/** El circuito libre en curso, para el selector y la sección «Armado» (los links salen de la URL ya sincronizada). */
export interface FreeInfo {
  title: string;
  tasks: string[];
  hidden: boolean;
  /** Los dos links del circuito como está ahora; vacíos si no se pudieron armar (el circuito no valida). */
  shareUrl: string;
  editUrl: string;
}

/** Lo que la sección «Armado» le pide al resto de la mesa. */
export type FreeActions = Pick<PanelActions, "setFreeMeta" | "shareFree" | "undoFree" | "clearFree" | "share">;

/**
 * ¿Lleva el cuaderno la tarjeta «Curvas de salida»? En los guiados, solo si el circuito la pide (`analysis: "curves"`).
 * En los libres (el armado y el práctico abierto desde un link) no depende de un circuito en particular: sirve en cuanto
 * hay un transistor, y se calcula con el primero. Con cada edición se rearma el panel, así que aparece, desaparece y
 * sigue al transistor cuando se agrega, se quita o se reemplaza.
 */
export function showsOutputCurves(c: Pick<CircuitDef, "id" | "analysis" | "parts">): boolean {
  if (c.id === FREE_ID || c.id === SHARED_ID) return partsOf(c, "bjt").length > 0;
  return c.analysis === "curves";
}

export function removeButtonHtml(id: string): string {
  return ` <button class="ghost small" data-remove aria-label="Quitar ${esc(id)} del protoboard" title="Sacar ${esc(id)} del protoboard (Ctrl+Z la trae)">Quitar</button>`;
}

export function jumpersHtml(jumpers: readonly JumperDef[], inFree: boolean): string {
  return jumpers
    .map((j) => `<span class="jrow" data-jrow="${esc(j.id)}"><button data-jumper="${esc(j.id)}" style="--wire:${j.color}">${esc(j.id)}</button>${inFree ? removeButtonHtml(j.id) : ""}</span>`)
    .join("");
}

const KEYS = `<kbd>Esc</kbd> cancela · <kbd>Supr</kbd> descarta · <kbd>Ctrl</kbd>+<kbd>Z</kbd> deshace`;

/**
 * La sección «Armado» (solo en Armado libre, arriba de «Componentes»): título, consignas, tapar los valores, los botones
 * y los dos links. Todo texto del circuito se escapa con `esc`. Los links se llenan aparte (`syncFreeLinks`), porque
 * llegan un rato después de cada edición y no se rearma el panel para mostrarlos.
 */
export function freeSectionHtml(info: FreeInfo): string {
  return `
      <section class="free" id="freeSec" aria-labelledby="freeHead">
        <h2 id="freeHead">Armado</h2>
        <label class="lbl" for="freeTitle">Título del práctico</label>
        <input id="freeTitle" type="text" maxlength="${LIMITS.title}" value="${esc(info.title)}" placeholder="${FREE_TITLE}" autocomplete="off">
        <label class="lbl free-gap" for="freeTasks">Consignas <span class="muted">(una por línea)</span></label>
        <textarea id="freeTasks" maxlength="${LIMITS.tasks}" rows="5" placeholder="Medí la tensión sobre R1.&#10;Calculá la corriente del circuito.">${esc(info.tasks.join("\n"))}</textarea>
        <label class="check"><input type="checkbox" id="freeHidden"${info.hidden ? " checked" : ""}> Tapar los valores al compartir</label>
        <div class="free-actions">
          <button id="freeShare" class="primary">Compartir</button>
          <button id="freeUndo" class="ghost">Deshacer</button>
          <button id="freeClear" class="ghost">Vaciar el protoboard</button>
        </div>
        <div class="free-links" id="freeLinks" hidden>
          <label class="lbl" for="freeShareUrl">Link para compartir <span class="muted">(el que ve quien lo abre)</span></label>
          <input id="freeShareUrl" type="text" readonly spellcheck="false" autocomplete="off">
          <div class="free-linkbtns">
            <button class="ghost small" id="freeCopyShare">Copiar</button>
            <a class="btn" id="freeOpen" target="_blank" rel="noopener">Abrir en otra pestaña</a>
          </div>
          <label class="lbl free-gap" for="freeEditUrl">Link para seguir editando</label>
          <input id="freeEditUrl" type="text" readonly spellcheck="false" autocomplete="off">
          <div class="free-linkbtns"><button class="ghost small" id="freeCopyEdit">Copiar</button></div>
          <p class="small muted">Guardalo para corregir el práctico más adelante con los mismos valores; no se lo pases a los alumnos si tapaste los valores.</p>
        </div>
        <p class="small muted free-help">Tomá una pieza de la bandeja y clavala pata por pata · ${TAP} sobre una pieza para moverla · ${KEYS}</p>
      </section>`;
}

/**
 * Cablea la sección recién armada: los campos de texto avisan en cada tecla (sin que nadie rearme el panel: el campo
 * que se está escribiendo no se puede reemplazar) y los botones llaman a las acciones.
 */
export function bindFreeSection(root: HTMLElement, act: FreeActions): void {
  const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const title = $<HTMLInputElement>("freeTitle");
  const tasks = $<HTMLTextAreaElement>("freeTasks");
  const hidden = $<HTMLInputElement>("freeHidden");
  title.addEventListener("input", () => act.setFreeMeta({ title: title.value }));
  tasks.addEventListener("input", () => act.setFreeMeta({ tasks: parseTasks(tasks.value) }));
  hidden.addEventListener("change", () => act.setFreeMeta({ hidden: hidden.checked }));
  // los botones rearman el panel si cambian el circuito: el foco vuelve al botón nuevo
  const press = (id: string, run: () => void) =>
    $(id).addEventListener("click", () => {
      run();
      root.querySelector<HTMLElement>(`#${id}`)?.focus();
    });
  press("freeShare", () => act.shareFree());
  press("freeUndo", () => act.undoFree());
  press("freeClear", () => act.clearFree());
  for (const [btn, input] of [
    ["freeCopyShare", "freeShareUrl"],
    ["freeCopyEdit", "freeEditUrl"],
  ] as const) $(btn).addEventListener("click", () => act.share($<HTMLInputElement>(input).value, "link"));
  // un clic en el campo de solo lectura elige todo el link, para copiarlo a mano
  for (const id of ["freeShareUrl", "freeEditUrl"]) $<HTMLInputElement>(id).addEventListener("focus", (e) => (e.target as HTMLInputElement).select());
}

/**
 * Muestra los links de `info` en la sección (o los oculta si no hay). Cambia solo lo que cambió, así no se pierde la
 * selección de quien está copiando el link a mano. Sin la sección en la página no hace nada.
 */
export function syncFreeLinks(root: HTMLElement, info: FreeInfo): void {
  const box = root.querySelector<HTMLElement>("#freeLinks");
  if (!box) return;
  const has = info.shareUrl !== "";
  if (box.hidden === has) box.hidden = !has;
  const put = (id: string, url: string) => {
    const el = root.querySelector<HTMLInputElement>(`#${id}`)!;
    if (el.value !== url) el.value = url;
  };
  put("freeShareUrl", info.shareUrl);
  put("freeEditUrl", info.editUrl);
  const open = root.querySelector<HTMLAnchorElement>("#freeOpen")!;
  if (has && open.getAttribute("href") !== info.shareUrl) open.setAttribute("href", info.shareUrl);
}
