/**
 * Cálculos de Analytics & Reportes. Sin dependencias: los usan la pantalla y su ruta de datos.
 */

/** Habitaciones físicas que hay en Beds24: base de la ocupación y del RevPAR */
export const BEDS24_ROOMS = 21;

export type AnalyticsStay = {
  check_in?: string | null;
  check_out?: string | null;
  status?: string | null;
  source?: string | null;
  channel?: string | null;
};

const DAY = 86_400_000;
/** Número de día (sin horas ni zonas horarias) de una fecha "aaaa-mm-dd" */
const dayNumber = (date: string) => {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
};
const dateOfDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** Estancia vendida: ni cancelada ni bloqueo de habitación */
export const isSoldStay = (r: AnalyticsStay) => !['cancelled', '0', 'black'].includes(String(r.status || ''));
/** Bloqueo de habitación, también el que ya se quitó (queda cancelado con el canal "Bloqueo") */
export const isBlock = (r: AnalyticsStay) => r.status === 'black' || r.channel === 'Bloqueo';
/** Las habitaciones 500 y 600 se crean en la app: suman ingresos, pero no entran en las 21 de Beds24 */
export const isBeds24Room = (r: AnalyticsStay) => r.source !== 'local';

/** Noches de una reserva (por la fecha en que se duerme) */
export function stayNights(r: AnalyticsStay): number {
  if (!r.check_in || !r.check_out) return 0;
  return Math.max(0, dayNumber(r.check_out) - dayNumber(r.check_in));
}

/** Noches de la reserva dentro del periodo, con los dos días incluidos (la noche del último día cuenta) */
export function nightsInPeriod(r: AnalyticsStay, start: string, end: string): number {
  if (!r.check_in || !r.check_out || !start || !end) return 0;
  const from = Math.max(dayNumber(r.check_in), dayNumber(start));
  const to = Math.min(dayNumber(r.check_out), dayNumber(end) + 1);
  return Math.max(0, to - from);
}

/** Parte de un importe de la reserva (precio, comisión…) que corresponde a sus noches dentro del periodo */
export function amountInPeriod(r: AnalyticsStay, amount: unknown, start: string, end: string): number {
  const nights = nightsInPeriod(r, start, end);
  return nights > 0 ? (Number(amount || 0) / stayNights(r)) * nights : 0;
}

export const daysInPeriod = (start: string, end: string) =>
  start && end ? Math.max(1, dayNumber(end) - dayNumber(start) + 1) : 0;

/** Periodo elegido; sin fechas ("Todo"), desde la primera hasta la última noche vendida */
export function periodBounds(stays: AnalyticsStay[], start: string, end: string): { start: string; end: string } {
  if (start && end) return { start, end };
  const sold = stays.filter(r => isSoldStay(r) && stayNights(r) > 0);
  if (sold.length === 0) return { start: '', end: '' };
  const first = Math.min(...sold.map(r => dayNumber(r.check_in as string)));
  const last = Math.max(...sold.map(r => dayNumber(r.check_out as string) - 1));
  return { start: start || dateOfDay(first), end: end || dateOfDay(last) };
}

/**
 * Impuestos que Airbnb retiene antes de pagar: lo que pagó el huésped, menos la comisión, menos lo que Airbnb dice que
 * entregará ("Expected Payout Amount", tal como llega de Beds24). Sin ese dato, o si viene en otra moneda (los precios de
 * la app están en pesos), no se inventa nada: 0.
 */
export function airbnbRetainedTaxes(channel: unknown, price: number, commission: number, rateDescription: unknown): number {
  if (!/airbnb/i.test(String(channel || ''))) return 0;
  const match = /Expected Payout Amount\s+([\d,]+(?:\.\d+)?)\s*MXN/i.exec(String(rateDescription || ''));
  const payout = match ? Number(match[1].replace(/,/g, '')) : 0;
  return payout > 0 ? Math.max(0, Math.round((price - commission - payout) * 100) / 100) : 0;
}

/**
 * Gasto operativo del hotel: ni retiros personales ni traspasos. Un traspaso mueve dinero entre cuentas propias
 * (Finanzas lo apunta como "gasto" en la cuenta de origen e "ingreso" en la de destino), así que no se ha gastado nada.
 */
export const isOperatingExpense = (f: { type?: string | null; category?: string | null }) =>
  f.type === 'gasto' && !['personal', 'traspaso'].includes((f.category || '').trim().toLowerCase());
