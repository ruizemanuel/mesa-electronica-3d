import type { Bench } from "../../sim/bench";
import type { Dial } from "../../sim/dmm";
import type { PanelActions } from "../panel";

export interface PanelCtx {
  readonly bench: Bench;
  readonly act: PanelActions;
  readonly root: HTMLElement;
  hidden(): boolean;
  inFree(): boolean;
}

export const QTY: Record<Dial, string> = {
  OFF: "—",
  VAC: "Tensión AC",
  VDC: "Tensión DC",
  mVDC: "Tensión DC",
  OHM: "Resistencia",
  DIODE: "Prueba de diodos",
  CONT: "Continuidad",
  mA: "Corriente DC",
  A: "Corriente DC",
};

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, html = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (html) el.innerHTML = html;
  return el;
};
