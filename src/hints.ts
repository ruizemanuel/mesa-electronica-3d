import type { Editor } from "./editor";
import { IS_TOUCH, TAP } from "./input";
import type { Bench, ProbeId } from "./sim/bench";
import type { FreeCircuit } from "./sim/freebuild";
import { freeHint } from "./sim/freehint";
import { formatSI } from "./sim/resistor";
import { esc } from "./ui/esc";

export interface HintDeps {
  bench: Bench;
  editor: Editor | null;
  holdName: Record<ProbeId, string>;
  // Getter: desestructurado al crear las pistas queda con el valor del arranque.
  readonly holding: ProbeId | null;
}

export function createHints(deps: HintDeps): { compute(): string } {
  const { bench, editor } = deps;
  /** La pista del circuito libre, calculada solo cuando cambia el circuito (cada edición da un objeto nuevo): no aloca en el resto de los ciclos. */
  let hintFc: FreeCircuit | null = null;
  let hintText: string | null = null;
  function freeHintOf(fc: FreeCircuit): string | null {
    if (fc !== hintFc) {
      hintFc = fc;
      hintText = freeHint(fc.def);
    }
    return hintText;
  }
  function computeHint(): string {
    const b = bench;
    const d = b.dmm;
    // en el armado libre el generador está siempre, pero cuenta recién cuando tiene alguna pinza clavada
    const gen = b.circuit.gen?.pos || b.circuit.gen?.neg ? b.circuit.gen : undefined;
    const t = (s: string) => `<span class="i">💡</span> ${s}`;
    const w = (s: string) => `<span class="i">⚠️</span> ${s}`;
    if (deps.holding)
      return t(
        IS_TOUCH
          ? `Sosteniendo <b>${deps.holdName[deps.holding]}</b>: apoyá el dedo sobre la mesa y arrastrá. La mira va un poco más arriba del dedo; al soltar, se apoya donde está la mira. Soltar en un lugar vacío la devuelve a la mesa.`
          : `Sosteniendo <b>${deps.holdName[deps.holding]}</b>: hacé clic en un agujero del protoboard, en la pata de un componente o en un borne de la fuente. <kbd>Esc</kbd> cancela.`,
      );
    if (b.groundLoop())
      return w(
        "<b>Lazo de masa</b>: la pinza de masa del osciloscopio y la del generador van las dos a la tierra del enchufe. Al apoyarla en otro nodo, ese nodo queda en corto con la masa del generador. Usá un solo punto de masa (el riel −) y medí las diferencias con dos canales.",
      );
    const swollen = [...b.caps.values()].find((c) => c.state === "inflado");
    if (swollen) return w(`<b>${swollen.id}</b> está inflado (abierto). Reemplazalo en el panel de componentes.`);
    const hotCap = [...b.caps.values()].find((c) => c.reversed && c.tempC > 40);
    if (hotCap) return w(`<b>${hotCap.id}</b> está al revés y se calienta (${hotCap.tempC.toFixed(0)} °C): la fuga inversa lo hace conducir como un diodo. Dalo vuelta.`);
    if (d.leadAlert) return w("<b>LEAd</b>: la punta roja está en una borna de corriente pero la llave no está en ese modo. Así el multímetro es un <b>cortocircuito</b> entre las puntas.");
    if ((d.dial === "mA" && d.fuseMa.blown) || (d.dial === "A" && d.fuseA.blown)) return w("El fusible de esa borna está quemado: el multímetro va a marcar 0. Cambialo en el panel.");
    const hot = [...b.diodes.values()].find((p) => p.state === "ok" && p.model.led && p.current > p.model.ifMax);
    if (hot) return w(`<b>${hot.id}</b> conduce ${formatSI(hot.current, "A", 2)} y su máximo es ${formatSI(hot.model.ifMax, "A")}: se está calentando (${hot.tempC.toFixed(0)} °C).`);
    const burnt = [...b.diodes.values()].find((p) => p.state === "quemado");
    if (burnt) return w(`<b>${burnt.id}</b> está quemado (abierto). Reemplazalo en el panel de componentes.`);
    // las pistas del protoboard van después de los avisos de lo que pasa en el circuito (lazo de masa, calor, humo, un fusible, el LEAd):
    // un riel suelto no puede esconder un LED que se quema. Son solo de quien arma: un práctico compartido no las muestra (delatarían las fallas puestas a propósito)
    if (editor?.active && editor.fc) {
      const hint = freeHintOf(editor.fc);
      if (hint) return t(esc(hint));
    }
    if (gen && !b.gen.output) return t(`La salida del generador está apagada: presioná <b>OUTPUT</b> en el generador (o en el panel).`);
    if ((d.dial === "mA" || d.dial === "A") && d.red === "VOhm") return t(`Para medir corriente pasá la punta roja a la borna <b>${d.dial === "A" ? "10A" : "mA"}</b>.`);
    if ((d.dial === "mA" || d.dial === "A") && !b.jumperRemoved())
      return t(`El amperímetro va en <b>serie</b>: quitá un puente (${TAP.toLowerCase()} sobre él) y apoyá las puntas en los dos agujeros que quedaron sueltos.`);
    if ((d.dial === "OHM" || d.dial === "CONT") && b.psu.output) return w("Estás midiendo resistencia con la fuente encendida: la lectura no es válida. Apagá la salida (OUTPUT).");
    if (d.dial === "DIODE" && b.psu.output) return w("La prueba de diodos se hace con el circuito <b>sin alimentar</b>: apagá la salida (OUTPUT).");
    if (d.dial === "DIODE")
      return t(
        "<b>▶︎| Prueba de diodos</b>: el multímetro inyecta 1 mA. Punta roja en el ánodo y negra en el cátodo: marca la caída en directa (≈ 0,55 V un diodo de silicio, 1,6–2,7 V un LED, que además se prende apenas). Al revés marca <b>OL</b>.",
      );
    if (d.dial === "OHM" && b.probes.red && b.probes.black && b.jumpersAsBuilt())
      return t("Medir un resistor <b>en el circuito</b> incluye los caminos en paralelo. Para medirlo solo, abrí los puentes que lo conectan al resto.");
    if (d.dial === "VAC" && !b.transient) return t("En V~ (alterna) una tensión continua se lee ≈ 0: el instrumento bloquea la componente DC.");
    if (d.dial === "VAC") return t("En V~ el multímetro mide el valor eficaz verdadero (TRUE RMS) de la parte alterna, con un ancho de banda de unos pocos kHz: a frecuencias altas lee de menos.");
    if (d.dial === "VDC" && b.transient && gen) return t("Con una señal que varía, en V⎓ el multímetro muestra el <b>promedio</b>: integra durante ≈ 0,3 s. Para ver la forma de onda está el osciloscopio.");
    if (gen && d.dial === "OFF") {
      const sc = b.scope;
      if (b.speed < 0.95) return t(`La señal es rápida para este equipo: la simulación va en cámara lenta (×${b.speed.toFixed(2).replace(".", ",")}). En el osciloscopio no se nota: la traza es la misma.`);
      if (sc.measures.every((m) => m?.clipped)) return t("La señal no entra en la pantalla: girá VOLTS/DIV (o usá <b>AUTOSET</b>) hasta que ocupe unas 6 divisiones.");
      if (sc.cursor.mode === "off")
        return t(`Para medir tiempos y tensiones encendé los cursores con <b>CURSOR</b> y arrastralos sobre la pantalla${IS_TOUCH ? " del panel" : " (la del osciloscopio o la del panel)"}. <b>AUTOSET</b> acomoda las escalas solo.`);
      return t(`Cursores de ${sc.cursor.mode === "time" ? "tiempo: ΔT es el tiempo entre A y B, y 1/ΔT la frecuencia si abarcan un período" : "tensión: ΔV es la diferencia entre A y B"}. El cursor que se mueve es el más cercano a donde ${IS_TOUCH ? "apoyás el dedo" : "hacés clic"}.`);
    }
    if (d.dial === "OFF") return t(IS_TOUCH ? "Encendé el multímetro: tocá la llave del lado derecho para girarla (o elegí la función en el panel)." : "Encendé el multímetro girando la llave (clic o rueda sobre ella).");
    if (!b.psu.output && !gen && (d.dial === "VDC" || d.dial === "mA" || d.dial === "A")) return t(`La salida de la fuente está apagada: presioná <b>OUTPUT</b>${IS_TOUCH ? "" : " (o la tecla <kbd>O</kbd>)"}.`);
    if (!b.probes.red || !b.probes.black) return t(IS_TOUCH ? "Tomá una punta (botones del panel o tocándola en la mesa) y apoyala en el circuito." : "Tomá las puntas (clic en ellas, o teclas <kbd>R</kbd> y <kbd>N</kbd>) y apoyalas en el circuito.");
    if (b.psu.output && b.psu.mode === "CC") return t("La fuente está en <b>CC</b>: limita la corriente y baja la tensión. Subí el límite de corriente si querés que vuelva a CV.");
    return t(`Anotá las lecturas en el cuaderno${IS_TOUCH ? "" : " (<kbd>Espacio</kbd>)"} para calcular la potencia.`);
  }

  return { compute: computeHint };
}
