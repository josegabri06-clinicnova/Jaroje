import { describe, expect, it } from 'vitest';
import { arrivalLabel, daysUntilArrival, isUpcomingArrival } from '@/lib/reservas-proximas';

const TODAY = '2026-12-22';
const res = (extra = {}) => ({ status: 'confirmed', check_in: '2026-12-25', is_checked_in: false, is_checked_out: false, ...extra });

describe('pestaña Próximas', () => {
  it('entran las confirmadas que llegan hoy, mañana o dentro de meses', () => {
    for (const check_in of ['2026-12-22', '2026-12-23', '2026-12-24', '2027-01-30', '2027-05-21']) expect(isUpcomingArrival(res({ check_in }), TODAY)).toBe(true);
  });

  it('no entran las que ya están en casa, ni las que ya salieron', () => {
    expect(isUpcomingArrival(res({ is_checked_in: true }), TODAY)).toBe(false);
    expect(isUpcomingArrival(res({ checked_in: true }), TODAY)).toBe(false);
    expect(isUpcomingArrival(res({ is_checked_out: true }), TODAY)).toBe(false);
  });

  it('no entran las pendientes, canceladas ni bloqueos', () => {
    for (const status of ['pending', 'cancelled', 'black', 'request', undefined]) expect(isUpcomingArrival(res({ status }), TODAY)).toBe(false);
  });

  it('no entran las que debían llegar antes de hoy, ni las que no tienen fecha', () => {
    expect(isUpcomingArrival(res({ check_in: '2026-12-21' }), TODAY)).toBe(false);
    expect(isUpcomingArrival(res({ check_in: null }), TODAY)).toBe(false);
    expect(isUpcomingArrival(res({ check_in: '' }), TODAY)).toBe(false);
  });

  it('cuenta los días que faltan, también al cruzar mes y año', () => {
    expect(daysUntilArrival('2026-12-22', TODAY)).toBe(0);
    expect(daysUntilArrival('2026-12-23', TODAY)).toBe(1);
    expect(daysUntilArrival('2027-01-02', TODAY)).toBe(11);
    expect(daysUntilArrival('2027-03-01', '2027-02-27')).toBe(2);
  });

  it('el texto dice hoy, mañana o los días que faltan', () => {
    expect(arrivalLabel(0)).toBe('Entra hoy');
    expect(arrivalLabel(1)).toBe('Entra mañana');
    expect(arrivalLabel(9)).toBe('Entra en 9 días');
  });

  it('ordenadas por entrada quedan de la más cercana a la más lejana', () => {
    const list = [res({ check_in: '2027-01-10' }), res({ check_in: '2026-12-23' }), res({ check_in: '2026-12-22' }), res({ is_checked_in: true, check_in: '2026-12-22' })]
      .filter(r => isUpcomingArrival(r, TODAY))
      .sort((a, b) => a.check_in.localeCompare(b.check_in));
    expect(list.map(r => r.check_in)).toEqual(['2026-12-22', '2026-12-23', '2027-01-10']);
  });
});
