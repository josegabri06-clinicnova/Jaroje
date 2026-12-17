import { extractBookingIdsFromDescription } from './finance-ids';

/**
 * Depósitos por confirmar.
 *
 * El dinero de las plataformas (Airbnb, Booking y Expedia) y de la tarjeta de Mercado Pago llega al banco unos 2 días después y con
 * comisiones, así que el importe que anota la app al cobrar es una estimación. Estos cobros se muestran en Finanzas como
 * «pendientes de depósito», sin importe y sin contar en el saldo, hasta que el administrador confirma lo que de verdad llegó.
 *
 * Los cobros se anotan igual que siempre (con su importe estimado y sumados al saldo de la cuenta): lo único que cambia es
 * cómo los enseña Finanzas, y así los saldos, las cancelaciones y los reembolsos siguen funcionando sin tocarlos.
 * Al confirmar, el movimiento pasa a valer lo recibido y el saldo se corrige por la diferencia.
 */

/** Los cobros anotados antes de este día se quedan como estaban: la regla vale solo para los nuevos */
export const DEPOSIT_START = '2026-12-18';

/** Se añade a la descripción al confirmar y guarda lo que se había estimado: es lo que el huésped pagó */
const CONFIRMED_TAG = /\[Depósito confirmado:\s*(-?\d+(?:\.\d+)?)\]/i;

/** Ingreso neto que se anota solo en un check-in de Airbnb o Booking: «… | Ingreso Neto (sin comisión Airbnb)» */
const OTA_NET = /Ingreso Neto \(sin comisión (?:Airbnb|Booking\.com)\)/i;

const CARD_ACCOUNT = 'MERCADO PAGO';
/** Cobros de una estancia (no ajustes, traspasos ni cargos de procesamiento) */
const STAY_CATEGORIES = new Set(['CHECK IN', 'ALOJAMIENTO', 'WALK IN']);

const norm = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export interface DepositRecord {
  type?: string | null;
  amount?: number | string | null;
  category?: string | null;
  description?: string | null;
  payment_method?: string | null;
  date?: string | null;
}

/** Lo que se estimó al cobrar, si el movimiento ya está confirmado */
export function confirmedEstimate(description?: string | null): number | null {
  const m = CONFIRMED_TAG.exec(description || '');
  return m ? Number(m[1]) : null;
}

export const isConfirmedDeposit = (description?: string | null) => confirmedEstimate(description) !== null;

/**
 * ¿Es un cobro de una reserva cuyo depósito está por confirmar?
 *  - el ingreso neto de un check-in de Airbnb o Booking, o
 *  - un pago con tarjeta de una reserva de Expedia, en la cuenta que sea, o
 *  - un pago con tarjeta de una reserva en la cuenta MERCADO PAGO (check-in, abono o walk-in).
 * Los movimientos anotados a mano en Finanzas (sin «(ID: …)» de una reserva) nunca quedan pendientes.
 *
 * Los pagos en efectivo o por transferencia del huésped no aplican. El ingreso neto de Airbnb y Booking sí: es el depósito de
 * la plataforma, aunque la app lo anote como transferencia.
 *
 * Un movimiento de Expedia no dice «Expedia»: solo lleva el número de la reserva, así que hay que pasar cuáles lo son.
 */
export function isHeldDeposit(
  record: DepositRecord,
  accountName?: string | null,
  expediaIds?: ReadonlySet<string>,
): boolean {
  if (record.type !== 'ingreso') return false;
  if (String(record.date || '').slice(0, 10) < DEPOSIT_START) return false;
  const description = record.description || '';
  if (!description.includes('(ID:') || isConfirmedDeposit(description)) return false;
  if (OTA_NET.test(description)) return true;
  const isStayCharge = STAY_CATEGORIES.has(norm(record.category));
  if (expediaIds?.size && isStayCharge && record.payment_method === 'tarjeta'
    && extractBookingIdsFromDescription(description).some(id => expediaIds.has(id))) {
    return true;
  }
  return record.payment_method === 'tarjeta' && norm(accountName) === CARD_ACCOUNT && isStayCharge;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Lo que hay que guardar al confirmar: el movimiento pasa a valer lo recibido, con la fecha de hoy */
export function depositConfirmation(
  record: DepositRecord & { description: string },
  received: number,
  today: string,
): { amount: number; date: string; description: string; balanceChange: number } {
  const estimate = Number(record.amount) || 0;
  const amount = cents(received);
  return {
    amount,
    date: today,
    description: `${record.description.trim()} [Depósito confirmado: ${estimate.toFixed(2)}]`,
    // El saldo ya sumó la estimación al cobrar: solo falta la diferencia
    balanceChange: cents(amount - estimate),
  };
}

/** Importes que no encajan con lo estimado (un cero de más o de menos): se pide confirmar antes de guardar */
export function looksLikeTypo(received: number, estimate: number): boolean {
  return estimate > 0 && (received < estimate * 0.5 || received > estimate * 1.2);
}

/** Lo estimado de los depósitos por confirmar, por cuenta: es lo que el saldo ya suma y todavía no ha llegado */
export function heldByAccount(
  records: Array<DepositRecord & { account_id?: string | null; accounts?: { name?: string } | null }>,
  expediaIds?: ReadonlySet<string>,
): Map<string, number> {
  const held = new Map<string, number>();
  for (const r of records) {
    if (!r.account_id || !isHeldDeposit(r, r.accounts?.name, expediaIds)) continue;
    held.set(r.account_id, cents((held.get(r.account_id) || 0) + (Number(r.amount) || 0)));
  }
  return held;
}
