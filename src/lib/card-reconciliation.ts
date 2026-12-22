import { extractBookingIdsFromDescription } from './finance-ids';

/**
 * Conciliación de cobros con tarjeta.
 *
 * El dinero cobrado con tarjeta de crédito entra al banco unos días después y con comisiones, así que el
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
const STAY_CATEGORIES = new Set(['CHECK IN', 'ALOJAMIENTO', 'WALK IN', 'RESERVA DIRECTA']);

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
 * ¿Este cobro está por conciliar? Cualquier cobro de una reserva pagado con tarjeta (directa, Expedia, Google…), en la cuenta
 * que sea. El depósito de un check-in de Airbnb o Booking no. Transferencia y efectivo nunca. Los movimientos anotados a mano en Finanzas (sin «(ID: …)» de una reserva) tampoco.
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

  // El depósito de Airbnb y Booking se anota ya neto: no se concilia
  if (norm(record.payment_method) !== 'TARJETA') return false;
  return !(OTA_PAYOUT.test(description) && ids.some(id => isAirbnbOrBooking(channelOf(String(id)))));
}

/**
 * Lo que cada cuenta tiene sumado por cobros todavía sin conciliar (id de cuenta → importe). El saldo guardado de la cuenta sí los
 * incluye; Finanzas los resta al mostrarlo para enseñar el saldo real, y al conciliar pasan a contar con lo que de verdad llegó.
 */
export function heldByAccount(
  records: Array<ReconcileRecord & { account_id?: string | null }>,
  channelOf: (reservationId: string) => string | undefined,
): Map<string, number> {
  const held = new Map<string, number>();
  for (const r of records) {
    if (!r.account_id || !needsReconciliation(r, channelOf)) continue;
    held.set(r.account_id, Math.round(((held.get(r.account_id) || 0) + (Number(r.amount) || 0)) * 100) / 100);
  }
  return held;
}

/** Saldo que se enseña de una cuenta: el guardado menos lo que está por conciliar, al centavo */
export const shownBalance = (stored: unknown, held: number) => Math.round(((Number(stored) || 0) - held) * 100) / 100;

/** Lee lo que se teclea: "1960,40" (coma decimal) y "1,960.40" (coma de miles) son 1960.40; NaN si no es un número */
export function parseAmount(text: string): number {
  const typed = text.replace(/[\s$%]/g, '');
  if (!typed) return NaN;
  return Number(/^\d+,\d{1,2}$/.test(typed) ? typed.replace(',', '.') : typed.replace(/,/g, ''));
}

/** ¿Lo tecleado es una cuenta (`6000 - 250 - 17`) y no un importe suelto? Un signo al inicio ("-5") no cuenta */
export const isExpression = (text: string) => /%/.test(text) || /[\d)\s][+\-*/×÷x][\s\d(.,$-]/i.test(text.replace(/^[\s=]+/, '').trim());

/**
 * Importe que escribe el gerente, con cuentas: `6000 - 250 - 17` → 5733. Admite + − × ÷ (también * / x), paréntesis y decimales.
 * El % es sobre el número anterior: `6000 - 350 - 17%` = 6000 − 350 − 59.50. Un importe suelto se lee igual que parseAmount ("1,960.40", "1960,40"). NaN si no se entiende o sale infinito.
 * Es un analizador propio: no usa eval ni Function con lo que escribe la persona.
 */
export function evaluateAmount(text: string): number {
  // Sin la x: Number() entiende "0x10" como 16 y aquí la x es un por
  // Con % es siempre una cuenta (parseAmount se come el signo)
  const plain = /[x%]/i.test(text) ? NaN : parseAmount(text);
  if (Number.isFinite(plain)) return plain;

  const src = text
    .replace(/^[\s=]+/, '')
    .replace(/[$\s]/g, '')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1') // coma de miles
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2') // coma decimal
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-');
  if (!src || !/^[\d+\-*/().%]+$/.test(src) || src.length > 80) return NaN;

  let pos = 0;
  const peek = () => src[pos];
  // expresión := término (('+'|'-') término)*   término := factor ['%'] (('*'|'/') factor ['%'])*   factor := '-' factor | número | '(' expresión ')'
  // Un término que es solo "N%" (sin * ni /) es el N% del término anterior: 6000 - 350 - 17% → 17% de 350
  type Term = { value: number; percent: boolean };
  const expression = (): number => {
    const first = term();
    if (first.percent) return NaN; // un % sin número antes
    let value = first.value;
    let previous = first.value;
    while (peek() === '+' || peek() === '-') {
      const sign = src[pos++] === '+' ? 1 : -1;
      const next = term();
      const amount = next.percent ? (previous * next.value) / 100 : next.value;
      value += sign * amount;
      previous = amount;
    }
    return value;
  };
  const term = (): Term => {
    let value = factor();
    let percent = false;
    if (peek() === '%') { pos++; percent = true; }
    while (peek() === '*' || peek() === '/') {
      if (percent) { value /= 100; percent = false; } // 17% * 2: aquí el % es 0.17
      const times = src[pos++] === '*';
      let operand = factor();
      if (peek() === '%') { pos++; operand /= 100; }
      value = times ? value * operand : value / operand;
    }
    return { value, percent };
  };
  const factor = (): number => {
    if (peek() === '-') { pos++; return -factor(); }
    if (peek() === '(') {
      pos++;
      const value = expression();
      if (peek() !== ')') return NaN;
      pos++;
      return value;
    }
    const match = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(pos));
    if (!match) return NaN;
    pos += match[0].length;
    return Number(match[0]);
  };

  const result = expression();
  if (pos !== src.length || !Number.isFinite(result)) return NaN;
  return Math.round(result * 100) / 100;
}

/** Neto de un cobro con tarjeta: el bruto menos el % de comisión, al centavo. null si falta un dato o no tiene sentido */
export function netAfterCardFee(gross: number, percent: number): number | null {
  if (!(gross > 0) || !(percent >= 0 && percent < 100)) return null;
  return Math.round(gross * (100 - percent)) / 100;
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
