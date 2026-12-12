/**
 * Qué pasa con el dinero al cancelar una reserva, y qué reservas son de prueba.
 * Sin dependencias: lo usan el servidor y las pantallas.
 */
import { hotelDate, hotelToday } from '@/lib/hotel-date';

/**
 * Noches de antelación con las que cada plataforma todavía devuelve el dinero. Con menos, no se devuelve nada.
 * Las reservas directas (y cualquier otro canal) devuelven siempre lo pagado, sea anticipo o total.
 */
export const REFUND_NOTICE_DAYS = { airbnb: 13, booking: 3, expedia: 7 } as const;

/** true = se le devuelve al huésped lo que pagó (y por tanto sale de Finanzas); false = el hotel se lo queda */
export function refundsOnCancel(params: { channel?: string | null; checkIn?: string | null; cancelledAt?: string | null }): boolean {
  const channel = String(params.channel || '').toLowerCase();
  const platform = (['airbnb', 'booking', 'expedia'] as const).find((p) => channel.includes(p));
  if (!platform) return true;

  const checkIn = Date.parse(`${String(params.checkIn || '').slice(0, 10)}T00:00:00Z`);
  // Sin fecha de llegada no se puede saber: ante la duda no se borra ningún cobro
  if (Number.isNaN(checkIn)) return false;

  const at = params.cancelledAt ? Date.parse(params.cancelledAt) : NaN;
  const cancelledOn = Date.parse(`${Number.isNaN(at) ? hotelToday() : hotelDate(at)}T00:00:00Z`);
  return Math.round((checkIn - cancelledOn) / 86_400_000) >= REFUND_NOTICE_DAYS[platform];
}

/** Las reservas con "prueba" en el nombre no cuentan en Analytics, Finanzas ni informes */
export const isTestGuest = (guestName: unknown) => /prueba/i.test(String(guestName || ''));
