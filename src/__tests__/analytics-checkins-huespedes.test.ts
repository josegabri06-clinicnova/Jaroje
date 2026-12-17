import { describe, it, expect } from 'vitest';
import { guestsOfStay, isCheckinInPeriod, nightsInPeriod, isSoldStay } from '@/lib/analytics-metrics';

const stay = (check_in: string, check_out: string, extra: Record<string, unknown> = {}) => ({ check_in, check_out, status: 'confirmed', ...extra });

describe('huéspedes de una reserva', () => {
  it('adultos y niños juntos', () => {
    expect(guestsOfStay({ num_adult: 2, num_child: 1 })).toBe(3);
    expect(guestsOfStay({ num_adult: 1, num_child: 0 })).toBe(1);
  });
  it('siempre hay al menos un huésped, aunque falten los datos', () => {
    expect(guestsOfStay({})).toBe(1);
    expect(guestsOfStay({ num_adult: 0, num_child: 0 })).toBe(1);
    expect(guestsOfStay({ num_adult: null, num_child: undefined })).toBe(1);
    expect(guestsOfStay({ num_adult: '2', num_child: '1' })).toBe(3);
  });
  it('ignora valores raros (negativos, texto)', () => {
    expect(guestsOfStay({ num_adult: 2, num_child: -3 })).toBe(2);
    expect(guestsOfStay({ num_adult: 'x', num_child: 'y' })).toBe(1);
  });
});

describe('check-ins de un periodo', () => {
  const start = '2026-12-01', end = '2026-12-31';

  it('cuenta la estancia que llega dentro del periodo', () => {
    expect(isCheckinInPeriod(stay('2026-12-10', '2026-12-13'), start, end)).toBe(true);
  });
  it('cuenta el primer y el último día del periodo', () => {
    expect(isCheckinInPeriod(stay('2026-12-01', '2026-12-03'), start, end)).toBe(true);
    expect(isCheckinInPeriod(stay('2026-12-31', '2027-01-02'), start, end)).toBe(true);
  });
  it('la estancia que llegó antes suma noches, pero no un check-in (como se pidió)', () => {
    const r = stay('2026-11-28', '2026-12-03');
    expect(nightsInPeriod(r, start, end)).toBe(2);
    expect(isCheckinInPeriod(r, start, end)).toBe(false);
  });
  it('la que llega después del periodo no cuenta', () => {
    expect(isCheckinInPeriod(stay('2027-01-02', '2027-01-04'), start, end)).toBe(false);
  });
  it('sin fechas no cuenta ni falla', () => {
    expect(isCheckinInPeriod({ status: 'confirmed' }, start, end)).toBe(false);
    expect(isCheckinInPeriod(stay('2026-12-10', '2026-12-12'), '', '')).toBe(false);
  });
  it('acepta fechas con hora', () => {
    expect(isCheckinInPeriod(stay('2026-12-10T15:00:00', '2026-12-12'), start, end)).toBe(true);
  });

  it('al sumar dos periodos seguidos, cada estancia se cuenta una sola vez', () => {
    const stays = [stay('2026-11-28', '2026-12-03'), stay('2026-12-30', '2027-01-02'), stay('2026-12-10', '2026-12-12')];
    const count = (s: string, e: string) => stays.filter(r => isSoldStay(r) && isCheckinInPeriod(r, s, e)).length;
    expect(count('2026-11-01', '2026-11-30') + count('2026-12-01', '2026-12-31') + count('2027-01-01', '2027-01-31')).toBe(3);
  });
});
