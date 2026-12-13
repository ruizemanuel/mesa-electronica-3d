/**
 * Graba el video showcase de la mesa de electrónica, cuadro a cuadro (60 fps exactos).
 *
 *   pnpm dev                                  # en otra terminal
 *   node tools/record-showcase.mjs            # -> media/showcase.mp4 (1920x1080, H.264)
 *   node tools/record-showcase.mjs --guion led   # -> media/led.mp4: clip corto del LED que se quema
 *   node tools/record-showcase.mjs --guion osciloscopio   # -> media/osciloscopio.mp4: filtro RC con barrido de frecuencia
 *   node tools/record-showcase.mjs --guion transistores   # -> media/transistores.mp4: emisor común, ganancia y recorte
 *   node tools/record-showcase.mjs --guion novedades      # -> media/novedades.mp4: modo ejercicio y transistores (v0.5.0)
 *   node tools/record-showcase.mjs --guion armado         # -> media/armado.mp4: armado libre y práctico compartido (v0.6.0)
 *   node tools/record-showcase.mjs --preview  # cuadros sueltos en media/preview/ para revisar encuadres
 *   node tools/record-showcase.mjs --url github.com/usuario/repo   # texto de la placa final
 *
 * La app corre con ?capture: el tiempo solo avanza cuando este script pide un cuadro, y los
 * timers (toasts, animaciones de botones) usan el reloj falso de Playwright.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { join } from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const PREVIEW = flag("preview");
const URL = opt("app", "http://127.0.0.1:5173/?capture");
const LINK = opt("url", "");
const GUION = opt("guion", "showcase");
const OUT = opt("out", `media/${GUION}.mp4`);
const FPS = Number(opt("fps", 60));
const CHROME = opt(
  "chrome",
  ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].find((p) => existsSync(p)),
);
// 1600x900 CSS a 1.2x -> 1920x1080: la interfaz se ve un poco más grande (mejor en celular)
const VIEW = { width: 1600, height: 900 };
const DSF = 1920 / VIEW.width;

// ------------------------------------------------------------------ navegador
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--hide-scrollbars"],
});
const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: DSF });
page.on("pageerror", (e) => console.error("[page]", e.message));
await page.clock.install({ time: 0 });
await page.goto(URL, { waitUntil: "load" });
await page.waitForFunction(() => window.__capture?.loaded, null, { timeout: 180_000 });
await page.evaluate(() => document.fonts.ready);
const gpu = await page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2");
  return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
});
console.log("GPU:", gpu);

// ------------------------------------------------------------------ salida
let ff = null;
const PREVIEW_DIR = "media/preview";
if (PREVIEW) {
  rmSync(PREVIEW_DIR, { recursive: true, force: true });
  mkdirSync(PREVIEW_DIR, { recursive: true });
} else {
  mkdirSync("media", { recursive: true });
  ff = spawn(
    "ffmpeg",
    [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-map", "0:v", "-map", "1:a", "-shortest",
      "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-maxrate", "25M", "-bufsize", "50M",
      // las capturas JPEG son BT.601 rango completo: se pasan a BT.709 rango TV (lo que esperan X y los reproductores)
      "-vf", "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-profile:v", "high", "-level", "4.2", "-r", String(FPS),
      "-c:a", "aac", "-b:a", "128k",
      "-movflags", "+faststart",
      OUT,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
}

// ------------------------------------------------------------------ primitivas de tiempo
let frame = 0;
const marks = [];
const t0 = Date.now();
async function renderFrame() {
  const ms = Math.round(((frame + 1) * 1000) / FPS) - Math.round((frame * 1000) / FPS);
  await page.clock.runFor(ms);
  await page.evaluate((dt) => window.__capture.frame(dt), 1 / FPS);
  if (!PREVIEW) {
    const buf = await page.screenshot({ type: "jpeg", quality: 94 });
    if (!ff.stdin.write(buf)) await once(ff.stdin, "drain");
  } else if (frame % 20 === 0) {
    await page.screenshot({ path: join(PREVIEW_DIR, `f${String(frame).padStart(5, "0")}.jpg`), type: "jpeg", quality: 80, scale: "css" });
  }
  frame++;
  if (frame % 120 === 0) {
    const el = (Date.now() - t0) / 1000;
    console.log(`  ${(frame / FPS).toFixed(1)} s de video · ${el.toFixed(0)} s reales`);
  }
}
async function hold(sec, perFrame) {
  const n = Math.max(1, Math.round(sec * FPS));
  for (let i = 0; i < n; i++) {
    if (perFrame) await perFrame((i + 1) / n);
    await renderFrame();
  }
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const ev = (fn, arg) => page.evaluate(fn, arg);
function mark(name) {
  marks.push({ name, t: +(frame / FPS).toFixed(2) });
  console.log(`▶ ${name} @ ${(frame / FPS).toFixed(1)} s`);
}

// ------------------------------------------------------------------ cámara, mouse, teclado
const cam = (pos, target) => ev(([p, q]) => window.__capture.cam(p, q), [pos, target]);
const getCam = () => ev(() => window.__capture.getCam());
let mouse = [VIEW.width * 0.42, VIEW.height * 0.55];

/** Mueve cámara (y opcionalmente el mouse hacia un objetivo) en `sec` s. */
async function camTo(shot, sec, { mouseTo = null, curve = ease } = {}) {
  const from = await getCam();
  const m0 = mouse;
  await hold(sec, async (t) => {
    const e = curve(t);
    await cam(lerp(from.pos, shot.pos, e), lerp(from.target, shot.target, e));
    if (mouseTo) {
      const goal = typeof mouseTo === "string" ? await screen(mouseTo) : mouseTo;
      if (goal) await moveMouseRaw(lerp(m0, goal, ease(Math.min(1, t * 1.15))));
    }
  });
}
async function moveMouseRaw(xy) {
  mouse = xy;
  await page.mouse.move(xy[0], xy[1]);
}
const screen = (target) => ev((t) => window.__capture.screen(t), target);
const elXY = (sel) => ev((s) => window.__capture.el(s), sel);

