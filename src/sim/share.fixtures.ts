/**
 * Links v1 guardados. ESTOS LINKS TIENEN QUE SEGUIR DECODIFICANDO IGUAL PARA SIEMPRE: son como los prácticos que la
 * gente comparte y guarda, y el formato v1 no se reinterpreta nunca (si cambia, sube la versión y se agrega otro
 * caso). No se regeneran ni se editan: si un test que los usa falla, lo que cambió es el decodificador, no el link.
 */

/** La copia del circuito guía «emisor» con la semilla 4242, armada una sola vez con `encodeCircuit`. */
export const EMISOR_V1 =
  "1.bVXBbhs3EP2VAU8SQssko5WMLXqwVRduURSoWugi6DDaHdt0uOSa3DXgBAV6TK_9gxyNwoe2hwLtLbqn_5AvKYZrK06Qi6AdPb6Z9_hm9UokUU7N1EjhRTmXohOlWITWItQEb38_blpnz22FdYhAjU0hQhWa3T_-7b9CikqUa3HqK_L17g4cwnlPviMYaQOrMdxCQ_XuHshB2_suMGekNqQgIVkPiXZ_oCv54BYTwXVPNQLC-19fg5EaVtByWwe1vcmtl_pgaWD07XM-0nsC5C-djQhGjSVDH4ZkCiVnBayg2b1JgFu8CjDispbTAlYlfHMK-8fmOLdanvLQ5KAKjqouREBgKfD-9W974Nu_YSrn8OLdXT5fSAOriZAffCAHF-QpZtNGiXywNToWr2QBq7ZlVnhx9nI8gcWZhhE2GK1zYQyUWBD5LmKNcAuLMwOjihyljsZPB5NAHrAKrcPGEnt7vMhGJnS2Ribi4aaygBuqKA0uXET0NQGB9TcUOwaOqh59HZ62Tf2W5BOuLV7hmBV-h3CBHn1l9w2WCziE0fIUnkGksYQqeIgEX4IpoFnB4d7lI3h3V-6NOwStculhypmEW-g9tKEK0JAPKTO5kOAGXYiUIBI6ShNYYLLgOUstsZia4N2f5ZCUFKBGcAEam5qQKaoe3XVvKcLJopjOTyQM9d6D-d4YY445i1BTavvdXWK6CputxegCM9WY4KYn1yG0GJEz-lFAkr1g5_Y51FN26sd-u7vnGvICdX3NvJjllYAx2m1esCF_z3MmEgFWl9jlSLcYuyxtyG1NT65jRA66iD7ZlAfAro9YwqoitoUv65FacTTHX3zS0DyEMPEyViF2CB0r3t35R-SIy1R-JNQHaDFllrzdLHOhoaYrzD_EPGLeaGgpBj7gkL3urO-xzBu_u3Pyk_0oFMcAocGEY3AECSuMu_vBh-Aw2pdY2d1ffth2flNM4ASvdm_yGydS1VOOJL8E4OxlXoN9Titk44dIDTY2tsOa88JXudBwizwqJY4E6w4wOq-Gqzkcmf9-4YU_yqnlzZ8r8F-Ph9hyt_FEbKS4FKWS4kaUa22kmuiNFK0o12sRhRTLhZBaroWe1kIKPb0QGzmdKyXVRBVSTUyxkQ9ILaSRa2EUI416RH4OaoR8nqGWn04OSqPERmr1efSpkFMeYfaI1rMH9MfgKt-qkEWmvuQp9CVPMZnTwZwR10KKH7SQs6yIEbrInzPGiWHLxGYjxVV2YPnTs1JPs3AUUknNJFw0Kmv8UNTFea6cswmaGS74_8Xoq0eFR0KKZD2Jx8kLqTZShAF2npvswTPB0hSLk2s1MdxGiq8WYiPXeng4zg9KKimiTSQ2m5__Bw";

/** Las consignas que lleva EMISOR_V1 (las de «emisor» en ese momento; los cambios posteriores del guía no los tocan). */
export const EMISOR_V1_TASKS: string[] = [
  "Encendé la fuente (12 V) y medí el punto de reposo, sin señal: la base queda a ≈ 2,1 V por el divisor R1-R2 (J3 la une a la tira 20), el emisor ≈ 0,65 V más abajo (≈ 1,45 V: IE ≈ 1,45 mA por RE) y el colector a 12 V − 1,45 mA · 4,7 kΩ ≈ 5,2 V.",
  "Encendé el generador (senoidal de 0,5 Vpp a 1 kHz). CH1 (amarillo) es la entrada y CH2 (celeste) el colector, en acoplamiento AC: la salida es ≈ 4,5 veces más grande e invertida (cuando la entrada sube, la salida baja).",
  "La ganancia es ≈ RC / (RE + re), con re = 25 mV / IE ≈ 18 Ω: 4,7 kΩ / 1018 Ω ≈ 4,6, y un poco menos con los valores reales. Casi no depende de β: por eso da lo mismo con cualquier BC547B, o con un 2N2222A, si después de cambiarlo lo das vuelta para que el colector siga en la tira 14.",
  "Subí la amplitud de a poco: arriba de ≈ 1,3 Vpp se achata la parte de abajo de la salida (el transistor satura: Vce no baja de ≈ 0,2 V); arriba de ≈ 2,5 Vpp se recorta también arriba (corte: el colector no pasa de 12 V).",
  "C1 deja pasar la señal pero no la continua: sin él, el generador (50 Ω a masa) le sacaría la polarización a la base. Bajá la frecuencia a 20 Hz: la ganancia cae a menos de la mitad porque C1 ya no es un corto (fc ≈ 1/(2π · 8 kΩ · 470 nF) ≈ 40 Hz).",
];
