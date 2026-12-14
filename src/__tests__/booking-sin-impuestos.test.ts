import { describe, it, expect } from 'vitest';
import { bookingPriceExcludesTax, bookingRetainedTaxes } from '@/lib/analytics-metrics';
import { computeOtaSplit } from '@/lib/beds24-pure';

// Las dos formas en que llega el detalle de Booking desde Beds24
const sinImpuestos = '2026-11-28 Rate (11890659) MXN 2880\n';
const conLineas = '2026-12-23 (11890659 Standard Rate) MXN 2880 genius\nTotal Commission: 518.4\nPayment Charge: 106.24\n';

const split = (amount: number, noTax: boolean) =>
  computeOtaSplit(amount, 'Booking.com', '203', '2026-11-28', '2026-11-29', undefined, 2, 0, 0, noTax);

describe('Booking.com sin impuestos en el precio', () => {
  it('la reconoce por el precio igual a la suma de las noches y sin líneas de comisión', () => {
    expect(bookingPriceExcludesTax('Booking.com', 2880, sinImpuestos)).toBe(true);
    expect(bookingRetainedTaxes('Booking.com', 2880, sinImpuestos)).toBe(0);
  });
  it('deposita el precio menos la comisión de la factura, sin retención', () => {
    expect(split(2880, true)).toMatchObject({ netRevenue: 2155.42, commission: 724.58, taxesRetained: 0 });
  });
  it('las reservas con impuestos no cambian', () => {
    expect(bookingPriceExcludesTax('Booking.com', 3427.2, conLineas)).toBe(false);
    expect(bookingPriceExcludesTax('Booking.com', 2880, '')).toBe(false);
    expect(bookingPriceExcludesTax('Airbnb', 2880, sinImpuestos)).toBe(false);
    expect(bookingRetainedTaxes('Booking.com', 3427.2, conLineas)).toBe(547.2);
    expect(split(3427.2, false).taxesRetained).toBe(547.2);
  });
});
