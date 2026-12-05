import type { BodePoint } from "../sim/bode";
import { formatFreq } from "../sim/fgen";
import { niceTicks } from "./ivcurve";

/**
 * Diagrama de Bode en SVG: ganancia (dB) arriba y fase (°) abajo, con la frecuencia en escala
 * logarítmica compartida. Los puntos medidos van unidos por una línea fina; la curva teórica (opcional)
 * va punteada, como en la curva I-V.
 */
const W = 360;
const H = 300;
const M = { l: 44, r: 14 };
const MAG = { t: 26, b: 150 };
const PH = { t: 182, b: 262 };
const COLOR = "#3987e5";
const SURFACE = "#0c0d0f";
const INK = "#e7e9ec";
const MUTED = "#9aa1ab";
const GRID = "#2a2e35";

const num = (x: number, dec = 0) => x.toFixed(dec).replace(".", ",").replace("-", "−").replace(/^−0(,0+)?$/, "0$1");

/** Marcas del eje de frecuencia: cada década con su nombre (100, 1 k, 10 k) y el 2 y el 5 de cada una. */
export function freqTicks(lo: number, hi: number): { f: number; label: string }[] {
  const out: { f: number; label: string }[] = [];
  for (let e = Math.floor(Math.log10(lo)); 10 ** e <= hi * 1.0001; e++) {
    for (const m of [1, 2, 5]) {
      const f = m * 10 ** e;
      if (f < lo * 0.9999 || f > hi * 1.0001) continue;
      const label = m !== 1 ? "" : f >= 1e3 ? `${num(f / 1e3)} k` : num(f, f < 1 ? 1 : 0);
      out.push({ f, label });
    }
  }
  return out;
}

function line(pts: [number, number][], attrs: string): string {
  return pts.length > 1 ? `<polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}" fill="none" ${attrs}/>` : "";
}

export function bodeChartSvg(points: BodePoint[], theory: BodePoint[] | null): string {
  const all = [...points, ...(theory ?? [])];
  const fs = all.map((p) => p.f);
  const x0 = 10 ** Math.floor(Math.log10(Math.min(100, ...fs)));
  const x1 = Math.max(20000, ...fs);
  const X = (f: number) => M.l + (Math.log10(f / x0) / Math.log10(x1 / x0)) * (W - M.l - M.r);
  const dbs = all.map((p) => p.db);
  const yt = niceTicks(Math.min(-30, ...dbs.map((d) => d - 3)), Math.max(3, ...dbs.map((d) => d + 2)), 4);
  const Y = (db: number) => MAG.b - ((db - yt[0]) / (yt[yt.length - 1] - yt[0])) * (MAG.b - MAG.t);
  const degs = all.map((p) => p.deg).filter((d): d is number => d !== null);
  const p0 = Math.floor(Math.min(-90, ...degs) / 45) * 45;
  const p1 = Math.ceil(Math.max(0, ...degs) / 45) * 45;
  const pt: number[] = [];
  for (let d = p0; d <= p1; d += 45) pt.push(d);
  const P = (deg: number) => PH.b - ((deg - p0) / (p1 - p0)) * (PH.b - PH.t);

  let g = "";
  for (const t of freqTicks(x0, x1)) {
    const x = X(t.f);
    const op = t.label ? 0.8 : 0.35;
    for (const [a, b] of [[MAG.t, MAG.b], [PH.t, PH.b]]) g += `<line x1="${x}" x2="${x}" y1="${a}" y2="${b}" stroke="${GRID}" stroke-width="1" stroke-opacity="${op}"/>`;
    if (t.label) g += `<text x="${x}" y="${PH.b + 14}" text-anchor="middle" fill="${MUTED}" font-size="10">${t.label}</text>`;
  }
  for (const t of yt) {
    g += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 0 ? "#4a505a" : GRID}" stroke-width="1"/>`;
    g += `<text x="${M.l - 6}" y="${Y(t) + 3.5}" text-anchor="end" fill="${MUTED}" font-size="10">${num(t)}</text>`;
  }
  for (const t of pt) {
    g += `<line x1="${M.l}" x2="${W - M.r}" y1="${P(t)}" y2="${P(t)}" stroke="${t === 0 ? "#4a505a" : GRID}" stroke-width="1"/>`;
    g += `<text x="${M.l - 6}" y="${P(t) + 3.5}" text-anchor="end" fill="${MUTED}" font-size="10">${num(t)}</text>`;
  }
  g += `<text x="${M.l - 6}" y="${MAG.t - 10}" text-anchor="end" fill="${MUTED}" font-size="10.5">dB</text>`;
  g += `<text x="${M.l}" y="${MAG.t - 10}" fill="${INK}" font-size="10.5" font-weight="600">Ganancia CH2 / CH1</text>`;
  g += `<text x="${M.l - 6}" y="${PH.t - 9}" text-anchor="end" fill="${MUTED}" font-size="10.5">°</text>`;
  g += `<text x="${M.l}" y="${PH.t - 9}" fill="${INK}" font-size="10.5" font-weight="600">Fase</text>`;
  g += `<text x="${W - M.r}" y="${H - 4}" text-anchor="end" fill="${MUTED}" font-size="10.5">Frecuencia (Hz)</text>`;

  if (theory?.length) {
    const dash = `stroke="${COLOR}" stroke-width="1.5" stroke-dasharray="4 3" stroke-opacity="0.8" class="bd-theory"`;
    g += line(theory.map((p) => [X(p.f), Y(p.db)]), dash);
    g += line(theory.filter((p) => p.deg !== null).map((p) => [X(p.f), P(p.deg!)]), dash);
  }
  const sorted = [...points].sort((a, b) => a.f - b.f);
  const solid = `stroke="${COLOR}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"`;
  g += line(sorted.map((p) => [X(p.f), Y(p.db)]), solid);
  g += line(sorted.filter((p) => p.deg !== null).map((p) => [X(p.f), P(p.deg!)]), solid);
  const marker = (x: number, y: number, title: string) =>
    `<g class="bd-pt"><circle cx="${x}" cy="${y}" r="4.5" fill="${COLOR}" stroke="${SURFACE}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="10" fill="transparent"><title>${title}</title></circle></g>`;
  for (const p of sorted) {
    const what = `${formatFreq(p.f)}: ${num(p.db, 1)} dB${p.deg !== null ? ` · ${num(p.deg, 1)}°` : ""}`;
    g += marker(X(p.f), Y(p.db), what);
    if (p.deg !== null) g += marker(X(p.f), P(p.deg), what);
  }
  if (!points.length) g += `<text x="${(M.l + W - M.r) / 2}" y="${(MAG.t + MAG.b) / 2}" text-anchor="middle" fill="${MUTED}" font-size="11.5">Todavía no hay puntos</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Diagrama de Bode medido: ganancia y fase de la salida respecto de la entrada" font-family="Inter, Segoe UI, sans-serif">${g}</svg>`;
}
