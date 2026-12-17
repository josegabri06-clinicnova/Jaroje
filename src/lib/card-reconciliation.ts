import { extractBookingIdsFromDescription } from './finance-ids';

/**
 * Conciliación de cobros con tarjeta y de plataformas.
 *
 * El dinero que llega por tarjeta de crédito, o por Airbnb y Booking, entra al banco unos días después y con comisiones, así que el
 * importe que anota la app al cobrar es una estimación. Estos cobros se anotan como siempre (con su importe y sumados al saldo de la
 * cuenta) y Finanzas los enseña en gris con el botón «Conciliar», hasta que el gerente escribe lo que de verdad llegó al banco.
 *
 * Nada se oculta ni se resta: al conciliar, el movimiento pasa a valer lo recibido y el saldo se corrige por la diferencia.
 * Por eso las cancelaciones, los reembolsos y los saldos siguen funcionando sin tocarlos.
 */

/** Los cobros anotados antes de este día se quedan como estaban: la regla vale solo para los nuevos */
export const RECONCILE_START = '2026-12-18';

/** Se añade a la descripción al conciliar y guarda lo que se había estimado */
const RECONCILED_TAG = /\[Conciliado:\s*(-?\d+(?:\.\d+)?)\]/i;

/** Cobros de una estancia (no ajustes, traspasos ni cargos de procesamiento) */
const STAY_CATEGORIES = new Set(['CHECK IN', 'ALOJAMIENTO', 'WALK IN']);

/** El ingreso que la app anota solo en un check-in de Airbnb o Booking: «Cobro Check-in Automático (Airbnb) … | Ingreso Neto» */
const OTA_PAYOUT = /Cobro Check-in Autom[aá]tico|Ingreso Neto/i;

const norm = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export interface ReconcileRecord {
  type?: string | null;
  amount?: number | string | null;
  category?: string | null;
  description?: string | null;
  payment_method?: string | null;
  date?: string | null;
}

/** Lo que se estimó al cobrar, si el movimiento ya está conciliado */
export function reconciledEstimate(description?: string | null): number | null {
  const m = RECONCILED_TAG.exec(description || '');
  return m ? Number(m[1]) : null;
}

export const isReconciled = (description?: string | null) => reconciledEstimate(description) !== null;

const isAirbnbOrBooking = (channel?: string | null) => /airbnb|booking/i.test(channel || '');

/**
 * ¿Este cobro está por conciliar?
 *  - el ingreso de un check-in de una reserva de Airbnb o Booking (es el depósito de la plataforma, aunque la app lo anote como
 *    transferencia), o
 *  - cualquier cobro de una reserva pagado con tarjeta (directa, Expedia, Google…), en la cuenta que sea.
 * Transferencia y efectivo nunca. Los movimientos anotados a mano en Finanzas (sin «(ID: …)» de una reserva) tampoco.
 *
 * Un movimiento no dice de qué canal es: hay que pasar el canal de su reserva (`channelOf`).
 */
export function needsReconciliation(
  record: ReconcileRecord,
  channelOf: (reservationId: string) => string | undefined,
): boolean {
  if (record.type !== 'ingreso') return false;
  if (!record.date || record.date.substring(0, 10) < RECONCILE_START) return false;
  if (!STAY_CATEGORIES.has(norm(record.category))) return false;
  const description = record.description || '';
  if (isReconciled(description)) return false;
  const ids = extractBookingIdsFromDescription(description);
  if (ids.length === 0) return false;

  if (norm(record.payment_method) === 'TARJETA') return true;
  return OTA_PAYOUT.test(description) && ids.some(id => isAirbnbOrBooking(channelOf(String(id))));
}

/** Lo que cambia al conciliar: el importe recibido y la diferencia que hay que aplicar al saldo de la cuenta */
export function reconciliation(record: ReconcileRecord, received: number) {
  const estimate = Number(record.amount) || 0;
  const description = `${(record.description || '').trim()} [Conciliado: ${estimate.toFixed(2)}]`;
  return {
    amount: received,
    description,
    balanceChange: Math.round((received - estimate) * 100) / 100,
  };
}

/** Un importe que se aleja mucho de lo estimado casi siempre es un error al teclear */
export function looksLikeTypo(received: number, estimate: number): boolean {
  if (!(estimate > 0)) return false;
  return received < estimate * 0.5 || received > estimate * 1.2;
}
