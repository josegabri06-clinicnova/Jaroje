import { describe, it, expect } from 'vitest';
import { effectiveOtaCommission, bookingCommissionLines } from '@/lib/analytics-metrics';
import { physicalRoomOfRow } from '@/lib/reactivation-guard';
import { isWellFormedEmail } from '@/lib/guest-email';

/**
 * Comisiones comprobadas contra las facturas reales de noviembre 2026
 * (Booking.com nº 1669757690 y Expedia nº 2621221192), con las reservas de Beds24 de ese mes (por fecha de salida).
 */
describe('Comisiones OTA contra las facturas de noviembre 2026', () => {
  it('Booking: las 17 reservas confirmadas suman lo que factura Booking (19,012.88 con IVA)', () => {
    // Comisión de Beds24 (Total Commission + Payment Charge, sin IVA) de cada reserva confirmada con salida en noviembre
    const withCommission = [708.63, 354.31, 1417.27, 2125.88, 588.1, 829.16, 138.35, 708.63, 2342.41, 4216.35, 378.8, 354.31, 354.31];
    // 4 reservas antiguas que Beds24 trae sin comisión: su precio es la tarifa sin impuestos
    const withoutCommission = [
      { price: 2880, rate: '2026-11-28 Rate (11890659) MXN 2880\n' },
      { price: 1440, rate: '2026-11-28 Rate (11890659) MXN 1440\n' },
      { price: 1440, rate: '2026-11-28 Rate (11890659) MXN 1440\n' },
      { price: 2880, rate: '2026-11-28 Rate (11890659) MXN 2880\n' },
    ];
    const total =
      withCommission.reduce((acc, c) => acc + effectiveOtaCommission('Booking.com', 1, c, ''), 0) +
      withoutCommission.reduce((acc, b) => acc + effectiveOtaCommission('Booking.com', b.price, 0, b.rate), 0);
    expect(total).toBeCloseTo(19012.88, 0); // diferencia de céntimos por redondeo de cada reserva
  });

  it('Expedia: 96.37 de comisión + 16% IVA = 111.79', () => {
    expect(effectiveOtaCommission('Expedia', 777.37, 96.37, '')).toBe(111.79);
  });
});

describe('Desglose de la comisión de Booking', () => {
  it('toma las líneas que escribe Booking, con o sin servicio de pagos', () => {
    expect(bookingCommissionLines('Room Commission: 588.1\nTotal Commission: 588.1\nPayment Charge: 241.06\n')).toEqual({ room: 588.1, payment: 241.06 });
    expect(bookingCommissionLines('Room Commission: 588.1\nTotal Commission: 588.1\n')).toEqual({ room: 588.1, payment: 0 });
    expect(bookingCommissionLines('2026-11-28 Rate (11890659) MXN 2880\n')).toBeNull();
  });
});

describe('Habitación física al reactivar', () => {
  it('usa room, luego el número del nombre, y nunca un índice de unidad como "1"', () => {
    expect(physicalRoomOfRow({ room: '305', room_name: 'Habitación Doble (305)', unit_id: '305' })).toBe('305');
    expect(physicalRoomOfRow({ room: null, room_name: 'Habitación Doble (301)', unit_id: '1' })).toBe('301');
    expect(physicalRoomOfRow({ room: null, room_name: 'Habitación Doble', unit_id: '1' })).toBe('');
    expect(physicalRoomOfRow({ room: '', room_name: null, unit_id: '204' })).toBe('204');
  });
});

describe('Formato de correo', () => {
  it('una sola regla para pantalla y servidor', () => {
    expect(isWellFormedEmail('ana@gmail.com')).toBe(true);
    expect(isWellFormedEmail('ana@gmail')).toBe(false);
    expect(isWellFormedEmail('ana gil@gmail.com')).toBe(false);
  });
});
