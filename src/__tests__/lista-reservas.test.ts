import { describe, it, expect } from 'vitest';
import { buildGroupCard, countTabs, filterReservas, groupReservations, reservasOfTab, splitReservas } from '@/lib/reservas-lista';

const today = '2026-12-24';
const now = Date.parse('2026-12-24T18:00:00Z');
const booking = (id: string, extra = {}) => ({
  id, status: 'confirmed', room: 'Habitación 301', guest_name: `Huésped ${id}`, channel: 'Directo', check_in: '2026-12-25', check_out: '2026-12-27',
  price: 3000, deposit: 0, num_adult: 2, num_child: 0, ...extra,
});
const ids = (list: { id: string }[]) => list.map(r => r.id);

describe('apartados de Reservas', () => {
  const split = splitReservas([
    booking('1'), booking('2', { check_in: '2026-12-20', check_out: today }), booking('3', { check_in: '2026-12-20', check_out: '2026-12-22' }),
    booking('4', { status: 'cancelled', cancelled_at: '2026-12-20' }), booking('5', { status: 'cancelled', cancelled_at: '2026-10-01' }),
    booking('6', { status: 'black' }), booking('7', { is_checked_out: true }),
  ], today, now);
  it('reparte activas, completadas, canceladas del último mes y bloqueos', () => {
    expect(ids(split.active)).toEqual(['2', '1']); // por fecha de llegada
    expect(ids(split.completed)).toEqual(['7', '3']);
    expect(ids(split.cancelled)).toEqual(['4']);
    expect(ids(split.blocked)).toEqual(['6']);
  });
  it('«Próximas» deja fuera a quien ya está en el hotel', () => {
    expect(ids(reservasOfTab(split, 'Próximas', today))).toEqual(['1']);
    expect(ids(reservasOfTab(split, 'Todas', today))).toEqual(['2', '1']);
  });
});

describe('grupos', () => {
  const group = [
    booking('90000001', { guest_name: 'Ana López', group_id: 'g1', deposit: 1000 }),
    booking('90000002', { guest_name: 'Ana López', group_id: 'g1', room: 'Habitación 302' }),
  ];
  it('la tarjeta suma precio, anticipo y saldo sin tocar las reservas', () => {
    const copy = structuredClone(group);
    const card = buildGroupCard(group);
    expect(card).toMatchObject({ price: 6000, deposit: 1000, balance: 5000, is_group_card: true });
    expect(card.group_members).toHaveLength(2);
    expect(group).toEqual(copy);
  });
  it('en Airbnb, Booking y Expedia el saldo del grupo es cero', () => {
    expect(buildGroupCard(group.map(r => ({ ...r, channel: 'Booking.com' }))).balance).toBe(0);
  });
  it('una reserva suelta no cambia', () => {
    expect(ids(groupReservations([booking('90000005'), booking('90000009', { guest_name: 'Pedro', check_in: '2026-12-26' })], []))).toEqual(['90000005', '90000009']);
  });
});

describe('búsqueda y filtros', () => {
  const list = [booking('90000001', { guest_name: 'José Pérez' }), booking('90000002', { guest_name: 'John', channel: 'Airbnb', deposit: 500 })];
  const filter = (extra: object) => ids(filterReservas(list, { search: '', tab: 'Todas', startDate: '', endDate: '', ...extra }));
  it('sin acentos ni mayúsculas, y por número de reserva', () => {
    expect(filter({ search: 'jose' })).toEqual(['90000001']);
    expect(filter({ search: '0002' })).toEqual(['90000002']);
  });
  it('por canal, directas y sin anticipo', () => {
    expect(filter({ tab: 'Airbnb' })).toEqual(['90000002']);
    expect(filter({ tab: 'Directas' })).toEqual(['90000001']);
    expect(filter({ tab: 'Sin Anticipo' })).toEqual(['90000001']);
  });
  it('el rango de fechas incluye las estancias que lo tocan', () => {
    expect(filter({ startDate: '2026-12-27' })).toHaveLength(2);
    expect(filter({ startDate: '2026-12-28' })).toHaveLength(0);
    expect(filter({ endDate: today })).toHaveLength(0);
  });
  it('cifras de las pestañas', () => {
    expect(countTabs(list)).toEqual({ nuevas: 2, sinAnticipo: 1, porAprobar: 0 });
    expect(countTabs([{ ...list[0], is_acknowledged: true, transfer_receipts: [{ status: 'pending' }] }])).toEqual({ nuevas: 0, sinAnticipo: 1, porAprobar: 1 });
  });
});
