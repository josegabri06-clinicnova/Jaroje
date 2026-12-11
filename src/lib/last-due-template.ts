/**
 * Cuál es la última plantilla automática de WhatsApp que ya le tocaba recibir a una reserva en este momento.
 * Se usa al cambiar el teléfono de una reserva: se le envía al número nuevo esa plantilla, y solo esa (no las anteriores).
 * Sigue el mismo calendario que el cron de WhatsApp, sin horas de silencio: a quien cambian el número le sirve lo que ya tocaba.
 *
 *   al reservar            → solicitud_recibida (sin confirmar) o reservacion_confirmada
 *   Expedia sin pago, ≤7 d → recordatorio_7_dias (desde las 10:00 del día 7)
 *   día anterior, desde las 18:00 → preparacion_llegada
 *   el mismo día de la llegada → ninguna: el teléfono se pide en el mostrador durante el check-in, que ya envía su propia bienvenida
 *   ya en el hotel         → bienvenida_checkin (solo el día de la llegada o el siguiente)
 *   después de la salida, canceladas o bloqueos → ninguna
 */
import { expediaNeedsArrivalReminder } from '@/lib/expedia-payable';
import { isFreeConfirmedStay } from '@/lib/price-floors';

export type DueTemplate =
  | 'solicitud_recibida'
  | 'reservacion_confirmada'
  | 'recordatorio_7_dias'
  | 'preparacion_llegada'
  | 'bienvenida_checkin';

export type DueInput = {
  status?: string | null;
  channel?: string | null;
  price?: number | string | null;
  deposit?: number | string | null;
  actualPaid?: number | string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  checkedIn?: boolean;
  checkedOut?: boolean;
};

const day = (value?: string | null) => String(value || '').split('T')[0].split(' ')[0];
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** Reservas que ya vienen pagadas por la plataforma o con el 50 % de anticipo: las que se consideran confirmadas */
function isConfirmedStay(b: DueInput): boolean {
  const status = String(b.status || '').toLowerCase();
  if (status === 'request') return false;
  const channel = String(b.channel || '').toLowerCase();
  if (['airbnb', 'booking', 'vrbo', 'expedia'].some(ota => channel.includes(ota))) return true;
  if (isFreeConfirmedStay(b.price, status, channel)) return true;
  const price = Number(b.price || 0);
  const paid = Math.max(Number(b.actualPaid || 0), Number(b.deposit || 0));
  const hasHalf = price > 0 ? paid >= price * 0.5 - 0.01 : paid > 0;
  return hasHalf && status === 'confirmed';
}

/** `today` es el día del hotel (aaaa-mm-dd) y `hour` la hora del hotel (0–23) */
export function lastDueTemplate(b: DueInput, today: string, hour: number): DueTemplate | null {
  const status = String(b.status || '').toLowerCase();
  if (['cancelled', '0', 'black', 'checked_out'].includes(status) || b.checkedOut) return null;

  const checkIn = day(b.checkIn);
  const checkOut = day(b.checkOut);
  if (!checkIn || !checkOut || checkOut < today) return null;

  // Ya está en el hotel: solo la bienvenida, y solo al llegar
  if (b.checkedIn || status === 'checked_in') {
    return dayNumber(today) - dayNumber(checkIn) <= 1 && checkOut > today ? 'bienvenida_checkin' : null;
  }

  const daysUntil = dayNumber(checkIn) - dayNumber(today);
  if (daysUntil < 0) return null; // no llegó: no se le escribe como si estuviera por llegar

  // El día de la llegada el huésped está en el mostrador: el check-in guarda el teléfono y envía su propia bienvenida
  if (daysUntil === 0) return null;
  if (daysUntil === 1 && hour >= 18) return 'preparacion_llegada';

  const channel = String(b.channel || '').toLowerCase();
  if (daysUntil <= 7 && (daysUntil < 7 || hour >= 10)
    && channel.includes('expedia') && expediaNeedsArrivalReminder(channel, b.actualPaid ?? b.deposit)) {
    return 'recordatorio_7_dias';
  }

  return isConfirmedStay(b) ? 'reservacion_confirmada' : 'solicitud_recibida';
}
