/**
 * Fechas del hotel (YYYY-MM-DD) en la hora de México. `new Date().toISOString()` da el día en UTC, que a partir de las 18:00
 * del hotel ya es el día siguiente: para "hoy" usar siempre estas funciones, tanto en el servidor como en el navegador.
 */
const formatter = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día del hotel en el instante dado (por defecto, ahora). */
export function hotelDate(at: Date | number = Date.now()): string {
  return formatter.format(at);
}

/** Hoy en el hotel, más o menos los días indicados (aritmética de calendario, sin horas). */
export function hotelToday(offsetDays = 0): string {
  return new Date(Date.parse(`${hotelDate()}T00:00:00Z`) + offsetDays * 86_400_000).toISOString().slice(0, 10);
}
