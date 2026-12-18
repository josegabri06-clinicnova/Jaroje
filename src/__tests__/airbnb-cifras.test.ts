import { describe, it, expect } from 'vitest';
import { airbnbFigures, airbnbRetainedTaxes } from '@/lib/analytics-metrics';

// Detalle de tarifa tal como llega de Beds24
const detail = (base: number, vat: number, ish: number, fee: number, payout: number) =>
  `Cancel policy moderate\nBase Price ${base} MXN\nVAT on Accommodation (Mexico) ${vat} MXN\nAIRBNB ISH (Mx - Santa María Huatulco (20413)) ${ish} MXN\nHost Fee -${fee} MXN\nExpected Payout Amount ${payout} MXN\n`;

/** Lo que anota el check-in: depósito, comisión e impuesto (el resto hasta el total) */
function checkIn(price: number, commission: number, rate: string) {
  const f = airbnbFigures('Airbnb', price, commission, rate)!;
  return [f.expected_payout, f.host_fee, Math.round((price - f.expected_payout - f.host_fee) * 100) / 100];
}

describe('cifras de Airbnb', () => {
  it('solo ISH retenido', () => {
    expect(checkIn(54768.23, 8400.81, detail(45263, 7242.08, 2263.15, 8400.81, 44104.27))).toEqual([38672.71, 8400.81, 7694.71]); // Beds24 lo manda sin la retención: Airbnb deposita 38,672.71
  });
  it('ISH y además el 12% de la tarifa retenido', () => {
    expect(checkIn(3907.09, 599.3, detail(3229, 516.64, 161.45, 599.3, 2758.86))).toEqual([2758.86, 599.3, 548.93]);
  });
  it('coincide con los impuestos que ya usa Analytics', () => {
    expect(airbnbRetainedTaxes('Airbnb', 3907.09, 599.3, detail(3229, 516.64, 161.45, 599.3, 2758.86))).toBe(548.93);
  });
  it('no inventa: sin detalle, sin comisión, en otra moneda u otro canal', () => {
    const rate = detail(3229, 516.64, 161.45, 599.3, 2758.86);
    expect(airbnbFigures('Airbnb', 3907.09, 599.3, '')).toBeNull();
    expect(airbnbFigures('Airbnb', 3907.09, 0, rate)).toBeNull();
    expect(airbnbFigures('Airbnb', 3907.09, 599.3, rate.replace(/MXN/g, 'USD'))).toBeNull();
    expect(airbnbFigures('Booking.com', 3907.09, 599.3, rate)).toBeNull();
  });
  it('no usa un detalle que ya no cuadra con el total (reserva modificada)', () => {
    expect(airbnbFigures('Airbnb', 15029.7, 21.37, detail(530, 84.8, 26.5, 21.37, 617.19))).toBeNull();
    expect(airbnbFigures('Airbnb', 3000, 599.3, detail(3229, 516.64, 161.45, 599.3, 2758.86))).toBeNull();
  });
});