/** Desplazamiento del mouse con una curva leve (movimiento humano). */
async function moveTo(target, sec = 0.6) {
  const goal = Array.isArray(target) ? target : typeof target === "string" && target.startsWith("#") ? await elXY(target) : typeof target === "string" && target.startsWith(".") ? await elXY(target) : await screen(target);
  if (!goal) throw new Error(`Objetivo no encontrado: ${target}`);
  const a = mouse;
  const dx = goal[0] - a[0];
  const dy = goal[1] - a[1];
  const bend = Math.min(60, Math.hypot(dx, dy) * 0.12);
  const ctrl = [a[0] + dx * 0.5 - (dy / (Math.hypot(dx, dy) || 1)) * bend, a[1] + dy * 0.5 + (dx / (Math.hypot(dx, dy) || 1)) * bend];
  await hold(sec, async (t) => {
    const e = ease(t);
    const u = 1 - e;
    await moveMouseRaw([u * u * a[0] + 2 * u * e * ctrl[0] + e * e * goal[0], u * u * a[1] + 2 * u * e * ctrl[1] + e * e * goal[1]]);
  });
}
async function click(after = 0.2) {
  await page.mouse.down();
  await renderFrame();
  await renderFrame();
  await page.mouse.up();
  await hold(after);
}
async function clickOn(target, move = 0.55, after = 0.25) {
  await moveTo(target, move);
  await hold(0.08);
  await click(after);
}
/** Escribe en el campo con foco, una tecla por vez (como alguien escribiendo). */
async function typeText(text, perChar = 0.07) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await hold(perChar);
  }
}
async function key(k, after = 0.15) {
  await page.keyboard.press(k);
  await hold(after);
}
async function wheel(target, ticks, { shift = false, every = 4 } = {}) {
  await moveTo(target, 0.5);
  if (shift) await page.keyboard.down("Shift");
  for (let i = 0; i < Math.abs(ticks); i++) {
    await page.mouse.wheel(0, ticks > 0 ? -100 : 100);
    await hold(every / FPS);
  }
  if (shift) await page.keyboard.up("Shift");
}
const caption = (title, sub = "") => ev(([a, b]) => window.__capture.caption(a, b), [title, sub]);
const card = (title, sub = "", kicker = "") => ev(([a, b, c]) => window.__capture.card(a, b, c), [title, sub, kicker]);
async function panelScrollTo(selector, sec = 0.8, margin = 12) {
  const from = await ev(() => window.__capture.panelScroll(null));
  const to = await ev(([s, m]) => window.__capture.panelOffset(s, m), [selector, margin]);
  await hold(sec, (t) => ev((v) => window.__capture.panelScroll(v), from + (to - from) * ease(t)));
}
async function selectIn(selector, value, move = 0.6) {
  await moveTo(selector, move);
  await hold(0.1);
  // solo el efecto visual del clic: el desplegable nativo no se abre en headless
  await ev(([x, y]) => window.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: y })), mouse);
  await renderFrame();
  await page.selectOption(selector, String(value));
  await hold(0.25);
}

// ------------------------------------------------------------------ planos de cámara
const SHOT = {
  open: { pos: [-0.62, 1.32, 1.18], target: [0.02, 0.72, 0.0] },
  wide: { pos: [0.02, 1.09, 0.92], target: [-0.02, 0.71, 0.02] },
  envL: { pos: [-0.56, 0.93, 0.58], target: [-0.47, 0.73, 0.0] },
  envR: { pos: [0.6, 0.95, 0.6], target: [0.5, 0.75, -0.04] },
  bb: { pos: [-0.02, 0.785, 0.205], target: [-0.02, 0.676, 0.096] },
  bbLow: { pos: [0.016, 0.713, 0.138], target: [-0.018, 0.686, 0.1] },
  psu: { pos: [-0.27, 0.835, 0.3], target: [-0.355, 0.745, 0.04] },
  dmm: { pos: [0.355, 0.86, 0.33], target: [0.257, 0.765, 0.045] },
  mid: { pos: [0.13, 0.9, 0.44], target: [0.12, 0.705, 0.075] },
  end: { pos: [-0.35, 1.2, 1.05], target: [0.0, 0.71, 0.0] },
};
/** Estado inicial + calentamiento (compila shaders y asienta la simulación; no se graba). */
async function warmup(shot) {
  // la vista que fija la app al cargar un circuito (0,9 s) le ganaría a la cámara del guion en los primeros cuadros
  const run = async (n) => {
    for (let i = 0; i < n; i++) {
      await page.clock.runFor(16);
      await ev(() => window.__capture.frame(1 / 60));
    }
  };
  await run(60);
  await cam(shot.pos, shot.target);
  await page.mouse.move(mouse[0], mouse[1]);
  await run(20);
}

