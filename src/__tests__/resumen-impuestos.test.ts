import { describe, expect, it } from 'vitest';
import { monthlyTaxSummary, type TaxRow } from '@/lib/tax-summary';

const airbnbRate = 'Base Price 2422 MXN\nHost Fee -449.58 MXN\nExpected Payout Amount 2069.24 MXN\n';
const meta = (rateDescription: string, commission = 0) => [{ metaType: 'beds24_commission_info', rateDescription, commission }];
const row = (over: Partial<TaxRow>): TaxRow => ({ check_in: '2026-11-10', check_out: '2026-11-12', status: 'confirmed', channel: 'Directo', price: 1190, guest_name: 'Huésped', ...over });
const month = (rows: TaxRow[], m: string) => monthlyTaxSummary(rows, 2026).find((x) => x.month === m)!;

describe('resumen de impuestos por mes', () => {
  it('directas y Expedia: el hotel paga el IVA y el hospedaje incluidos en el precio', () => {
    const r = month([row({}), row({ channel: 'Expedia', price: 2380 })], '2026-11');
    expect(r.due.direct).toEqual({ total: 1190, base: 1000, iva: 160, lodging: 30 });
    expect(r.due.expedia).toEqual({ total: 2380, base: 2000, iva: 320, lodging: 60 });
    expect(r.retained).toEqual({ airbnb: 0, booking: 0 });
  });

  it('Airbnb y Booking: lo retenido va aparte y no se le cobra al hotel', () => {
    const r = month([
      row({ channel: 'Airbnb', price: 2930.58, invoice_items: meta(airbnbRate, 449.58) }),
      row({ channel: 'Booking.com', price: 1190 }),
    ], '2026-11');
    expect(r.retained).toEqual({ airbnb: 411.76, booking: 190 });
    expect(r.due.direct.total + r.due.expedia.total).toBe(0);
  });

  it('una estancia entre dos meses se reparte por noches', () => {
    const rows = [row({ check_in: '2026-10-31', check_out: '2026-11-02', price: 2380 })];
    expect(month(rows, '2026-10').due.direct.total).toBe(1190);
    expect(month(rows, '2026-11').due.direct.total).toBe(1190);
  });

  it('las canceladas y bloqueos no cuentan, y lo que no se sabe se avisa sin sumarlo', () => {
    const rows = [
      row({ status: 'cancelled' }),
      row({ status: 'black' }),
      row({ guest_name: 'ANA (PAGADO A)', channel: 'Airbnb' }),
      row({ channel: 'Airbnb' }),
      row({ channel: 'Booking.com', price: 1440, invoice_items: meta('2026-11-10 Rate (1) MXN 720\n2026-11-11 Rate (1) MXN 720\n') }),
    ];
    const r = month(rows, '2026-11');
    expect(r.unknown).toEqual({ manualOta: 1, airbnbWithoutFigures: 1, bookingWithoutTax: 1 });
    expect(r.due.direct.total).toBe(0);
    expect(r.retained).toEqual({ airbnb: 0, booking: 0 });
  });

  it('un año sin reservas no devuelve meses', () => {
    expect(monthlyTaxSummary([row({})], 2025)).toEqual([]);
  });
});
