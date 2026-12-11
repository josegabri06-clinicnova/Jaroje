import { describe, expect, it } from 'vitest';
import {
  isSafeReservationId,
  isSafeBeds24Id,
  isNoticeActiveForAutoCancel,
  findReactivationRoomConflicts,
  isPlatformBooking,
  reactivationBlockedMessage,
} from '@/lib/reactivation-guard';

describe('seguridad de identificadores en reactivación (anti-inyección PostgREST)', () => {
  it('acepta IDs numéricos de Beds24, locales y UUIDs legítimos', () => {
    expect(isSafeReservationId('97380198')).toBe(true);
    expect(isSafeReservationId(97380198)).toBe(true);
    expect(isSafeReservationId('loc_42')).toBe(true);
    expect(isSafeReservationId('walkin_15')).toBe(true);
    expect(isSafeReservationId('9a6b6539-8138-44f8-9280-d0e7455ef84d')).toBe(true);
    expect(isSafeBeds24Id('97380197')).toBe(true);
  });

  it('rechaza payloads de inyección PostgREST (.or), vacíos o excesivamente largos', () => {
    for (const bad of [
      '',
      null,
      undefined,
      '97380197,id.neq.0',
      '97380197) or (1=1',
      '../admin',
      '97380197;DROP TABLE',
      'a'.repeat(50),
    ]) {
      expect(isSafeReservationId(bad)).toBe(false);
      expect(isSafeBeds24Id(bad)).toBe(false);
    }
    expect(isSafeBeds24Id('loc_12')).toBe(false);
    expect(isSafeBeds24Id('0')).toBe(false);
  });
});

describe('vigencia de Último Aviso tras reactivación (isNoticeActiveForAutoCancel)', () => {
  it('mantiene vigente un Último Aviso normal no reactivado (last_notice_sent: true)', () => {
    expect(
      isNoticeActiveForAutoCancel({
        sentAt: '2026-12-10T13:36:10.428Z',
        reactivatedAt: null,
        lastNoticeSentFlag: true,
      })
    ).toBe(true);
  });

  it('invalida un Último Aviso si la reserva fue reactivada después (caso Gloria 97380198)', () => {
    expect(
      isNoticeActiveForAutoCancel({
        sentAt: '2026-12-09T16:07:13.336Z',
        reactivatedAt: '2026-12-09T23:41:44.537Z',
        lastNoticeSentFlag: true,
      })
    ).toBe(false);
  });

  it('invalida un Último Aviso si last_notice_sent fue reseteado a false al reactivar', () => {
    expect(
      isNoticeActiveForAutoCancel({
        sentAt: '2026-12-09T16:07:13.336Z',
        reactivatedAt: null,
        lastNoticeSentFlag: false,
      })
    ).toBe(false);
  });

  it('vuelve a activar el cronómetro de 3h si Recepción envía un NUEVO Último Aviso después de reactivar', () => {
    expect(
      isNoticeActiveForAutoCancel({
        sentAt: '2026-12-10T18:00:00.000Z',
        reactivatedAt: '2026-12-09T23:41:44.537Z',
        lastNoticeSentFlag: true,
      })
    ).toBe(true);
  });
});