/** Elige un circuito desde el panel, como lo haría alguien (reconstruye también el protoboard 3D). */
const loadCircuit = (id) =>
  ev((c) => {
    const sel = document.querySelector("#circuit");
    sel.value = c;
    sel.dispatchEvent(new Event("change"));
  }, id);

// ================================================================== GUIONES
/** Video principal (~1 min): entorno SimReady, instrumentos, mediciones y sobrecarga. */
async function guionShowcase() {
  const lcd = await ev(() => window.__capture.facing("dmm:lcd", 0.17, 0.005, 0.0));
  await warmup(SHOT.open);

  mark("título");
  await card("Mesa de electrónica 3D", "Mediciones reales de tensión, corriente y potencia<br>con assets <b>OpenUSD</b> de <b>NVIDIA SimReady</b>", "three.js · física real");
  await hold(0.35);
  await camTo(SHOT.wide, 3.3, { curve: easeOut });
  await card(null);
  await hold(0.5);

  mark("entorno SimReady");
  await caption("Entorno 100 % SimReady", "Mesa, lámpara, herramientas y taza: OpenUSD de NVIDIA → glTF");
  await camTo(SHOT.envL, 1.6);
  await camTo(SHOT.envR, 3.0, { curve: (t) => t });
  await caption(null);

  mark("protoboard");
  await camTo(SHOT.bb, 1.5, { mouseTo: "resistor:R1" });
  await caption("Protoboard de 400 puntos, a escala real", "Cada resistor tiene su valor REAL dentro de la tolerancia (±5 %)");
  await moveTo("resistor:R1", 0.4);
  await hold(2.2);

  mark("fuente");
  await caption("Fuente de laboratorio 0–30 V / 0–3 A", "Regulación CV/CC con límite de corriente");
  await camTo(SHOT.psu, 1.3, { mouseTo: "psu:output" });
  await clickOn("psu:output", 0.3, 1.0);

  mark("multímetro");
  await caption("Multímetro de 6000 cuentas", "Autorango, 10 MΩ de entrada y fusibles que se queman");
  await camTo(SHOT.dmm, 1.3, { mouseTo: "dial+" });
  await clickOn("dial+", 0.25, 0.35);
  await clickOn("dial+", 0.1, 0.6);

  mark("tensión");
  await caption("Medir tensión: en paralelo", "Punta roja en 14b, negra en 14i");
  await camTo(SHOT.bb, 1.3);
  await key("r", 0.1);
  await moveTo("hole:14b", 0.7);
  await hold(0.25);
  await click(0.3);
  await key("n", 0.1);
  await moveTo("hole:14i", 0.6);
  await hold(0.25);
  await click(0.4);
  await camTo(lcd, 1.3);
  await hold(1.6);
  await key(" ", 0.2); // anotar lectura

  mark("corriente");
  await caption("Medir corriente: en serie", "Se quita el puente J1 y el multímetro cierra el circuito");
  await camTo(SHOT.bb, 1.2, { mouseTo: "jumper:J1" });
  await moveTo("jumper:J1", 0.15);
  await click(0.45);
  await key("r", 0.1);
  await moveTo("hole:RT+:14", 0.5);
  await hold(0.2);
  await click(0.3);
  await key("n", 0.1);
  await moveTo("hole:14a", 0.5);
  await hold(0.2);
  await click(0.3);
  await caption("Llave en mA y punta roja a la borna mA", "El shunt interno (1,8 Ω) y el fusible de 440 mA están modelados");
  await camTo(SHOT.dmm, 1.1, { mouseTo: "dial+" });
  // V⎓ → mV⎓ → Ω (con ▶| y ·))) en la misma posición) → mA
  for (let i = 0; i < 3; i++) await clickOn("dial+", i === 0 ? 0.2 : 0.08, 0.18);
  await clickOn("dmm:jack:mA", 0.45, 0.4);
  await camTo(lcd, 1.0);
  await hold(1.5);
  await key(" ", 0.2);

  mark("potencia");
  await caption("Potencia: P = V · I", "El cuaderno la calcula con la incertidumbre de los instrumentos");
  await camTo(SHOT.mid, 1.4, { mouseTo: [VIEW.width - 230, 300] });
  await panelScrollTo("#note", 1.0);
  await moveTo("#calcP", 0.6);
  await hold(2.2);

  mark("sobrecarga");
  await caption("¿Y si te pasás de potencia?", "12 V sobre 47 Ω de ¼ W: el modelo térmico lo hace humear… y quemarse");
  await panelScrollTo("#resistors", 0.8);
  await camTo(SHOT.psu, 1.2, { mouseTo: "psu:knob:V" });
  await wheel("psu:knob:V", 7, { shift: true, every: 5 });
  await wheel("psu:knob:A", 9, { shift: true, every: 4 });
  await hold(0.3);
  await camTo(SHOT.bbLow, 1.3, { mouseTo: '.resistor[data-id="R1"] select[data-k="nominal"]' });
  await selectIn('.resistor[data-id="R1"] select[data-k="nominal"]', 47, 0.2);
  await moveTo([VIEW.width * 0.06, VIEW.height * 0.07], 0.6); // esquina libre: sin tooltips
  await hold(3.6);

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `Física con análisis nodal · three.js · OpenUSD → glTF<br>${LINK ? `<code>${LINK}</code>` : "Código abierto"}`, "Assets: NVIDIA SimReady · CC-BY-4.0");
  await camTo(SHOT.end, 4.2, { curve: (t) => t });
  await hold(0.6);
}

