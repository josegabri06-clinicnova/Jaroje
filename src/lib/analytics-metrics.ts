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
/** Reserva que todavía no está confirmada (pendiente de Beds24 o solicitud de recepción) */
export const isUnconfirmed = (r: AnalyticsStay) => ['pending', 'request'].includes(String(r.status || ''));
/** Lo que cuenta en Analytics como ocupación e ingreso: vendida Y confirmada. `isSoldStay` no cambia porque Finanzas la usa para otras cosas */
export const isCountedStay = (r: AnalyticsStay) => isSoldStay(r) && !isUnconfirmed(r);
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

/** Huéspedes de una reserva: adultos y niños juntos (una reserva siempre lleva al menos un adulto) */
export function guestsOfStay(r: { num_adult?: unknown; num_child?: unknown }): number {
  const adults = Math.max(1, Math.floor(Number(r.num_adult) || 0));
  const children = Math.max(0, Math.floor(Number(r.num_child) || 0));
  return adults + children;
}

/**
 * ¿Esta estancia es un check-in del periodo? Solo cuenta la que LLEGA dentro del periodo (y tiene noches en él). Una estancia que llegó
 * antes y sigue en el periodo suma sus noches, pero no un check-in ni sus huéspedes: así no se cuentan dos veces al sumar periodos.
 */
export function isCheckinInPeriod(r: AnalyticsStay, start: string, end: string): boolean {
  if (!r.check_in || !start || !end) return false;
  const arrival = r.check_in.slice(0, 10);
  return arrival >= start.slice(0, 10) && arrival <= end.slice(0, 10) && nightsInPeriod(r, start, end) > 0;
}

export const daysInPeriod = (start: string, end: string) =>
  start && end ? Math.max(1, dayNumber(end) - dayNumber(start) + 1) : 0;

/**
 * Noches disponibles de las habitaciones de Beds24 en un periodo (habitaciones × días). Antes del primer día con datos no hay reservas
 * guardadas, así que esos días no cuentan: sin esto, un periodo que empieza antes (p. ej. "Este año") reparte las ventas entre días
 * que nunca pudieron tener datos y la ocupación y el RevPAR salen más bajos que en la gráfica mensual.
 */
export function availableNights(start: string, end: string, firstDataDay: string): number {
  if (!start || !end) return 0;
  const from = firstDataDay && firstDataDay > start ? firstDataDay : start;
  return from > end ? 0 : BEDS24_ROOMS * daysInPeriod(from, end);
}

/** Estancia media: noches COMPLETAS de las estancias dadas ÷ cuántas son. Pasar solo las que llegan en el periodo */
export function averageStayNights(stays: AnalyticsStay[]): number {
  return stays.length > 0 ? stays.reduce((sum, r) => sum + stayNights(r), 0) / stays.length : 0;
}

/** Periodo elegido; sin fechas ("Todo"), desde la primera hasta la última noche vendida */
export function periodBounds(stays: AnalyticsStay[], start: string, end: string): { start: string; end: string } {
  if (start && end) return { start, end };
  const sold = stays.filter(r => isCountedStay(r) && stayNights(r) > 0);
  if (sold.length === 0) return { start: '', end: '' };
  const first = Math.min(...sold.map(r => dayNumber(r.check_in as string)));
  const last = Math.max(...sold.map(r => dayNumber(r.check_out as string) - 1));
  return { start: start || dateOfDay(first), end: end || dateOfDay(last) };
}

/** Aviso del check-in cuando una reserva de Airbnb no trae sus cifras y hay que estimarlas */
export const AIRBNB_SIN_CIFRAS = '⚠️ Esta reserva de Airbnb no trae las cifras de Beds24. La comisión y los impuestos se han estimado: revísalos en Finanzas.';

/** IVA que Airbnb entrega al hotel con la tarifa y lo que le retiene de IVA (8%) e ISR (4%) */
const AIRBNB_VAT_RATE = 0.16;
const AIRBNB_RETENTION_RATE = 0.12;

/**
 * Lo que Airbnb depositará ("Expected Payout Amount"), solo si viene en pesos; 0 si no está. En algunas reservas Beds24
 * manda esa cifra sin descontar la retención (tarifa + IVA - comisión, exacto): entonces se descuenta aquí.
 */
