/** Sin mouse: una PC con pantalla táctil no cuenta. */
export const IS_TOUCH = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;

export const TAP = IS_TOUCH ? "Tocá" : "Clic";
