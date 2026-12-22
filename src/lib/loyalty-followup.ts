/** Mensaje de fidelización "¡Nos encantará recibirte nuevamente!": se envía a los 11 meses de la SALIDA del huésped */

/** 11 meses de 30 días (como los 150 y 300 días que se usaban antes). Contados desde el día del check-out */
export const LOYALTY_DAYS_AFTER_CHECKOUT = 330;

/** Clave con la que se anota en `whatsapp_logs` (la plantilla de Meta es `recibimiento_nuevamente_v2`) */
export const LOYALTY_LOG_KEY = 'recibimiento_nuevamente_11m';

/** Horas del día (México) en que se envía: de 10:00 a 13:59 */
export const isLoyaltyHour = (hour: number): boolean => hour >= 10 && hour < 14;

/** ¿La salida de esta reserva fue hace justo 11 meses? `dueDay` es el día de salida que toca hoy (aaaa-mm-dd) */
export const isLoyaltyDue = (checkOut: unknown, dueDay: string): boolean =>
  String(checkOut || '').split('T')[0].split(' ')[0] === dueDay;
