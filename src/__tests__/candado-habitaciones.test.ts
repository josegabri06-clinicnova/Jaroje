import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  beds24: [] as Record<string, unknown>[],
  local: [] as Record<string, unknown>[],
  fail: false,
}));

vi.mock('server-only', () => ({}));

/** Simulador mínimo del cliente de Supabase: filtros neq / lt / gt / eq y maybeSingle */
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let single = false;
  const resolve = () => {
    if (db.fail) return { data: null, error: new Error('sin conexión') };
    const rows = (table === 'beds24_reservations' ? db.beds24 : db.local).filter(r => filters.every(f => f(r)));
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    neq: (col: string, v: unknown) => { filters.push(r => r[col] !== v); return chain; },
    lt: (col: string, v: string) => { filters.push(r => String(r[col]) < v); return chain; },
    gt: (col: string, v: string) => { filters.push(r => String(r[col]) > v); return chain; },
    eq: (col: string, v: unknown) => { filters.push(r => String(r[col]) === String(v)); return chain; },
    in: (col: string, values: unknown[]) => { filters.push(r => values.map(String).includes(String(r[col]))); return chain; },
    maybeSingle: async () => { single = true; return resolve(); },
    then: (done: (v: unknown) => unknown) => done(resolve()),
  };
  return chain;
}
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: (table: string) => query(table) } }));

import { createRoomConflicts, reviewEdit, roomConflicts } from '@/lib/room-availability-server';
import { isBeforeHotelToday, isPastPick } from '@/lib/hotel-date';

const editRoomConflicts = async (args: Parameters<typeof reviewEdit>[0]) => (await reviewEdit(args)).conflicts;
const changesCheckIn = async (ids: string[], checkIn: string) => (await reviewEdit({ ids, checkIn })).movesCheckIn;
import { roomOccupiedMessage } from '@/lib/reactivation-guard';

// Habitación Doble 306 = roomId 685536 en Beds24; la 301 = 685531
const miriam = { id: '97448216', room: '306', unit_id: '306', room_name: 'Habitación Doble (306)', guest_name: 'Miriam Romero Torres', status: 'confirmed', check_in: '2026-12-18', check_out: '2026-12-22' };
const free301 = { id: '90000001', room: '301', unit_id: '301', room_name: 'Habitación Doble (301)', guest_name: 'Otro', status: 'confirmed', check_in: '2026-12-01', check_out: '2026-12-05' };