/** Clip corto para X (~11 s): un LED rojo con su resistencia; se la puentea y se quema. */
async function guionLed() {
  // LED1 entre 12h y 11h, R1 en la fila c y el puente J3 (quitado) en la fila b, columnas 8–12.
  // La cámara va alta (~50°) y desde la izquierda: si no, el LED queda delante de J3 y el clic le cae al LED.
  const ledFar = { pos: [-0.075, 0.772, 0.168], target: [-0.032, 0.6835, 0.099] };
  const ledNear = { pos: [-0.06, 0.74, 0.142], target: [-0.032, 0.6835, 0.1] };
  const ledBurn = { pos: [-0.053, 0.729, 0.134], target: [-0.031, 0.6845, 0.104] };
  const ledEnd = { pos: [-0.075, 0.79, 0.27], target: [-0.03, 0.684, 0.1] };
  await loadCircuit("led");
  await ev(() => (window.__capture.bench.psu.output = true));
  mouse = [VIEW.width * 0.3, VIEW.height * 0.82];
  await warmup(ledFar);

  mark("led encendido");
  await caption("Nuevo: LEDs y diodos", "LED rojo con 330 Ω a 5 V → 9 mA (su máximo es 30 mA)");
  await camTo(ledNear, 2.8, { curve: easeOut });
  await hold(0.3);

  mark("sin resistencia");
  await caption("¿Y si le sacás la resistencia?", "El puente J3 la cortocircuita · la fuente limita a 0,5 A");
  await moveTo("jumper:J3", 0.9);
  await hold(0.45);
  await click(0.05);
  if (!(await ev(() => window.__capture.bench.jumperPresent.get("J3")))) throw new Error("El clic no puso el puente J3 (¿lo tapa el LED desde este ángulo?)");

  mark("se quema");
  await caption("500 mA en un LED de 30 mA", "La juntura pasa los 170 °C en medio segundo y se abre");
  // sin el cartel del mouse encima del LED justo en el fogonazo; el mouse se va a una esquina vacía
  await ev(() => document.querySelector(".tooltip")?.style.setProperty("visibility", "hidden"));
  await camTo(ledBurn, 3.6, { mouseTo: [VIEW.width * 0.05, VIEW.height * 0.06], curve: (t) => t });

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `LEDs, diodos, prueba de diodos y curva I-V<br><code>${LINK || "mesa-electronica-3d.vercel.app"}</code>`, "Nuevo");
  await camTo(ledEnd, 2.4, { curve: (t) => t });
  await hold(0.5);
}

/**
 * Clip corto (~16 s): filtro RC pasabajos con una cuadrada. Se enciende el generador, el osciloscopio
 * muestra la salida redondeada, se sube la frecuencia con la perilla (la salida se achica y se vuelve
 * un triángulo) y AUTOSET acomoda las escalas.
 */
