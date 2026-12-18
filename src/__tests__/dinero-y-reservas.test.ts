import { describe, expect, it } from 'vitest';
import { areBookingsInSameGroup, computeOtaSplit, extractGroupRoomsFromNotes, isDummyOrInvalidPhone, isDummyOrInvalidEmail, cleanGuestEmail } from '@/lib/beds24-pure';
import { isValidGuestEmail } from '@/lib/guest-email';
import { effectiveOtaCommission } from '@/lib/analytics-metrics';

const split = (total: number, channel: string, deposit = 0) => computeOtaSplit(total, channel, 'Habitación 101', '2026-12-10', '2026-12-12', [], 2, 0, deposit);

describe('reparto de una reserva de plataforma (computeOtaSplit)', () => {
  it('Booking.com: retiene el 12% de la tarifa, comisión 18% + 3,1% tarjeta + 16% IVA sobre comisión', () => {
    const r = split(1190, 'Booking.com');
    expect(r.isOTA).toBe(true);
    expect(r.channelLabel).toBe('Booking.com');
    expect(r.taxesRetained).toBe(120);      // 12% de 1000
    expect(r.commission).toBe(251.59);      // (180 + 36.89) * 1.16 (incluye 16% IVA de factura)
    expect(r.netRevenue).toBe(818.41);      // 1190 - 251.59 - 120
  });

  it('Booking.com: el depósito real del 24-sep-2026 (66.52 → 45.75)', () => {
    const r = split(66.52, 'Booking.com');
    expect([r.commission, r.taxesRetained, r.netRevenue]).toEqual([14.06, 6.71, 45.75]);
  });

  it('Booking.com: lo retenido + la comisión + el neto siempre suman el total (a un centavo)', () => {
    for (const total of [500, 1190, 2380.5, 7777.77, 12345]) {
      const r = split(total, 'Booking.com');
      expect(Math.abs(r.netRevenue + r.commission + r.taxesRetained - total)).toBeLessThanOrEqual(0.02);
    }
  });

  it('Airbnb con depósito de referencia: el neto es el depósito y la diferencia es la comisión', () => {
    const r = split(2000, 'Airbnb', 1400);
    expect(r.netRevenue).toBe(1400);
    expect(r.commission).toBe(600);
    expect(r.taxesRetained).toBe(0);
    expect(r.channelLabel).toBe('Airbnb');
  });

  it('Airbnb sin sus cifras: 70,61 % depositado, 15,34 % de comisión y el resto impuestos, sumando el total', () => {
    const r = split(10000, 'Airbnb');
    expect([r.netRevenue, r.commission, r.taxesRetained]).toEqual([7061, 1534, 1405]);
    for (const total of [747.78, 14400, 28800, 30000.01]) {
      const s = split(total, 'Airbnb');
      expect(s.netRevenue + s.commission + s.taxesRetained).toBeCloseTo(total, 2);
    }
  });

  it('Airbnb sin sus cifras en la Habitación Doble (301 a 306): 71,80 % y 15,59 %', () => {
    for (const room of ['301', '306', 'Habitación Doble (302)']) {
      const r = computeOtaSplit(10000, 'Airbnb', room, '2026-12-10', '2026-12-12');
      expect([r.netRevenue, r.commission, r.taxesRetained]).toEqual([7180, 1559, 1261]);
    }
    for (const room of ['101', '201', '401', '402']) {
      expect(computeOtaSplit(10000, 'Airbnb', room, '2026-12-10', '2026-12-12').netRevenue).toBe(7061);
    }
  });

  it('Airbnb con un depósito igual o mayor que el total NO usa el depósito', () => {
    expect(split(10000, 'Airbnb', 10000).commission).toBe(1534);
    expect(split(10000, 'Airbnb', 50000).commission).toBe(1534);
  });

  it('Expedia se trata como reserva directa: sin reparto ni comisión (la comisión se paga con factura a fin de mes)', () => {
    for (const channel of ['Expedia', 'expedia', 'Expedia Affiliate Network']) {
      const r = split(3000, channel);
      expect(r).toEqual({ isOTA: false, netRevenue: 3000, commission: 0, taxesRetained: 0, channelLabel: '' });
    }
  });

  it('reservas directas y canales desconocidos: el neto es el total', () => {
    for (const channel of ['', 'Directo', 'Walk-In', 'WhatsApp']) {
      const r = split(1500, channel);
      expect(r.isOTA).toBe(false);
      expect(r.netRevenue).toBe(1500);
      expect(r.commission).toBe(0);
    }
  });

  it('el canal se reconoce sin importar mayúsculas', () => {
    expect(split(1000, 'AIRBNB').isOTA).toBe(true);
    expect(split(1000, 'booking.com').isOTA).toBe(true);
  });
});