beforeEach(() => {
  db.beds24 = [{ ...miriam }, { ...free301 }];
  db.local = [];
  db.fail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Crear una reserva', () => {
  it('en una habitación ocupada esas noches: choque con quién la ocupa', async () => {
    const conflicts = await createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-20', checkOut: '2026-12-23', guestName: 'Gloria' });
    expect(conflicts.map(c => c.conflictingId)).toEqual(['97448216']);
  });

  it('el mismo día de la salida de otro huésped no es choque (cambio de huésped)', async () => {
    expect(await createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-22', checkOut: '2026-12-24' })).toEqual([]);
    expect(await createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-15', checkOut: '2026-12-18' })).toEqual([]);
  });

  it('una habitación libre esas noches no choca', async () => {
    expect(await createRoomConflicts({ roomId: '685531', unitId: '1', checkIn: '2026-12-18', checkOut: '2026-12-22' })).toEqual([]);
  });

  it('un bloqueo de habitación también la ocupa', async () => {
    db.beds24 = [{ ...miriam, id: '1', guest_name: 'BLOQUEO: Mantenimiento', status: 'black' }];
    expect((await createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-19', checkOut: '2026-12-20' })).length).toBe(1);
  });

  it('las reservas canceladas no ocupan la habitación', async () => {
    db.beds24 = [{ ...miriam, status: 'cancelled' }];
    expect(await createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-19', checkOut: '2026-12-20' })).toEqual([]);
  });

  it('también detecta choques con las habitaciones locales (500-507)', async () => {
    db.local = [{ id: 120, room_id: '685542', unit_id: '2', guest_name: 'Teresa', status: 'confirmed', check_in: '2026-12-18', check_out: '2026-12-22' }];
    const conflicts = await createRoomConflicts({ roomId: '685542', unitId: '2', checkIn: '2026-12-20', checkOut: '2026-12-21' });
    expect(conflicts.map(c => c.room)).toEqual(['501']);
  });

  it('si no se puede consultar la base, lanza error (la ruta no crea nada)', async () => {
    db.fail = true;
    await expect(createRoomConflicts({ roomId: '685536', unitId: '1', checkIn: '2026-12-20', checkOut: '2026-12-23' })).rejects.toThrow();
  });
});

describe('Reasignar habitación o cambiar fechas', () => {
  const gloria = { id: '97380198', room: '301', unit_id: '301', room_name: 'Habitación Doble (301)', guest_name: 'Gloria', status: 'pending', check_in: '2026-12-18', check_out: '2026-12-21' };

  beforeEach(() => { db.beds24 = [{ ...miriam }, { ...gloria }]; });

  it('mover a una habitación ocupada: choque (el caso que el gerente quería evitar)', async () => {
    const conflicts = await editRoomConflicts({ ids: ['97380198'], roomName: '306' });
    expect(conflicts.map(c => c.conflictingId)).toEqual(['97448216']);
  });

  it('mover a una habitación libre se permite', async () => {
    expect(await editRoomConflicts({ ids: ['97380198'], roomName: '302' })).toEqual([]);
  });

  it('el nombre completo de la habitación también sirve', async () => {
    expect((await editRoomConflicts({ ids: ['97380198'], roomName: 'Habitación Doble (306)' })).length).toBe(1);
  });

  it('alargar la estancia sobre otra reserva: choque; sobre noches libres: no', async () => {
    db.beds24 = [{ ...gloria, room: '306', unit_id: '306', room_name: 'Habitación Doble (306)', check_in: '2026-12-10', check_out: '2026-12-14' },
      { ...miriam }];
    expect((await editRoomConflicts({ ids: ['97380198'], checkOut: '2026-12-19' })).length).toBe(1);
    expect(await editRoomConflicts({ ids: ['97380198'], checkOut: '2026-12-17' })).toEqual([]);
  });

  it('editar sin cambiar habitación ni fechas nunca se bloquea (notas, teléfono, huéspedes)', async () => {
    expect(await editRoomConflicts({ ids: ['97380198'], roomName: '301', checkIn: '2026-12-18', checkOut: '2026-12-21' })).toEqual([]);
  });

  it('la reserva no choca consigo misma', async () => {
    expect(await editRoomConflicts({ ids: ['97448216'], checkOut: '2026-12-23' })).toEqual([]);
  });

  it('una reserva cancelada no se comprueba al moverla (no ocupa nada hasta reactivarla)', async () => {
    db.beds24 = [{ ...miriam }, { ...gloria, status: 'cancelled' }];
    expect(await editRoomConflicts({ ids: ['97380198'], roomName: '306' })).toEqual([]);
  });

  it('un grupo que cambia de fechas se comprueba habitación por habitación', async () => {
    db.beds24 = [
      { ...gloria, id: 'A', room: '301', unit_id: '301' },
      { ...gloria, id: 'B', room: '306', unit_id: '306', room_name: 'Habitación Doble (306)', check_in: '2026-12-10', check_out: '2026-12-14' },
      { ...miriam },
    ];
    const conflicts = await editRoomConflicts({ ids: ['A', 'B'], checkIn: '2026-12-10', checkOut: '2026-12-19' });
    expect(conflicts.map(c => c.room)).toEqual(['306']);
  });

  it('si no se puede consultar la base, lanza error (la ruta no guarda nada)', async () => {
    db.fail = true;
    await expect(editRoomConflicts({ ids: ['97380198'], roomName: '306' })).rejects.toThrow();
  });
});

describe('Mensaje de habitación ocupada', () => {
  it('dice qué habitación, quién la ocupa y qué hacer', async () => {
    const conflicts = await roomConflicts([{ id: 'nueva', room: '306', check_in: '2026-12-20', check_out: '2026-12-23', guest_name: 'Gloria' }]);
    const message = roomOccupiedMessage(conflicts, 'reasignar a esa habitación', 'Elige otra habitación disponible.');
    expect(message).toContain('No se puede reasignar a esa habitación');
    expect(message).toContain('Habitación 306');
    expect(message).toContain('Miriam Romero Torres');
    expect(message).toContain('Elige otra habitación disponible.');
  });
});

describe('No se reserva en días que ya pasaron', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T05:30:00Z')); // 11 de diciembre a las 23:30 en el hotel
  });
  afterEach(() => vi.useRealTimers());

  it('cuenta el día del hotel (México), no el de UTC', () => {
    expect(isBeforeHotelToday('2026-12-10')).toBe(true);
    expect(isBeforeHotelToday('2026-12-11')).toBe(false); // en UTC ya es día 12, en el hotel todavía 11
    expect(isBeforeHotelToday('2026-12-12')).toBe(false);
  });

  it('una fecha vacía o que no es fecha no cuenta como pasada', () => {
    expect(isBeforeHotelToday('')).toBe(false);
    expect(isBeforeHotelToday(undefined)).toBe(false);
    expect(isBeforeHotelToday('mañana')).toBe(false);
  });

  it('en los campos de fecha no avisa mientras se escribe el año con el teclado', () => {
    expect(isPastPick('0002-12-20')).toBe(false);
    expect(isPastPick('0202-12-20')).toBe(false);
    expect(isPastPick('2026-12-01')).toBe(true);
    expect(isPastPick('2026-12-20')).toBe(false);
  });

  it('en una edición solo importa si la llegada cambia', async () => {
    db.beds24 = [{ ...miriam, check_in: '2026-12-09', check_out: '2026-12-14' }]; // estancia ya empezada
    expect(await changesCheckIn(['97448216'], '2026-12-09')).toBe(false); // se puede seguir editando y alargando
    expect(await changesCheckIn(['97448216'], '2026-12-08')).toBe(true);
  });
});