async function guionOsciloscopio() {
  const gen = await ev(() => window.__capture.facing("fgen:body", 0.36, 0.06, 0.0));
  const scope = await ev(() => window.__capture.facing("scope:screen", 0.235, 0.02, 0.0));
  // el frente entero (con los botones de la derecha, que desde la toma de la pantalla quedan detrás del panel)
  const scopeWide = await ev(() => window.__capture.facing("scope:body", 0.43, 0.05, 0.0));
  // alta y atrás: entran la pantalla del osciloscopio y la perilla del generador (el panel ocupa la derecha)
  const both = { pos: [0.215, 1.03, 0.6], target: [0.2, 0.735, -0.1] };
  const end = { pos: [0.06, 1.06, 0.86], target: [0.05, 0.71, 0.0] };
  await loadCircuit("pasabajos");
  await ev(() => {
    const g = window.__capture.bench.gen;
    g.setWave("square");
    g.setFreq(200);
  });
  mouse = [VIEW.width * 0.32, VIEW.height * 0.8];
  await warmup(gen);

  mark("generador");
  await caption("Nuevo: osciloscopio y generador de funciones", "Filtro RC pasabajos · 1 kΩ y 100 nF · cuadrada de 200 Hz");
  await hold(0.6);
  await clickOn("fgen:btn:OUTPUT", 0.9, 0.5);

  mark("osciloscopio");
  await camTo(scope, 1.6, { mouseTo: [VIEW.width * 0.06, VIEW.height * 0.9] });
  await caption("CH1: la cuadrada · CH2: la salida del filtro", "El capacitor redondea los flancos: se carga y descarga con τ = RC");
  await hold(2.2);

  mark("barrido");
  await caption("Subiendo la frecuencia", "La salida se achica, se atrasa y se vuelve un triángulo");
  await camTo(both, 1.4, { mouseTo: "fgen:knob" });
  await wheel("fgen:knob", 12, { shift: true, every: 10 });
  await hold(0.4);
  const f = await ev(() => window.__capture.bench.gen.freq);
  if (f < 4000) throw new Error(`La perilla no llegó a girar (el generador quedó en ${f} Hz): ¿la tapa algo desde esta toma?`);

  mark("autoset");
  await caption("AUTOSET", "Escalas y base de tiempo para la señal nueva (5 kHz)");
  await camTo(scopeWide, 1.3, { mouseTo: "scope:btn:AUTO" });
  await clickOn("scope:btn:AUTO", 0.3, 0.6);
  if ((await ev(() => window.__capture.bench.scope.tdiv)) >= 1e-3) throw new Error("El clic no llegó al botón AUTOSET");
  await camTo(scope, 1.3, { mouseTo: [VIEW.width * 0.06, VIEW.height * 0.9] });
  await hold(1.2);

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `Osciloscopio, generador y capacitores, con física real<br><code>${LINK || "mesa-electronica-3d.vercel.app"}</code>`, "Nuevo");
  await camTo(end, 2.4, { curve: (t) => t });
  await hold(0.5);
}

/**
 * Clip corto (~21 s): emisor común con un BC547B. Se enciende el generador, el osciloscopio muestra la
 * salida amplificada e invertida, se sube la amplitud con la perilla hasta que se recorta (saturación
 * abajo, corte arriba) y AUTOSET acomoda las escalas.
 */
async function guionTransistores() {
  await loadCircuit("emisor");
  // el protoboard desde la izquierda y arriba: el TO-92, los resistores y el capacitor de entrada, sin
  // que las puntas del osciloscopio (a la derecha) los tapen
  const [bbFar, bbNear] = await ev(() => {
    const t = window.bb.holeWorld("17g");
    return [
      { pos: [t.x - 0.06, t.y + 0.1, t.z + 0.13], target: [t.x + 0.004, t.y, t.z - 0.004] },
      { pos: [t.x - 0.036, t.y + 0.052, t.z + 0.062], target: [t.x + 0.004, t.y + 0.003, t.z - 0.002] },
    ];
  });
  const gen = await ev(() => window.__capture.facing("fgen:body", 0.36, 0.06, 0.0));
  const scope = await ev(() => window.__capture.facing("scope:screen", 0.235, 0.02, 0.0));
  const scopeWide = await ev(() => window.__capture.facing("scope:body", 0.43, 0.05, 0.0));
  // alta y atrás: entran la pantalla del osciloscopio y la perilla del generador (el panel ocupa la derecha)
  const both = { pos: [0.215, 1.03, 0.6], target: [0.2, 0.735, -0.1] };
  const end = { pos: [0.06, 1.06, 0.86], target: [0.05, 0.71, 0.0] };
  const corner = [VIEW.width * 0.06, VIEW.height * 0.9];
  await ev(() => (window.__capture.bench.psu.output = true)); // la fuente de 12 V polariza el transistor
  mouse = [VIEW.width * 0.3, VIEW.height * 0.82];
  await warmup(bbFar);

  mark("circuito");
  await caption("Nuevo: transistores", "Emisor común con un BC547B: la señal entra por la base y sale por el colector");
  await camTo(bbNear, 2.6, { curve: easeOut });
  await hold(0.5);

  mark("generador");
  await caption("Senoidal de 0,5 Vpp y 1 kHz a la entrada", "Pasa a la base por un capacitor; la fuente de 12 V lo polariza en la región activa");
  await camTo(gen, 1.3, { mouseTo: "fgen:btn:OUTPUT" });
  await clickOn("fgen:btn:OUTPUT", 0.4, 0.5);
  if (!(await ev(() => window.__capture.bench.gen.output))) throw new Error("El clic no encendió el generador");

  mark("ganancia");
  await camTo(scope, 1.4, { mouseTo: corner });
  await caption("Sale ≈ 4,5 veces más grande, e invertida", "CH1 (amarillo): la entrada · CH2 (celeste): el colector");
  await hold(2.6);

  mark("recorte");
  await caption("Con más señal, se recorta", "Abajo el transistor se satura y arriba se corta");
  await camTo(both, 1.3, { mouseTo: "fgen:btn:AMPL" });
  await clickOn("fgen:btn:AMPL", 0.3, 0.3);
  await wheel("fgen:knob", 3, { shift: true, every: 14 }); // de a 1 V: 0,5 → 3,5 Vpp
  await hold(0.4);
  const vpp = await ev(() => window.__capture.bench.gen.vpp);
  if (vpp < 3.4) throw new Error(`La perilla no llegó a subir la amplitud (quedó en ${vpp} Vpp): ¿la tapa algo desde esta toma?`);

  mark("autoset");
  await caption("AUTOSET", "La salida recortada y asimétrica: el reposo no queda al medio");
  await camTo(scopeWide, 1.2, { mouseTo: "scope:btn:AUTO" });
  await clickOn("scope:btn:AUTO", 0.3, 0.5);
  if ((await ev(() => window.__capture.bench.scope.ch[1].vdiv)) < 2) throw new Error("El clic no llegó al botón AUTOSET");
  await camTo(scope, 1.2, { mouseTo: corner });
  await hold(1.8);

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `Transistores, zener y potenciómetro · ejercicios de β, ganancia y Vz<br><code>${LINK || "mesa-electronica-3d.vercel.app"}</code>`, "Nuevo");
  await camTo(end, 2.4, { curve: (t) => t });
  await hold(0.5);
}

