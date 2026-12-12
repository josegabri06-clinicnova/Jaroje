/**
 * Fechas del hotel (YYYY-MM-DD) en la hora de México. `new Date().toISOString()` da el día en UTC, que a partir de las 18:00
 * del hotel ya es el día siguiente: para "hoy" usar siempre estas funciones, tanto en el servidor como en el navegador.
 */
const formatter = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día del hotel en el instante dado (por defecto, ahora). */
export function hotelDate(at: Date | number = Date.now()): string {
  return formatter.format(at);
}

export const PAST_DATE_MESSAGE = 'No se puede reservar en días que ya pasaron: la llegada tiene que ser hoy o más adelante.';

/** ¿La fecha (aaaa-mm-dd) es anterior a hoy en el hotel? Vacía o nula no cuenta. */
export function isBeforeHotelToday(date: unknown): boolean {
  const day = String(date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day < hotelToday();
}

/**
 * Para los campos de fecha: igual que isBeforeHotelToday, pero sin avisar mientras se está escribiendo el año con el teclado
 * (el navegador manda valores a medias como "0002-12-12"). El servidor sí rechaza cualquier fecha pasada.
 */
export const isPastPick = (date: unknown) => String(date ?? '') >= '2000-01-01' && isBeforeHotelToday(date);

/** Hoy en el hotel, más o menos los días indicados (aritmética de calendario, sin horas). */
export function hotelToday(offsetDays = 0): string {
  return new Date(Date.parse(`${hotelDate()}T00:00:00Z`) + offsetDays * 86_400_000).toISOString().slice(0, 10);
}