describe('qué reservas forman un grupo (areBookingsInSameGroup)', () => {
  const base = { check_in: '2026-12-10', check_out: '2026-12-12', channel: 'Directo', status: 'confirmed' };
  const a = { ...base, id: '1', room: 'Habitación 101', guest_name: 'Ana Pérez', guest_phone: '9511234567' };
  const b = { ...base, id: '2', room: 'Habitación 102', guest_name: 'Ana Pérez', guest_phone: '529511234567' };

  it('mismo titular, mismas fechas y canal, habitaciones distintas: es un grupo', () => {
    expect(areBookingsInSameGroup(a, b)).toBe(true);
    expect(areBookingsInSameGroup(b, a)).toBe(true);
  });

  it('una reserva nunca forma grupo consigo misma', () => {
    expect(areBookingsInSameGroup(a, a)).toBe(false);
    expect(areBookingsInSameGroup(a, { ...a })).toBe(false);
  });

  it('no mezcla fechas distintas ni canales distintos', () => {
    expect(areBookingsInSameGroup(a, { ...b, check_out: '2026-12-13' })).toBe(false);
    expect(areBookingsInSameGroup(a, { ...b, check_in: '2026-12-09' })).toBe(false);
    expect(areBookingsInSameGroup(a, { ...b, channel: 'Booking.com' })).toBe(false);
  });

  it('no mezcla una reserva activa con una cancelada', () => {
    expect(areBookingsInSameGroup(a, { ...b, status: 'cancelled' })).toBe(false);
    expect(areBookingsInSameGroup({ ...a, status: 'cancelled' }, { ...b, status: 'cancelled' })).toBe(true);
  });

  it('la misma habitación física dos veces no es un grupo', () => {
    expect(areBookingsInSameGroup(a, { ...b, room: 'Habitación 101' })).toBe(false);
  });

  it('mismo nombre pero teléfonos completamente distintos: son personas distintas', () => {
    expect(areBookingsInSameGroup(a, { ...b, guest_phone: '5551112222' })).toBe(false);
  });

  it('nombres distintos y sin otra pista: no es grupo', () => {
    expect(areBookingsInSameGroup(a, { ...b, guest_name: 'Luis Gómez' })).toBe(false);
  });

  it('el mismo master_id (Beds24) las une aunque los nombres difieran', () => {
    expect(areBookingsInSameGroup({ ...a, master_id: '900' }, { ...b, guest_name: 'Otro', guest_phone: '', master_id: '900' })).toBe(true);
  });

  it('la etiqueta "(Grupo: Habs …)" en las notas las une', () => {
    const n = (notes: string) => ({ notes });
    expect(areBookingsInSameGroup({ ...a, ...n('(Grupo: Habs 101, 102)') }, { ...b, guest_name: 'Otro', guest_phone: '', ...n('(Grupo: Habs 101, 102)') })).toBe(true);
  });

  it('con datos vacíos no falla', () => {
    expect(areBookingsInSameGroup(null, a)).toBe(false);
    expect(areBookingsInSameGroup(a, undefined)).toBe(false);
  });
});

describe('etiqueta de grupo en las notas (extractGroupRoomsFromNotes)', () => {
  it('lee las habitaciones con o sin "Habs"', () => {
    expect(extractGroupRoomsFromNotes('algo (Grupo: Habs 105, 204, 304) más')).toEqual(['105', '204', '304']);
    expect(extractGroupRoomsFromNotes('(Grupo: 101 102)')).toEqual(['101', '102']);
  });
  it('sin etiqueta devuelve null', () => {
    expect(extractGroupRoomsFromNotes('sin grupo')).toBeNull();
    expect(extractGroupRoomsFromNotes('')).toBeNull();
    expect(extractGroupRoomsFromNotes(null)).toBeNull();
  });
});

