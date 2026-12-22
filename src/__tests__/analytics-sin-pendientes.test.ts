import { describe, expect, it } from 'vitest';
import { isCountedStay, isSoldStay, isUnconfirmed, periodBounds } from '@/lib/analytics-metrics';

const stay = (status: string, extra = {}) => ({ status, check_in: '2026-12-10', check_out: '2026-12-12', ...extra });

describe('Analytics: las reservas pendientes no cuentan', () => {
  it('solo cuentan las vendidas y confirmadas', () => {
    expect(isCountedStay(stay('confirmed'))).toBe(true);
    for (const status of ['pending', 'request', 'cancelled', '0', 'black']) expect(isCountedStay(stay(status))).toBe(false);
  });

  it('pendiente y solicitud son "sin confirmar"; confirmada, cancelada y bloqueo no', () => {
    expect(isUnconfirmed(stay('pending'))).toBe(true);
    expect(isUnconfirmed(stay('request'))).toBe(true);
    for (const status of ['confirmed', 'cancelled', 'black', '0']) expect(isUnconfirmed(stay(status))).toBe(false);
    expect(isUnconfirmed({ check_in: '2026-12-10' })).toBe(false);
  });

  it('isSoldStay no cambia (Finanzas y los impuestos siguen contando las pendientes como antes)', () => {
    expect(isSoldStay(stay('pending'))).toBe(true);
    expect(isSoldStay(stay('request'))).toBe(true);
    expect(isSoldStay(stay('cancelled'))).toBe(false);
    expect(isSoldStay(stay('black'))).toBe(false);
  });

  it('en "Todo" el periodo no se alarga por una reserva pendiente lejana', () => {
    const stays = [stay('confirmed', { check_in: '2026-05-01', check_out: '2026-05-03' }), stay('confirmed', { check_in: '2026-12-10', check_out: '2026-12-12' }), stay('pending', { check_in: '2028-01-10', check_out: '2028-01-15' })];
    expect(periodBounds(stays, '', '')).toEqual({ start: '2026-05-01', end: '2026-12-11' });
  });
});
