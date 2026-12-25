import { describe, it, expect } from 'vitest';
import { getRoomsToday, getRoomOperationalStatus, isRoomStayoverServiceScheduled, matchesRoomNumber, ROOM_KPIS } from '@/lib/rooms-today';
import { getRoomOccupancy } from '@/lib/room-occupancy';
import { ROOMS } from '@/lib/rooms';

const today = '2026-12-24';
const stay = (extra = {}) => ({ id: '1', status: 'confirmed', room: 'Habitación 301', check_in: '2026-12-23', check_out: '2026-12-26', guest_name: 'Ana', channel: 'Directo', ...extra });

describe('a qué habitación corresponde una reserva', () => {
  it('por el id propio, por categoría y unidad, y por el nombre', () => {
    expect(matchesRoomNumber({ roomId: '685321' }, '101')).toBe(true);
    expect(matchesRoomNumber({ roomId: '679077', unitId: '2' }, '302')).toBe(true);
    expect(matchesRoomNumber({ roomId: '685542', unitId: '1' }, '500')).toBe(true);
    expect(matchesRoomNumber({ room: 'Habitación Doble (304)' }, '304')).toBe(true);
    expect(matchesRoomNumber({ room: 'Casa Vacacional' }, '401')).toBe(true);
  });
  it('el rango de una categoría no es una habitación', () => {
    expect(matchesRoomNumber({ room: 'Apartamentos (101-107)' }, '101')).toBe(false);
  });
  it('las habitaciones de un grupo', () => {
    expect(matchesRoomNumber({ groupRooms: [{ name: 'Hab 205' }] }, '205')).toBe(true);
  });
});

describe('estado de la habitación', () => {
  const statusOf = (db: string, r: object[], updated?: string) => getRoomOperationalStatus('301', db, r, today, updated);
  it('salida de hoy, sucia después del check-out y limpia', () => {
    const leaving = stay({ check_out: today, checked_in: true });
    expect(statusOf('disponible', [leaving])).toBe('salida_hoy');
    expect(statusOf('disponible', [{ ...leaving, checked_out: true }])).toBe('sucio_checkout');
  });
  it('con huésped alojado y servicio pendiente hoy', () => {
    expect(statusOf('disponible', [stay({ checked_in: true })])).toBe('limpieza_programada');
  });
  it('libre sin reservas, y las canceladas no cuentan', () => {
    expect(statusOf('disponible', [])).toBe('disponible');
    expect(statusOf('disponible', [stay({ status: 'cancelled', checked_in: true })])).toBe('disponible');
  });
});

describe('limpieza de estancia', () => {
  const service = (room: string, checkIn: string) => isRoomStayoverServiceScheduled(room, [stay({ room, check_in: checkIn, checked_in: true })], today);
  it('dobles y 500: todos los días desde el segundo', () => {
    expect(service('301', '2026-12-23')).toBe(true);
    expect(service('501', '2026-12-22')).toBe(true);
    expect(service('301', today)).toBe(false);
  });
  it('las demás: cada dos días', () => {
    expect(service('201', '2026-12-23')).toBe(false);
    expect(service('201', '2026-12-22')).toBe(true);
    expect(service('201', '2026-12-21')).toBe(false);
  });
});

describe('tablero de hoy', () => {
  it('las locales no cuentan como disponibles y una ocupada tampoco', () => {
    const rooms = getRoomsToday([stay()], [], today);
    expect(rooms.map(r => r.room)).toEqual(ROOMS);
    const free = rooms.filter(ROOM_KPIS.disponibles).map(r => r.room);
    expect(free).not.toContain('301');
    expect(free).not.toContain('501');
    expect(free).toHaveLength(20);
  });
});

describe('cuadrícula del Calendario', () => {
  const days = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];
  const idsOf = (reservas: object[], room: string) => getRoomOccupancy(reservas, ROOMS, days).get(room)!.map(r => r?.id ?? null);
  it('ocupa desde la noche de llegada hasta la víspera de la salida', () => {
    expect(idsOf([stay()], '301')).toEqual(['1', '1', '1', null]);
  });
  it('por la unidad de Beds24 aunque el nombre no lleve número', () => {
    expect(idsOf([stay({ room: 'Doble', roomId: 679077, unitId: 3 })], '303')).toEqual(['1', '1', '1', null]);
  });
  it('las canceladas no ocupan y, si dos coinciden, gana la primera', () => {
    expect(idsOf([stay({ status: 'cancelled' }), stay({ id: '2', check_in: '2026-12-25' }), stay({ id: '3' })], '301')).toEqual(['3', '3', '2', null]);
  });
});
