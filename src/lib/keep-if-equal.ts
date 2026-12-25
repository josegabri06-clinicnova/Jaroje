/** Compara datos llegados por JSON; se detiene en la primera diferencia */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every(k => k in y && sameData(x[k], y[k]));
}

/**
 * Para las lecturas que se repiten solas: `setReservas(keepIfEqual(nuevas))` conserva la lista anterior si no ha cambiado nada,
 * y así React no vuelve a pintar la pantalla cada 45 segundos sin motivo.
 */
export const keepIfEqual = <T>(next: T) => (prev: T): T => (sameData(prev, next) ? prev : next);