/**
 * Clip de la v0.5.0 (~35 s): el modo Ejercicio (valores tapados, una medición, un error de prefijo que la
 * corrección explica y la respuesta correcta) y después el emisor común (ganancia, recorte y AUTOSET).
 */
async function guionNovedades() {
  const SEED = 4821; // serie-4821: R2 tapado, 4,26 V
  await loadCircuit("serie");
  const lcd = await ev(() => window.__capture.facing("dmm:lcd", 0.17, 0.005, 0.0));
  // el protoboard de frente y arriba: las cintas de los resistores se leen
  const [exFar, exNear] = await ev(() => {
    const a = window.bb.holeWorld("12c");
    const b = window.bb.holeWorld("16c");
    const t = { x: (a.x + b.x) / 2, y: a.y, z: (a.z + b.z) / 2 };
    return [
      { pos: [t.x - 0.01, t.y + 0.12, t.z + 0.12], target: [t.x, t.y, t.z - 0.01] },
      { pos: [t.x - 0.006, t.y + 0.075, t.z + 0.07], target: [t.x, t.y, t.z - 0.008] },
    ];
  });
  mouse = [VIEW.width * 0.4, VIEW.height * 0.8];
  await warmup(exFar);

  mark("ejercicio");
  await caption("Nuevo: modo Ejercicio", "Valores al azar y tapados, como en un práctico de laboratorio");
  await moveTo('.seg.mode [data-mode="exercise"]', 0.9);
  await hold(0.2);
  // la semilla sale de Math.random: se fija solo durante el clic para que el clip sea siempre el mismo
  await ev((r) => {
    window.__rnd = Math.random;
    Math.random = () => r;
  }, (SEED - 1000 + 0.5) / 9000);
  await click(0.05);
  await ev(() => (Math.random = window.__rnd));
  if (!(await ev(() => location.search.includes("ejercicio=serie-")))) throw new Error("El clic no arrancó el ejercicio");
  await ev(() => {
    const b = window.__capture.bench;
    b.psu.output = true;
    b.dmm.setDial("VDC");
    b.dmm.red = "VOhm";
  });
  await camTo(exNear, 2.2, { mouseTo: [VIEW.width * 0.4, VIEW.height * 0.8], curve: easeOut });
  await hold(0.4);

  mark("medir");
  await caption("Medí la tensión sobre R2", "Con el multímetro, como en el laboratorio");
  await key("r", 0.1);
  await moveTo("hole:12b", 0.6);
  await hold(0.15);
  await click(0.2);
  await key("n", 0.1);
  await moveTo("hole:16b", 0.5);
  await hold(0.15);
  await click(0.3);
  await camTo(lcd, 1.1, { mouseTo: [VIEW.width * 0.05, VIEW.height * 0.07] });
  await hold(1.3);
  const shown = await ev(() => window.__capture.bench.dmm.display.value);
  if (!(shown > 1 && shown < 10)) throw new Error(`El multímetro no muestra la tensión de R2 (${shown})`);
  const reading = shown.toFixed(3).replace(".", ",");

  mark("prefijo");
  await caption("Si te equivocás, te dice qué pasó", "La respuesta va con su unidad");
  await camTo(exNear, 1.0, { mouseTo: [VIEW.width * 0.62, VIEW.height * 0.5] });
  await panelScrollTo("#exercise", 0.7);
  await moveTo('.ex-task[data-i="0"] input', 0.5);
  await click(0.1);
  await typeText(`${reading} mV`);
  await clickOn('.ex-task[data-i="0"] .ex-check', 0.4, 0.2);
  if (!(await ev(() => !!document.querySelector('.ex-task[data-i="0"] .ex-msg.bad')))) throw new Error("La corrección no marcó el error de prefijo");
  await hold(2.8); // el mouse queda sobre el panel: sobre el protoboard aparecerían sus carteles

  mark("correcto");
  await caption("La tolerancia es la del instrumento", "Tres intentos por consigna, con puntaje y link para compartir");
  await moveTo('.ex-task[data-i="0"] input', 0.4);
  await click(0.1);
  await key("Control+a", 0.05);
  await typeText(reading);
  await key("Enter", 0.2);
  if (!(await ev(() => !!document.querySelector('.ex-task[data-i="0"] .ex-result.ok')))) throw new Error("La respuesta correcta no se aceptó");
  await hold(2.4);

  mark("transistores");
  // detrás de la placa: vuelve a la práctica y arma el emisor común
  await caption(null);
  await card("Y además, transistores", "BC547B y 2N2222A, zener y potenciómetros", "Nuevo");
  await hold(0.5);
  await ev(() => document.querySelector('.seg.mode [data-mode="practice"]').click());
  await loadCircuit("emisor");
  const gen = await ev(() => window.__capture.facing("fgen:body", 0.36, 0.06, 0.0));
  const scope = await ev(() => window.__capture.facing("scope:screen", 0.235, 0.02, 0.0));
  const scopeWide = await ev(() => window.__capture.facing("scope:body", 0.43, 0.05, 0.0));
  const both = { pos: [0.215, 1.03, 0.6], target: [0.2, 0.735, -0.1] };
  const end = { pos: [0.06, 1.06, 0.86], target: [0.05, 0.71, 0.0] };
  const corner = [VIEW.width * 0.05, VIEW.height * 0.07]; // arriba, sobre el panel perforado: lejos de la leyenda
  await ev(() => (window.__capture.bench.psu.output = true));
  await ev(() => window.__capture.panelScroll(0));
  // la placa se va (τ ≈ 0,45 s) mientras la cámara se acerca al generador
  const genFar = { pos: gen.pos.map((v, i) => gen.target[i] + (v - gen.target[i]) * 1.35), target: gen.target };
  await cam(genFar.pos, genFar.target);
  await hold(1.6);
  await card(null);
  await camTo(gen, 2.4, { curve: easeOut }); // 5 τ: la placa ya no se ve cuando aparece la leyenda

  mark("generador");
  await caption("Amplificador emisor común", "Senoidal de 0,5 Vpp y 1 kHz a la entrada de un BC547B");
  await clickOn("fgen:btn:OUTPUT", 0.6, 0.4);
  if (!(await ev(() => window.__capture.bench.gen.output))) throw new Error("El clic no encendió el generador");

  mark("ganancia");
  await camTo(scope, 1.3, { mouseTo: corner });
  await caption("Sale ≈ 4,5 veces más grande, e invertida", "CH1 (amarillo): la entrada · CH2 (celeste): el colector");
  await hold(2.2);

  mark("recorte");
  await caption("Con más señal, se recorta", "Abajo el transistor se satura y arriba se corta");
  await camTo(both, 1.2, { mouseTo: "fgen:btn:AMPL" });
  await clickOn("fgen:btn:AMPL", 0.3, 0.3);
  await wheel("fgen:knob", 3, { shift: true, every: 14 });
  await hold(0.3);
  if ((await ev(() => window.__capture.bench.gen.vpp)) < 3.4) throw new Error("La perilla no llegó a subir la amplitud");
  await camTo(scopeWide, 1.1, { mouseTo: "scope:btn:AUTO" });
  await clickOn("scope:btn:AUTO", 0.3, 0.4);
  if ((await ev(() => window.__capture.bench.scope.ch[1].vdiv)) < 2) throw new Error("El clic no llegó al botón AUTOSET");
  await camTo(scope, 1.1, { mouseTo: corner });
  await hold(1.8);

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `Ejercicios con corrección automática · transistores, zener y potenciómetros<br><code>${LINK || "mesa-electronica-3d.vercel.app"}</code>`, "v0.5.0");
  await camTo(end, 2.4, { curve: (t) => t });
  await hold(0.6);
}

