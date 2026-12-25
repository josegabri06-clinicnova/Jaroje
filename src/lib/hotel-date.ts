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

/**
 * Fechas que usa el portal público de reservas: siempre las de México, no las del teléfono del huésped (alguien en España ya está
 * en el día siguiente mientras en el hotel todavía es hoy, y el portal le quitaba la noche de hoy).
 */
export function portalDates() {
  const today = hotelDate(); // se lee una sola vez: si cada fecha leyera la hora por su cuenta, a medianoche podrían salir de días distintos
  return { today, checkIn: shiftDay(today, 1), checkOut: shiftDay(today, 2), maxCheckIn: shiftDay(today, 365), maxCheckOut: shiftDay(today, 366) };
}

/** Hoy en el hotel, más o menos los días indicados (aritmética de calendario, sin horas). */
export function hotelToday(offsetDays = 0): string {
  return shiftDay(hotelDate(), offsetDays);
}

/** Un día aaaa-mm-dd más o menos los días indicados (aritmética de calendario, sin horas). */
const shiftDay = (day: string, offsetDays: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + offsetDays * 86_400_000).toISOString().slice(0, 10);

/** Día del hotel como texto. Igual que hotelDate, pero con una fecha inválida devuelve un texto en vez de lanzar un error. */
export function getLocalDateStr(date: Date = new Date()): string {
  return Number.isNaN(date.getTime()) ? 'NaN-NaN-NaN' : hotelDate(date);
}

/** Un día aaaa-mm-dd más o menos los días indicados ('' si no hay fecha o no es válida) */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const day = (dateStr || '').slice(0, 10);
  return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? '' : shiftDay(day, days);
}

export const getNextDayStr = (dateStr: string): string => addDaysToDateStr(dateStr, 1);

/** Noches entre dos días aaaa-mm-dd (mínimo 1; sin fechas, 1) */
export function getNightsBetweenDates(checkIn: string, checkOut: string): number {
  if (!checkIn || !checkOut) return 1;
  return Math.max(1, Math.round((Date.parse(`${checkOut}T12:00:00Z`) - Date.parse(`${checkIn}T12:00:00Z`)) / 86_400_000)) || 1;
}
