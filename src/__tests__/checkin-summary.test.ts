import { describe, it, expect } from 'vitest';
import { buildCheckInSummaryMessage, type CheckInSummaryParams } from '../lib/checkin-summary';

const base: CheckInSummaryParams = {
  guestName: 'Huésped (US DOLLARS)',
  rooms: '402',
  phone: '+5215500000000',
  adults: 2,
  children: 0,
  checkIn: '2026-12-12',
  checkOut: '2026-12-14',
  nights: 2,
  operatorName: 'PRUEBA',
  totalStay: 3900,
  paymentDetails: { method: 'efectivo', amountPaid: 0, accountOrEnvelope: 'S01' },
};

describe('Sobre en el mensaje de check-in', () => {
  it('no aparece si no se cobró nada, aunque quede un sobre elegido antes', () => {
    const msg = buildCheckInSummaryMessage(base);
    expect(msg).toContain('Sin cobro adicional / Prepagado');
    expect(msg).not.toContain('Sobre');
  });

  it('aparece cuando hay cobro en efectivo', () => {
    const msg = buildCheckInSummaryMessage({ ...base, paymentDetails: { ...base.paymentDetails, amountPaid: 100 } });
    expect(msg).toContain('Sobre: S01');
  });
});

describe('Moneda en el mensaje de check-in', () => {
  const cobro = { ...base, dailyRate: 130, paymentDetails: { ...base.paymentDetails, amountPaid: 100 } };

  it('usa USD en las reservas en dólares', () => {
    const msg = buildCheckInSummaryMessage(cobro);
    expect(msg).toContain('$130 USD / noche');
    expect(msg).toContain('$3,900 USD');
    expect(msg).toContain('$100 USD vía EFECTIVO');
    expect(msg).not.toContain('MXN');
  });

  it('sigue usando MXN en las demás', () => {
    const msg = buildCheckInSummaryMessage({ ...cobro, guestName: 'Huésped' });
    expect(msg).toContain('$130 MXN / noche');
    expect(msg).toContain('$3,900 MXN');
    expect(msg).toContain('$100 MXN vía EFECTIVO');
    expect(msg).not.toContain('USD');
  });
});