describe('teléfonos falsos de las plataformas (isDummyOrInvalidPhone)', () => {
  it('vacíos, muy cortos o repetidos son falsos', () => {
    for (const p of [undefined, null, '', '1234567', '0000000000', '1111111111', '9999999999', '1234567890', '0123456789']) {
      expect(isDummyOrInvalidPhone(p as string)).toBe(true);
    }
  });
  it('un número mexicano normal es válido', () => {
    expect(isDummyOrInvalidPhone('+52 951 123 4567')).toBe(false);
    expect(isDummyOrInvalidPhone('529581168698')).toBe(false);
  });
});

describe('correos falsos e intermediarios de OTAs (isDummyOrInvalidEmail / cleanGuestEmail)', () => {
  it('detecta y descarta buzones proxy de Booking, Expedia, Airbnb y placeholders', () => {
    const fakes = [
      undefined,
      null,
      '',
      'sin-arroba.com',
      'fnieve.440364@guest.booking.com',
      'AJIMEN.556270@GUEST.BOOKING.COM',
      'fb4kpv503d@m.expediapartnercentral.com',
      'host-123@guest.airbnb.com',
      'abc@reply.airbnb.com',
      'user@messages.homeaway.com',
      'proxy@gc.agoda.com',
      'noemail@gmail.com',
      'noreply@cliente.com',
      'sincorreo@hotmail.com',
      'cliente@example.com',
      'test@noemail.com',
    ];
    for (const e of fakes) {
      expect(isDummyOrInvalidEmail(e as string)).toBe(true);
      expect(cleanGuestEmail(e as string)).toBeNull();
      if (typeof e === 'string') expect(isValidGuestEmail(e)).toBe(false);
    }
  });

  it('conserva correos reales de huéspedes', () => {
    const reals = [
      'efalrago6@gmail.com',
      'margaritocb101@hotmail.com',
      'mariale.ramirez@yahoo.com.mx',
      'sonia.gs1@icloud.com',
      'rolando@hotelhuatulco.com.mx',
    ];
    for (const e of reals) {
      expect(isDummyOrInvalidEmail(e)).toBe(false);
      expect(cleanGuestEmail(`  ${e}  `)).toBe(e);
      expect(isValidGuestEmail(e)).toBe(true);
    }
  });
});

describe('comisiones de Analytics frente a facturas mensuales (effectiveOtaCommission)', () => {
  it('Expedia: añade el 16% IVA sobre la comisión reportada por Beds24 (factura Nov 2026: 96.37 → 111.79)', () => {
    expect(effectiveOtaCommission('Expedia', 777.37, 96.37, '2026-11-15 Per Day Rate MXN 642.46')).toBe(111.79);
  });

  it('Booking.com con comisión de Beds24: aplica el 16% IVA facturado por Booking.com B.V.', () => {
    expect(effectiveOtaCommission('Booking.com', 3888.01, 708.63, '2026-11-06 (11890659 Standard Rate) MXN 3267.23 genius')).toBe(822.01);
  });

  it('Booking.com histórica sin comisión en Beds24 (ej. Ricardo Reyes): reconstruye 18% + 3.1% pago + 16% IVA', () => {
    // Tarifa neta base 1440 sin 19% en price → 1440 * 0.18 + (1440 * 1.19) * 0.031 = 312.32; * 1.16 = 362.29
    expect(effectiveOtaCommission('Booking.com', 1440, 0, '2026-11-28 Rate (11890659) MXN 1440')).toBe(362.29);
    expect(effectiveOtaCommission('Booking.com', 2880, 0, '2026-11-28 Rate (11890659) MXN 2880')).toBe(724.58);
  });

  it('Booking.com histórica pero cuyo price sí incluye 19%: no vuelve a multiplicar por 1.19', () => {
    // Base 1000 con price 1190 → (180 + 36.89) * 1.16 = 251.59
    expect(effectiveOtaCommission('Booking.com', 1190, 0, '2026-11-28 Rate (11890659) MXN 1000')).toBe(251.59);
  });

  it('Airbnb y Directo mantienen su comisión intacta sin reajuste de Booking/Expedia', () => {
    expect(effectiveOtaCommission('Airbnb', 3907.09, 599.3, '')).toBe(599.3);
    expect(effectiveOtaCommission('Directo', 1600, 0, '')).toBe(0);
  });
});
