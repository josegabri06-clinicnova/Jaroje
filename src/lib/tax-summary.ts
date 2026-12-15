/**
 * Resumen de impuestos por mes, calculado desde las reservas (no desde los apuntes de Finanzas). Dos grupos:
 *  - lo que retienen Airbnb y Booking.com antes de pagar (informativo: ya lo entregan ellas);
 *  - lo que cobra el hotel y le toca pagar: Expedia y reservas directas.
 * Se reparte por noches, con las mismas funciones que Analytics, para que las cifras retenidas coincidan.
 */
import { airbnbRetainedTaxes, amountInPeriod, bookingPriceExcludesTax, bookingRetainedTaxes, effectiveOtaCommission, isSoldStay, nightsInPeriod } from '@/lib/analytics-metrics';
import { isManualOtaEntry, normalizeChannel } from '@/lib/channels';

// Los que usa la app en sus precios: 16 % de IVA y 3 % de impuesto de hospedaje, incluidos en el precio
export const IVA_RATE = 0.16;
export const LODGING_TAX_RATE = 0.03;

export type TaxRow = {
  check_in?: string | null;
  check_out?: string | null;
  status?: string | null;
  channel?: string | null;
  price?: number | string | null;
  guest_name?: string | null;
  invoice_items?: Array<{ metaType?: string; commission?: number | string; rateDescription?: string }> | null;
};

/** Cobrado por el hotel: total con impuestos, su base y cuánto de cada impuesto */
export type TaxDue = { total: number; base: number; iva: number; lodging: number };

export type TaxMonth = {
  month: string; // aaaa-mm
  retained: { airbnb: number; booking: number };
  due: { expedia: TaxDue; direct: TaxDue };
  /** Reservas con noches en el mes que no se pueden sumar */
  unknown: { manualOta: number; airbnbWithoutFigures: number; bookingWithoutTax: number };
};

const round = (n: number) => Math.round(n * 100) / 100;
const due = (total: number): TaxDue => {
  const base = total / (1 + IVA_RATE + LODGING_TAX_RATE);
  return { total: round(total), base: round(base), iva: round(base * IVA_RATE), lodging: round(base * LODGING_TAX_RATE) };
};

/** Los doce meses del año; los que no tienen ni importes ni reservas por revisar no se devuelven */
export function monthlyTaxSummary(rows: TaxRow[], year: number): TaxMonth[] {
  const stays = rows.filter(isSoldStay).map((r) => {
    const meta = r.invoice_items?.find((it) => it.metaType === 'beds24_commission_info');
    const manual = isManualOtaEntry(r.guest_name);
    const channel = manual ? 'Directo' : normalizeChannel(r.channel);
    const price = Number(r.price || 0);
    const rate = meta?.rateDescription || '';
    const key = /airbnb/i.test(channel) ? 'airbnb' : /booking/i.test(channel) ? 'booking' : /expedia/i.test(channel) ? 'expedia' : 'direct';
    const retained = key === 'airbnb'
      ? airbnbRetainedTaxes(channel, price, effectiveOtaCommission(channel, price, Number(meta?.commission || 0), rate), rate)
      : key === 'booking' ? bookingRetainedTaxes(channel, price, rate) : 0;
    const flag: keyof TaxMonth['unknown'] | null = manual ? 'manualOta'
      : price > 0 && key === 'airbnb' && !retained ? 'airbnbWithoutFigures'
      : key === 'booking' && bookingPriceExcludesTax(channel, price, rate) ? 'bookingWithoutTax'
      : null;
    return { stay: r, key, price, retained, flag };
  });

  const months: TaxMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const start = `${month}-01`;
    const end = `${month}-${new Date(Date.UTC(year, m, 0)).getUTCDate()}`;
    const retained = { airbnb: 0, booking: 0 };
    const collected = { expedia: 0, direct: 0 };
    const unknown = { manualOta: 0, airbnbWithoutFigures: 0, bookingWithoutTax: 0 };
    for (const s of stays) {
      if (!nightsInPeriod(s.stay, start, end)) continue;
      if (s.flag) unknown[s.flag] += 1;
      if (s.key === 'airbnb' || s.key === 'booking') retained[s.key] += amountInPeriod(s.stay, s.retained, start, end);
      else if (s.flag !== 'manualOta') collected[s.key as 'expedia' | 'direct'] += amountInPeriod(s.stay, s.price, start, end);
    }
    const amounts = retained.airbnb + retained.booking + collected.expedia + collected.direct;
    if (!amounts && !Object.values(unknown).some(Boolean)) continue;
    months.push({
      month,
      retained: { airbnb: round(retained.airbnb), booking: round(retained.booking) },
      due: { expedia: due(collected.expedia), direct: due(collected.direct) },
      unknown,
    });
  }
  return months;
}