function airbnbPayout(rateDescription: unknown): number {
  const desc = String(rateDescription || '');
  const amount = (label: string) => {
    const match = new RegExp(`${label}\\s+-?([\\d,]+(?:\\.\\d+)?)\\s*MXN`, 'i').exec(desc);
    return match ? Number(match[1].replace(/,/g, '')) : 0;
  };
  const payout = amount('Expected Payout Amount');
  const base = amount('Base Price');
  const fee = amount('Host Fee');
  const withoutRetention = base > 0 && fee > 0 && Math.abs(payout - (base * (1 + AIRBNB_VAT_RATE) - fee)) < 2;
  return withoutRetention ? Math.round((payout - base * AIRBNB_RETENTION_RATE) * 100) / 100 : payout;
}

/**
 * Con qué cifras paga Airbnb una reserva: lo que deposita ("Expected Payout Amount") y su comisión ("Host Fee").
 * El resto hasta el total son los impuestos que retiene. null si faltan o no cuadran con el total (por ejemplo, porque
 * la reserva se modificó y el detalle quedó antiguo): impuestos negativos o de más de la cuarta parte.
 */
export function airbnbFigures(channel: unknown, price: number, commission: number, rateDescription: unknown):
  { expected_payout: number; host_fee: number } | null {
  if (!/airbnb/i.test(String(channel || ''))) return null;
  const payout = airbnbPayout(rateDescription);
  const taxes = price - commission - payout;
  if (!(payout > 0 && commission > 0 && taxes > -0.01 && taxes <= price * 0.25)) return null;
  return { expected_payout: payout, host_fee: commission };
}

/**
 * Impuestos que Airbnb retiene antes de pagar: lo que pagó el huésped, menos la comisión, menos lo que Airbnb dice que
 * entregará ("Expected Payout Amount", ya con la retención descontada, ver airbnbPayout). Sin ese dato, o si viene en otra moneda (los precios de
 * la app están en pesos), no se inventa nada: 0.
 */
export function airbnbRetainedTaxes(channel: unknown, price: number, commission: number, rateDescription: unknown): number {
  if (!/airbnb/i.test(String(channel || ''))) return 0;
  const payout = airbnbPayout(rateDescription);
  return payout > 0 ? Math.max(0, Math.round((price - commission - payout) * 100) / 100) : 0;
}

/**
 * Reserva de Booking.com cuyo precio no lleva impuestos: es la suma de las tarifas por noche y no trae las líneas de
 * comisión de Booking (con ellas, el precio es la tarifa más el 19%). La factura mensual las cobra sobre ese precio.
 */
export function bookingPriceExcludesTax(channel: unknown, price: number, rateDescription: unknown): boolean {
  if (!/booking/i.test(String(channel || '')) || !(price > 0) || bookingCommissionLines(rateDescription)) return false;
  const rateSum = sumDailyRatesMxn(rateDescription);
  return rateSum > 0 && Math.abs(price / rateSum - 1) < 0.03;
}

/** Lo que Booking.com retiene antes de depositar, sobre la tarifa sin impuestos: IVA e ISR */
export const BOOKING_RETENTION_RATE = 0.12;

/** Retención de Booking.com sobre un precio con el 19% incluido (16% IVA + 3% ISH); 0 si el precio no los lleva */
export function bookingRetainedTaxes(channel: unknown, price: number, rateDescription: unknown): number {
  if (!/booking/i.test(String(channel || '')) || !(price > 0) || bookingPriceExcludesTax(channel, price, rateDescription)) return 0;
  return Math.round((price / 1.19) * BOOKING_RETENTION_RATE * 100) / 100;
}

/**
 * Extrae la suma de las tarifas diarias ("YYYY-MM-DD ... MXN 1234.56") del detalle de tarifa de Beds24
 * para detectar si el `price` almacenado ya incluye impuestos (16% IVA + 3% ISH = 19%).
 */
export function sumDailyRatesMxn(rateDescription: unknown): number {
  const desc = String(rateDescription || '');
  if (!desc) return 0;
  let sum = 0;
  for (const match of desc.matchAll(/^\d{4}-\d{2}-\d{2}\b[^\n]*?\bMXN\s+([\d,]+(?:\.\d+)?)/gim)) {
    const val = Number(match[1].replace(/,/g, ''));
    if (Number.isFinite(val)) sum += val;
  }
  return sum;
}

const OTA_COMMISSION_IVA = 1.16;