/**
 * Novedades de la v0.6.0 (~38 s): arma el circuito del LED desde el protoboard vacío, con piezas de
 * la bandeja y puentes de agujero a agujero, lo enciende, lo comparte como práctico con los valores
 * tapados y abre el link como lo vería un alumno.
 */
async function guionArmado() {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new globalThis.URL(URL).origin });
  await loadCircuit("libre");
  if ((await ev(() => document.querySelector("#circuit").value)) !== "libre") throw new Error("No se abrió el protoboard vacío");
  // protoboard y bandeja, más cerca que la vista «Armado»: en el teléfono las piezas se tienen que leer
  const build = { pos: [0.049, 0.831, 0.247], target: [0.049, 0.676, 0.137] };
  const bbClose = { pos: [-0.034, 0.737, 0.17], target: [-0.034, 0.677, 0.1] };
  const far = { pos: [0.03, 1.0, 0.6], target: [0.04, 0.68, 0.06] };
  const end = { pos: [0.06, 1.06, 0.86], target: [0.05, 0.71, 0.0] };
  const corner = [VIEW.width * 0.05, VIEW.height * 0.07]; // arriba, sobre el panel perforado: lejos de la leyenda
  mouse = corner;
  await warmup(far);
  const parts = () => ev(() => window.__capture.bench.circuit.parts.map((p) => p.id).join(","));
  const jumpers = () => ev(() => window.__capture.bench.circuit.jumpers.length);
  /** Toma una pieza de la bandeja y la clava, un clic por agujero. */
  async function place(bin, holes) {
    await clickOn(`tray:${bin}`, 0.65, 0.2);
    for (const h of holes) await clickOn(`hole:${h}`, 0.5, 0.15);
  }

  mark("bandeja");
  await caption("Nuevo: armado libre", "Tomá piezas de la bandeja y armá tu propio circuito");
  await camTo(build, 2.2, { curve: easeOut });
  await place("resistor", ["8c", "12c"]);
  await place("led", ["12h", "11h"]);
  if ((await parts()) !== "R1,LED1") throw new Error(`Las piezas no quedaron colocadas (${await parts()})`);

  mark("puentes");
  await caption("Puentes de agujero a agujero", "Un clic en cada punta, y la simulación sigue mientras armás");
  for (const [a, b] of [["RT+:8", "8a"], ["12e", "12f"], ["11j", "RB-:11"]]) await place("jumper", [a, b]);
  if ((await jumpers()) !== 3) throw new Error(`Faltan puentes (${await jumpers()})`);

  mark("encender");
  await caption("Encendé la fuente: el LED prende", "Cada pieza tiene su valor real, sorteado dentro de la tolerancia");
  await panelScrollTo("#psuReadout", 0.7, 64);
  await clickOn("#output", 0.6, 0.2);
  if (!(await ev(() => window.__capture.bench.psu.output))) throw new Error("El clic no encendió la fuente");
  await camTo(bbClose, 1.5, { mouseTo: corner });
  await hold(1.2);

  mark("compartir");
  await caption("Compartilo como práctico", "Con título, consignas y los valores tapados");
  await panelScrollTo("#freeSec", 0.8);
  await clickOn("#freeTitle", 0.6, 0.1);
  await key("Control+a", 0.05);
  await typeText("LED con resistencia", 0.05);
  await clickOn("#freeTasks", 0.5, 0.1);
  await typeText("Medí la tensión sobre el LED.", 0.035);
  await key("Enter", 0.1);
  await typeText("Calculá la corriente que lo atraviesa.", 0.035);
  await clickOn("#freeHidden", 0.5, 0.25);
  if (!(await ev(() => document.querySelector("#freeHidden").checked))) throw new Error("No se marcó «Tapar los valores»");
  await clickOn("#freeShare", 0.5, 0.5);
  const link = await ev(() => (document.querySelector("#freeLinks")?.hidden ? "" : document.querySelector("#freeShareUrl")?.value ?? ""));
  if (!link.includes("?practico=")) throw new Error("Compartir no generó el link");
  // el clic se ve, pero no abre otra pestaña: el video corta a la misma mesa con el link cargado
  await ev(() => document.querySelector("#freeOpen").addEventListener("click", (e) => e.preventDefault(), { once: true }));
  await clickOn("#freeOpen", 0.6, 0.35);

  mark("practico");
  // corte: la misma mesa con el link abierto, como la ve el alumno (con ?capture no se abre solo al cargar)
  await ev((l) => window.openPractico(new globalThis.URL(l).searchParams.get("practico")), link);
  const title = await ev(() => document.querySelector("#circuit").selectedOptions[0]?.textContent ?? "");
  if (!title.includes("LED con resistencia")) throw new Error(`El link no abrió el práctico (${title})`);
  await ev(() => {
    window.__capture.bench.psu.output = true;
    window.__capture.panelScroll(window.__capture.panelOffset("ol.tasks", 60));
    for (const t of document.querySelectorAll(".toast")) t.remove(); // el «copiado» es de la otra pestaña
  });
  await moveMouseRaw(corner);
  await cam(bbClose.pos, bbClose.target);
  await caption("Quien abre el link recibe el práctico", "Los valores van tapados y las consignas, en la guía");
  // acercamiento lento a la cinta de R1
  await camTo({ pos: [-0.034, 0.718, 0.14], target: [-0.034, 0.678, 0.096] }, 3.0);

  mark("final");
  await caption(null);
  await card("Mesa de electrónica 3D", `Armado libre y prácticos compartidos por link<br><code>${LINK || "mesa-electronica-3d.vercel.app"}</code>`, "v0.6.0");
  await camTo(end, 2.4, { curve: (t) => t });
  await hold(0.6);
}

const GUIONES = { showcase: guionShowcase, led: guionLed, osciloscopio: guionOsciloscopio, transistores: guionTransistores, novedades: guionNovedades, armado: guionArmado };
if (!GUIONES[GUION]) throw new Error(`Guion desconocido: ${GUION} (hay: ${Object.keys(GUIONES).join(", ")})`);
await GUIONES[GUION]();

// ------------------------------------------------------------------ fin
console.log(`Total: ${(frame / FPS).toFixed(1)} s (${frame} cuadros) en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
writeFileSync(PREVIEW ? join(PREVIEW_DIR, "marks.json") : OUT.replace(/\.mp4$/, ".marks.json"), JSON.stringify(marks, null, 2));
await browser.close();
if (ff) {
  ff.stdin.end();
  await once(ff, "close");
  console.log(`Listo: ${OUT}`);
}
