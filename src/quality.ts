import type * as THREE from "three";

export type Tier = "alta" | "baja";

export interface Quality {
  tier: Tier;
  maxPixelRatio: number;
  minPixelRatio: number;
  shadowMapSize: number;
  lite: boolean;
}

/** Los mismos que `LITE` en tools/optimize_models.mjs. */
export const LITE_MODELS = new Set(["furniture_workbench_standard_e01"]);

export interface DeviceHints {
  touch: boolean;
  cores?: number;
  /** Solo la informa Chromium, redondeada y con tope en 8. */
  memoryGB?: number;
}

export function deviceHints(): DeviceHints {
  const nav = typeof navigator === "object" ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  return {
    touch: typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
    cores: nav?.hardwareConcurrency || undefined,
    memoryGB: nav?.deviceMemory || undefined,
  };
}

export const isLowEnd = (h: DeviceHints): boolean => (h.memoryGB !== undefined && h.memoryGB <= 4) || (h.cores !== undefined && h.cores <= 2);

export const QUALITY: Record<Tier, Quality> = {
  baja: { tier: "baja", maxPixelRatio: 1.5, minPixelRatio: 1, shadowMapSize: 2048, lite: true },
  alta: { tier: "alta", maxPixelRatio: 2, minPixelRatio: 1, shadowMapSize: 4096, lite: false },
};

export function detectQuality(search = location.search, hints: DeviceHints = deviceHints()): Quality {
  const p = new URLSearchParams(search).get("calidad");
  const tier: Tier = p === "alta" || p === "baja" ? p : hints.touch || isLowEnd(hints) ? "baja" : "alta";
  return { ...QUALITY[tier] };
}

/** Espera los primeros segundos (se compilan los shaders) y sube con más cautela de la que baja, para no oscilar. */
export class AdaptiveResolution {
  private frames = 0;
  private elapsed = 0;
  private warmup = 2.5;
  private goodWindows = 0;
  private badWindows = 0;
  private struggled = false;
  pixelRatio: number;
  /** Una sola vez: ya en la resolución mínima no queda más que aliviar la escena. */
  onStruggle?: () => void;
  strugglingFps = 28;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly getSize: () => { w: number; h: number },
    private readonly min: number,
    private max: number,
    private readonly targetLow = 42,
    private readonly targetHigh = 57,
  ) {
    this.pixelRatio = renderer.getPixelRatio();
  }

  setMax(max: number): void {
    this.max = max;
    if (this.pixelRatio > max) {
      this.pixelRatio = max;
      const { w, h } = this.getSize();
      this.renderer.setPixelRatio(max);
      this.renderer.setSize(w, h);
    }
  }

  /** `dt`, en s, es el real: sin el tope que lleva el de la simulación. */
  tick(dt: number): boolean {
    if (dt <= 0 || dt > 0.5) return false; // Pestaña en segundo plano o pausa.
    if (this.warmup > 0) {
      this.warmup -= dt;
      return false;
    }
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 1.5) return false;
    const fps = this.frames / this.elapsed;
    this.frames = 0;
    this.elapsed = 0;
    if (this.pixelRatio <= this.min && fps < this.strugglingFps) {
      if (++this.badWindows >= 2 && !this.struggled) {
        this.struggled = true;
        this.onStruggle?.();
      }
    } else this.badWindows = 0;
    let next = this.pixelRatio;
    if (fps < this.targetLow && this.pixelRatio > this.min) {
      next = Math.max(this.min, this.pixelRatio - 0.25);
      this.goodWindows = 0;
    } else if (fps > this.targetHigh && this.pixelRatio < this.max) {
      if (++this.goodWindows >= 3) {
        next = Math.min(this.max, this.pixelRatio + 0.25);
        this.goodWindows = 0;
      }
    } else {
      this.goodWindows = 0;
    }
    if (next === this.pixelRatio) return false;
    this.pixelRatio = next;
    const { w, h } = this.getSize();
    this.renderer.setPixelRatio(next);
    this.renderer.setSize(w, h);
    this.warmup = 0.5;
    return true;
  }
}

/**
 * Mover la cámara no cambia el mapa de sombras: recalcularlo solo si se movió algo que proyecta sombra ahorra dibujar
 * la escena dos veces por cuadro.
 */
export class ShadowInvalidator {
  private last = NaN;
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly roots: THREE.Object3D[],
  ) {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }

  invalidate(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /**
   * Va antes de renderizar: si no, las sombras quedan un cuadro atrasadas. Lo oculto no cuenta, tampoco dentro de un
   * grupo oculto: mostrarlo u ocultarlo cambia la suma.
   */
  check(): void {
    let h = 0;
    let i = 1;
    for (const root of this.roots) {
      root.updateMatrixWorld();
      root.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.castShadow) return;
        i++;
        const e = m.matrixWorld.elements;
        h += i * (e[12] * 1.3 + e[13] * 1.7 + e[14] * 1.9 + e[0] * 0.31 + e[1] * 0.37 + e[2] * 0.41 + e[4] * 0.43 + e[8] * 0.47);
        h += m.geometry.id * 0.013;
      });
    }
    if (h !== this.last) {
      this.last = h;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }
}