/**
 * Comisión real facturada o deducida por la OTA en MXN:
 * - Booking.com y Expedia en México cobran 16% de IVA sobre su comisión y cargo por servicio de pagos,
 *   mientras que Beds24 entrega la cifra antes de IVA.
 * - Si una reserva histórica de Booking.com llegó de Beds24 sin comisión (0), la reconstruye según su
 *   tarifa base (18% comisión + 3.1% servicio de pagos sobre el total con 19% impuestos) y añade el 16% de IVA.
 */
/**
 * Comisión de Booking.com desglosada tal como la propia Booking la anota en la reserva (antes de IVA):
 * "Total Commission: 588.1" (18% de la tarifa) y "Payment Charge: 120.53" (servicio de pagos, puede faltar).
 * En un grupo, Booking puede cargar el servicio de pagos de todas las habitaciones en una sola.
 * null si la reserva no trae esas líneas.
 */
export function bookingCommissionLines(rateDescription: unknown): { room: number; payment: number } | null {
  const desc = String(rateDescription || '');
  const room = desc.match(/Total Commission:\s*([\d,]+(?:\.\d+)?)/i);
  if (!room) return null;
  const payment = desc.match(/Payment Charge:\s*([\d,]+(?:\.\d+)?)/i);
  const num = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(/,/g, '')) || 0 : 0);
  return { room: num(room), payment: num(payment) };
}

export function effectiveOtaCommission(
  channel: unknown,
  price: number,
  rawCommission: number,
  rateDescription: unknown
): number {
  const ch = String(channel || '').toLowerCase();
  const comm = Number(rawCommission || 0);

  if (ch.includes('booking')) {
    let baseComm = comm;
    if (baseComm <= 0 && price > 0) {
      const rateSum = sumDailyRatesMxn(rateDescription);
      const priceIncludesTax = rateSum > 0 && Math.abs(price / rateSum - 1.19) < 0.03;
      const baseRate = priceIncludesTax ? price / 1.19 : price;
      const guestTotal = priceIncludesTax ? price : price * 1.19;
      baseComm = Math.round((baseRate * 0.18 + guestTotal * 0.031) * 100) / 100;
    }
    return baseComm > 0 ? Math.round(baseComm * OTA_COMMISSION_IVA * 100) / 100 : 0;
  }

  if (ch.includes('expedia')) {
    return comm > 0 ? Math.round(comm * OTA_COMMISSION_IVA * 100) / 100 : 0;
  }

  return Math.max(0, Math.round(comm * 100) / 100);
}

type FinanceRow = { type?: string | null; category?: string | null; commission_record?: boolean };
const categoryOf = (f: FinanceRow) => (f.category || '').trim().toLowerCase();
/** Pagos de la tarjeta de crédito: van aparte, como gasto financiero. "Préstamos" NO entra: son anticipos al personal, gasto operativo como la nómina */
const FINANCIAL_CATEGORIES = ['tarjeta de crédito', 'tarjeta de credito'];
/** Obra e inversiones: no son gasto del mes (el dinero sale ahora, pero el beneficio dura años) */
const INVESTMENT_CATEGORIES = ['obra', 'obra / inversión'];

/** Gasto financiero: pago de la tarjeta de crédito */
export const isFinancialExpense = (f: FinanceRow) =>
  f.type === 'gasto' && !f.commission_record && FINANCIAL_CATEGORIES.includes(categoryOf(f));

/** Obra o inversión: queda fuera de la utilidad del periodo */
export const isInvestmentExpense = (f: FinanceRow) =>
  f.type === 'gasto' && !f.commission_record && INVESTMENT_CATEGORIES.includes(categoryOf(f));

/** Corrección del saldo de una cuenta: cuadra la caja, no es una compra ni un pago. Los ajustes a favor tampoco cuentan como ingreso */
export const isBalanceAdjustment = (f: FinanceRow) =>
  f.type === 'gasto' && !f.commission_record && categoryOf(f) === 'ajuste';

/**
 * Gasto operativo del hotel: ni retiros personales, traspasos, ajustes de saldo, gastos financieros ni obra. Un traspaso mueve dinero entre cuentas
 * propias (Finanzas lo apunta como "gasto" en la cuenta de origen e "ingreso" en la de destino), así que no se ha gastado nada.
 * Tampoco los apuntes de comisiones (`commission_record`, ver isCommissionRecord en ota-accounts).
 */
export const isOperatingExpense = (f: FinanceRow) =>
  f.type === 'gasto' && !f.commission_record && !['personal', 'traspaso'].includes(categoryOf(f))
  && !isBalanceAdjustment(f) && !isFinancialExpense(f) && !isInvestmentExpense(f);
