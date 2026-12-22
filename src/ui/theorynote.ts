/** Con los valores tapados la casilla «Ver valores teóricos» no está en la página: no se la nombra. */
export function theoryNote(hidden: boolean, model: string): string {
  return hidden ? "" : `La línea punteada (con «Ver valores teóricos») es ${model}.`;
}
