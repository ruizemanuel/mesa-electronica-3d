import { formatSI } from "../sim/resistor";
import { IV_SLOTS, marker, niceTicks } from "./ivcurve";

/** Un punto de las curvas de salida armado con tres lecturas del cuaderno. */
export interface OcPoint {
  id: number;
  /** Corriente de base (A), tensión colector-emisor (V) y corriente de colector (A). */
  ib: number;
  vce: number;
  ic: number;
  /** Números de las anotaciones de donde salió. */
  from: string;
}

export const OC_MAX_SERIES = IV_SLOTS.length;
/** Dos puntos son de la misma curva si sus Ib difieren menos de esto (la base no se ajusta exacta a mano). */
const SAME_IB = 0.1;

/** Ic(Vce) del modelo con la Ib dada: la curva teórica (o null para no dibujarla). */
export type OcTheory = ((ib: number, vces: readonly number[]) => number[]) | null;

/** Series en orden de aparición: cada una junta los puntos de Ib parecida, ordenados por Vce. */
export function ocSeries(points: OcPoint[]): { ib: number; slot: number; points: OcPoint[] }[] {
  const groups: OcPoint[][] = [];
  const mean = (g: OcPoint[]) => g.reduce((s, p) => s + p.ib, 0) / g.length;
  for (const p of points) {
    const g = groups.find((x) => Math.abs(p.ib - mean(x)) <= SAME_IB * mean(x));
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups.map((g, slot) => ({ ib: mean(g), slot, points: [...g].sort((a, b) => a.vce - b.vce) }));
}

/** ¿Un punto con esta Ib se suma a una curva que ya está? */
export function ocJoins(points: OcPoint[], ib: number): boolean {
  return ocSeries(points).some((s) => Math.abs(ib - s.ib) <= SAME_IB * s.ib);
}

const ibLabel = (ib: number) => `Ib ≈ ${formatSI(ib, "A", 2)}`;

/** Leyenda HTML (solo con dos o más series). */
export function ocLegend(points: OcPoint[]): string {
  const series = ocSeries(points);
  if (series.length < 2) return "";
  return series
    .map(({ ib, slot }) => {
      const s = IV_SLOTS[slot];
      return `<span class="iv-key"><svg width="12" height="12" viewBox="-6 -6 12 12">${marker(s.shape, 0, 0, s.color)}</svg>${ibLabel(ib)}</span>`;
    })
    .join("");
}

const W = 360;
const H = 228;
const M = { l: 44, r: 14, t: 24, b: 32 };
const SURFACE = "#0c0d0f";
const INK = "#e7e9ec";
const MUTED = "#9aa1ab";
const GRID = "#2a2e35";
const fmt = (x: number, dec: number) => x.toFixed(dec).replace(".", ",").replace(/^-0(,0+)?$/, "0$1");

/** Gráfico Ic-Vce en SVG: una curva por cada Ib y, opcional, la del modelo nominal con esa Ib. */
export function ocChartSvg(points: OcPoint[], theory: OcTheory): string {
  const series = ocSeries(points);
  const vMax = Math.max(2, ...points.map((p) => p.vce * 1.1));
  const iMax = Math.max(1, ...points.map((p) => p.ic * 1e3 * 1.15));
  const xt = niceTicks(0, vMax, 6);
  const yt = niceTicks(0, iMax, 5);
  const x1 = xt[xt.length - 1];
  const y1 = yt[yt.length - 1];
  const X = (v: number) => M.l + (v / x1) * (W - M.l - M.r);
  const Y = (ma: number) => H - M.b - (ma / y1) * (H - M.t - M.b);
  const xdec = Math.max(0, -Math.floor(Math.log10(xt[1] - xt[0]) + 1e-9));
  const ydec = Math.max(0, -Math.floor(Math.log10(yt[1] - yt[0]) + 1e-9));

  let g = "";
  for (const t of yt) {
    g += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="${GRID}" stroke-width="1"/>`;
    g += `<text x="${M.l - 6}" y="${Y(t) + 3.5}" text-anchor="end" fill="${MUTED}" font-size="10">${fmt(t, ydec)}</text>`;
  }
  for (const t of xt) {
    g += `<line x1="${X(t)}" x2="${X(t)}" y1="${M.t}" y2="${H - M.b}" stroke="${GRID}" stroke-width="1" stroke-opacity="0.55"/>`;
    g += `<text x="${X(t)}" y="${H - M.b + 14}" text-anchor="middle" fill="${MUTED}" font-size="10">${fmt(t, xdec)}</text>`;
  }
  g += `<text x="${W - M.r}" y="${H - 4}" text-anchor="end" fill="${MUTED}" font-size="10.5">Vce (V)</text>`;
  g += `<text x="${M.l - 6}" y="${M.t - 12}" text-anchor="end" fill="${MUTED}" font-size="10.5">Ic (mA)</text>`;
  g += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="#4a505a" stroke-width="1"/>`;

  if (theory) {
    const vces: number[] = [];
    // más puntos cerca del origen, donde la curva dobla (saturación)
    for (let k = 0; k <= 80; k++) vces.push(x1 * (k / 80) ** 1.6);
    for (const { ib, slot } of series) {
      const ics = theory(ib, vces);
      const pts = vces.map((v, k) => `${X(v).toFixed(1)},${Y(Math.min(y1, Math.max(0, ics[k] * 1e3))).toFixed(1)}`);
      g += `<polyline points="${pts.join(" ")}" fill="none" stroke="${IV_SLOTS[slot].color}" stroke-width="1.5" stroke-dasharray="4 3" stroke-opacity="0.8"/>`;
    }
  }

  for (const { ib, slot, points: ps } of series) {
    const s = IV_SLOTS[slot];
    if (ps.length > 1) g += `<polyline points="${ps.map((p) => `${X(p.vce).toFixed(1)},${Y(p.ic * 1e3).toFixed(1)}`).join(" ")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    for (const p of ps) {
      const x = X(p.vce);
      const y = Y(p.ic * 1e3);
      g += `<g class="iv-pt">${marker(s.shape, x, y, s.color)}<circle cx="${x}" cy="${y}" r="10" fill="transparent"><title>${ibLabel(p.ib)}: ${formatSI(p.vce, "V", 4)} · ${formatSI(p.ic, "A", 3)} (${p.from})</title></circle></g>`;
    }
    // etiqueta directa sobre el último punto (las curvas suben con Ib: no se pisan)
    const last = ps[ps.length - 1];
    const lx = Math.min(W - M.r - 4, X(last.vce));
    const ly = Math.max(M.t + 10, Y(last.ic * 1e3) - 9);
    g += `<text x="${lx}" y="${ly}" text-anchor="end" fill="${INK}" font-size="10.5" font-weight="600" paint-order="stroke" stroke="${SURFACE}" stroke-width="3">${ibLabel(ib)}</text>`;
  }
  if (!points.length) g += `<text x="${(M.l + W - M.r) / 2}" y="${(M.t + H - M.b) / 2}" text-anchor="middle" fill="${MUTED}" font-size="11.5">Todavía no hay puntos</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curvas de salida medidas: Ic contra Vce para cada corriente de base" font-family="Inter, Segoe UI, sans-serif">${g}</svg>`;
}
