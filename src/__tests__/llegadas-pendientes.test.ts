import { describe, it, expect } from 'vitest';
import { getDayMovements, isPendingArrival, pendingArrivalsLabel } from '@/lib/llegadas-pendientes';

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
    expect(isPendingArrival(stay({ status: '0' }), today)).toBe(false);
  });
  it('de otro día: no; una llegada de días anteriores aún sin check-in y sin salir sigue pendiente', () => {
    expect(isPendingArrival(stay({ check_in: '2026-12-24', check_out: '2026-12-27' }), today)).toBe(false);
    expect(isPendingArrival(stay({ check_in: '2026-12-20', check_out: '2026-12-22' }), today)).toBe(false);
    expect(isPendingArrival(stay({ check_in: '2026-12-21', check_out: '2026-12-25' }), today)).toBe(true);
  });
  it('movimiento del día: cada lista por habitación, sin canceladas ni bloqueos', () => {
    const rows = [
      stay({ id: 1, room: 'Doble (301)' }), stay({ id: 2, room: 'Apto (102)' }), stay({ id: 3, room: '103', status: 'cancelled' }),
      stay({ id: 4, room: '104', check_in: '2026-12-20', check_out: today, checked_in: true }),
      stay({ id: 5, room: '105', check_in: '2026-12-20', checked_in: true }),
      stay({ id: 6, room: '106', check_out: today, guest_name: 'BLOQUEO' }),
    ];
    const ids = (list: object[]) => list.map(r => (r as { id: number }).id);
    const day = getDayMovements(rows, today);
    expect(ids(day.arrivals)).toEqual([2, 1]);
    expect(ids(day.pendingArrivals)).toEqual([2, 1]);
    expect(ids(day.departures)).toEqual([4]);
    expect(ids(day.inHouse)).toEqual([5]);
    expect(rows[0]).toMatchObject({ id: 1 }); // no reordena la lista original
  });
  it('el texto', () => {
    expect(pendingArrivalsLabel(5)).toBe('5 pendientes');
    expect(pendingArrivalsLabel(1)).toBe('1 pendiente');
    expect(pendingArrivalsLabel(0)).toBe('Sin pendientes');
  });
});
