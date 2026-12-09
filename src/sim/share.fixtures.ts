/**
 * Links v1 guardados. ESTOS LINKS TIENEN QUE SEGUIR DECODIFICANDO IGUAL PARA SIEMPRE: son como los prácticos que la
 * gente comparte y guarda, y el formato v1 no se reinterpreta nunca (si cambia, sube la versión y se agrega otro
 * caso). No se regeneran ni se editan: si un test que los usa falla, lo que cambió es el decodificador, no el link.
 */

/** La copia del circuito guía «emisor» con la semilla 4242, armada una sola vez con `encodeCircuit`. */
export const EMISOR_V1 =
  "1.bVXBbhs3EP2VAU8SQsskrZWMLXqwVRduUBSoW-gi6DDaHdt0uOSG3DVgBwV6TK_9gxyNwoe2hwLtzbqn_5AvKYZrq06QiyByH9_Me3yz-0YkUU7N1EjhRTmXohOlWITWItQED78dNa2z57bCOkSgxqYQoQrN9m__8I-QohLlSpz4iny9vQOHcN6T7whG2sByDDfQUL29B3LQ9r4LzBmpDSlISNZDou3v6Eo-uMFE8LqnGgHhwy9vwUgNS2i5rIPaXufSZ3rvzMDo5QEf6T0B8p_ORgSjxpKhj00yhZKzApbQbN8lwA1eBRjxtpbTApYlfHMCu2VzlEudnXDT5KAKjqouREBgKfDh7a874MNfMJVzePX-Lp8vpIHlRMj_fSAHF-QpZtNGiXywNToWr2QBy7ZlVnh1ejuewOJUwwgbjNa5MAZKLIh8F7FGuIHFqYFRRY5SR-PnjUkgD1iF1mFjib09WmQjEzpbIxNxc1NZwDVVlAYXLiL6moDA-muKHQNHVY--Ds_Lpn5D8hnXBq9wzAq_RbhAj76yuwJnC9iH0dkJvIBIYwlV8BAJvgRTQLOE_Z3Lh_D-rtwZtw9a5a3HLmcSbqD30IYqQEM-pMzkQoJrdCFSgkjoKE1ggcmC5yy1xGJqgvd_lENSUoAawQVobGpCpqh6dK97SxGOF8V0fixh2O89mO-MMeaIswg1pbbf3iWmq7DZWIwuMFONCa57ch1CixE5ox8FJNkLdm6XQz1lp37oN9t73kMeoK6vmRezvBIwRrvJAzbk7yBnIhFgdYldjnSLscvShtzW9Ow6RuSgi-iTTbkB7PqIJSwrYlv4sp6oFUdz_MUnBc1jCBMPYxVih9Cx4u2df0KOeJvKj4T6AC2mzJKnm2UuNNR0hflBzC3miYaWYuADDtnrzvoeyzzx2zsnP5mPQnEMEBpMOAZHkLDCuL0ffAgOo73Fym7_9MO085tiAsd4tX2X3ziRqp5yJPklAKe3eQx2Oa2QjR8iNdjY2A5rzgtf5ULDDXKrlDgSrDvA6LwarmZ_ZP79mQf-MKeWJ3-uwH89HmLL1cYTsZbiUpRKimtRrrSRaqLXUrSiXK1EFFKcLYTUciX0tBZS6OmFWMvpXCmpJqqQamKKtXxEaiGNXAmjGGnUE_JzUCPkQYZaXh3vlUaJtdTq8-gTIafcwuwJrWeP6I_BVb5VIYtMfcld6EvuYjKnvTkjXgspvtdCzrIiRugi_84YJ4YpE-u1FFfZgZeaK_74otTTrB6FVFIz00vz-MSorPbZk4NMe563z9kTzYQX_Lkx-upJ8KGQIllP4klIIdVaijDAznO5HXgmWKlirXKlJoZrSfHVQqzlSg-Lo7xQUkkRbSKxXv_0Hw";

/** Las consignas que lleva EMISOR_V1 (las de «emisor» en ese momento; los cambios posteriores del guía no los tocan). */
export const EMISOR_V1_TASKS: string[] = [
  "Encendé la fuente (12 V) y medí el punto de reposo, sin señal: la base queda a ≈ 2,1 V por el divisor R1-R2 (J3 la une a la tira 20), el emisor ≈ 0,65 V más abajo (≈ 1,45 V: IE ≈ 1,45 mA por RE) y el colector a 12 V − 1,45 mA · 4,7 kΩ ≈ 5,2 V.",
  "Encendé el generador (senoidal de 0,5 Vpp a 1 kHz). CH1 (amarillo) es la entrada y CH2 (celeste) el colector, en acoplamiento AC: la salida es ≈ 4,5 veces más grande e invertida (cuando la entrada sube, la salida baja).",
  "La ganancia es ≈ RC / (RE + re), con re = 25 mV / IE ≈ 18 Ω: 4,7 kΩ / 1018 Ω ≈ 4,6, y un poco menos con los valores reales. Casi no depende de β: por eso da lo mismo con cualquier BC547B, o con un 2N2222A, si después de cambiarlo lo das vuelta para que el colector siga en la tira 14.",
  "Subí la amplitud de a poco: arriba de ≈ 1,3 Vpp se achata la parte de abajo de la salida (el transistor satura: Vce no baja de ≈ 0,2 V); arriba de ≈ 2,5 Vpp se recorta también arriba (corte: el colector no pasa de 12 V).",
  "C1 deja pasar la señal pero no la continua: sin él, el generador (50 Ω a masa) le sacaría la polarización a la base. Bajá la frecuencia a 20 Hz: la ganancia cae a menos de la mitad porque C1 ya no es un corto (fc ≈ 1/(2π · 8 kΩ · 470 nF) ≈ 40 Hz).",
];
