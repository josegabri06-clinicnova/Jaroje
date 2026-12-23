import { describe, it, expect } from 'vitest';
import { isPendingArrival, isBlockStay, pendingArrivalsLabel } from '@/lib/llegadas-pendientes';

const today = '2026-12-23';
const stay = (extra = {}) => ({ check_in: today, check_out: '2026-12-26', status: 'confirmed', guest_name: 'Ana', channel: 'Directo', ...extra });

describe('llegadas pendientes', () => {
  it('entra hoy y no ha hecho el check-in: pendiente', () => {
    expect(isPendingArrival(stay(), today)).toBe(true);
  });
  it('ya hizo el check-in o ya salió: no', () => {
    expect(isPendingArrival(stay({ checked_in: true }), today)).toBe(false);
    expect(isPendingArrival(stay({ checked_out: true }), today)).toBe(false);
  });
  it('cancelada o bloqueo: no', () => {
    expect(isPendingArrival(stay({ status: 'cancelled' }), today)).toBe(false);
    expect(isPendingArrival(stay({ status: 'black' }), today)).toBe(false);
    expect(isPendingArrival(stay({ channel: 'Bloqueo' }), today)).toBe(false);
    expect(isPendingArrival(stay({ guest_name: 'Bloqueo limpieza' }), today)).toBe(false);
    expect(isBlockStay(null)).toBe(false);
  });
  it('de otro día: no; una llegada de días anteriores aún sin check-in y sin salir sigue pendiente', () => {
    expect(isPendingArrival(stay({ check_in: '2026-12-24', check_out: '2026-12-27' }), today)).toBe(false);
    expect(isPendingArrival(stay({ check_in: '2026-12-20', check_out: '2026-12-22' }), today)).toBe(false);
    expect(isPendingArrival(stay({ check_in: '2026-12-21', check_out: '2026-12-25' }), today)).toBe(true);
  });
  it('el texto', () => {
    expect(pendingArrivalsLabel(5)).toBe('5 pendientes');
    expect(pendingArrivalsLabel(1)).toBe('1 pendiente');
    expect(pendingArrivalsLabel(0)).toBe('Sin pendientes');
  });
});