describe('detección de conflictos de habitación al reactivar (findReactivationRoomConflicts)', () => {
  const gloriaGroup = [
    { id: '97380198', room: '306', room_name: 'Habitación Doble (306)', check_in: '2026-12-18', check_out: '2026-12-21' },
    { id: '97380199', room: '105', room_name: 'Apartamento de 3 dormitorios (105)', check_in: '2026-12-18', check_out: '2026-12-21' },
    { id: '97380197', room: '305', room_name: 'Habitación Doble (305)', check_in: '2026-12-18', check_out: '2026-12-21' },
  ];

  it('detecta conflicto en habitación 305 ocupada por Miriam (97448216) mientras 306 y 105 están libres', () => {
    const active = [
      { id: '97448216', room: '305', check_in: '2026-12-18', check_out: '2026-12-22', guest_name: 'Miriam Romero Torres', status: 'pending' },
      { id: '97162313', room: '301', check_in: '2026-12-19', check_out: '2026-12-23', guest_name: 'ELIZABETH CRUZ', status: 'confirmed' },
      // Mismo día de check-out === check-in NO es conflicto
      { id: '99999999', room: '306', check_in: '2026-12-15', check_out: '2026-12-18', guest_name: 'Salida Mismo Día', status: 'confirmed' },
    ];
    const conflicts = findReactivationRoomConflicts(gloriaGroup, active);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      targetId: '97380197',
      room: '305',
      conflictingId: '97448216',
      conflictingGuest: 'Miriam Romero Torres',
    });
  });

  it('ignora reservas canceladas y a los propios miembros del grupo', () => {
    const active = [
      { id: '97380197', room: '305', check_in: '2026-12-18', check_out: '2026-12-21', guest_name: 'Gloria', status: 'pending' },
      { id: '88888888', room: '305', check_in: '2026-12-18', check_out: '2026-12-21', guest_name: 'Cancelada', status: 'cancelled' },
    ];
    expect(findReactivationRoomConflicts(gloriaGroup, active)).toHaveLength(0);
  });
});

describe('Reservas de plataforma: no se reactivan', () => {
  it('Airbnb, Booking y Expedia no se pueden reactivar', () => {
    for (const channel of ['Airbnb', 'Booking.com', 'Expedia']) expect(isPlatformBooking(channel, 'Angeles Lizbeth')).toBe(true);
  });

  it('las directas, walk-in y las escritas a mano con PAGADO A/B sí', () => {
    for (const channel of ['Directo', 'Walk-in', 'WhatsApp', 'Google', '']) expect(isPlatformBooking(channel, 'Ana')).toBe(false);
    expect(isPlatformBooking('Booking.com', 'Juan PAGADO B')).toBe(false);
    expect(isPlatformBooking('Airbnb', 'Juan pagado a')).toBe(false);
  });
});

describe('Reactivar una reserva cuya habitación ya está ocupada', () => {
  const conflict = { targetId: '97380198', room: '306', conflictingId: '97448216', conflictingGuest: 'Miriam Romero Torres', conflictingCheckIn: '2026-12-18', conflictingCheckOut: '2026-12-22', conflictingStatus: 'confirmed' };

  it('el mensaje dice qué habitación, quién la ocupa y qué hacer, y no ofrece forzarla', () => {
    const message = reactivationBlockedMessage([conflict]);
    expect(message).toContain('No se puede reactivar');
    expect(message).toContain('Habitación 306');
    expect(message).toContain('Miriam Romero Torres');
    expect(message).toContain('97448216');
    expect(message).toContain('crea una reserva nueva');
    expect(message.toLowerCase()).not.toContain('forzar');
  });

  it('con varias habitaciones ocupadas las lista todas', () => {
    const message = reactivationBlockedMessage([conflict, { ...conflict, room: '105', conflictingGuest: 'Otro Huésped', conflictingId: '90000001' }]);
    expect(message).toContain('varias habitaciones');
    expect(message).toContain('Habitación 105');
  });

  it('el caso del gerente: la 306 de Gloria ocupada por Miriam se detecta como choque', () => {
    const gloria = [{ id: '97380198', room: '306', check_in: '2026-12-18', check_out: '2026-12-21', guest_name: 'Gloria', status: 'cancelled' }];
    const miriam = [{ id: '97448216', room: '306', check_in: '2026-12-18', check_out: '2026-12-22', guest_name: 'Miriam Romero Torres', status: 'confirmed' }];
    expect(findReactivationRoomConflicts(gloria, miriam).map(c => c.conflictingId)).toEqual(['97448216']);
  });
});
