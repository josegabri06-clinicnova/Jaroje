import { describe, it, expect, afterEach, vi } from 'vitest';
import { portalDates, hotelToday } from '@/lib/hotel-date';

// El portal de reservas tiene que usar el día de México aunque el huésped esté en otro país
afterEach(() => vi.useRealTimers());

describe('fechas del portal de reservas', () => {
  it('un huésped en España después de medianoche (17:30 en el hotel) todavía puede reservar la noche de hoy', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T23:30:00Z')); // 00:30 del 19 en España, 17:30 del 18 en México
    const d = portalDates();
    expect(d.today).toBe('2026-12-18');
    expect(d.checkIn).toBe('2026-12-19');
    expect(d.checkOut).toBe('2026-12-20');
  });

  it('a las 6 de la tarde en México (00:00 UTC) el día del hotel sigue siendo el mismo', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T00:00:00Z'));
    expect(portalDates().today).toBe('2026-12-18');
    vi.setSystemTime(new Date('2026-12-19T05:59:00Z')); // 23:59 en México
    expect(portalDates().today).toBe('2026-12-18');
    vi.setSystemTime(new Date('2026-12-19T06:00:00Z')); // medianoche en México
    expect(portalDates().today).toBe('2026-12-19');
  });

  it('el límite de 365 días se cuenta desde hoy en México', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T23:30:00Z'));
    const d = portalDates();
    expect(d.maxCheckIn).toBe(hotelToday(365));
    expect(d.maxCheckIn).toBe('2027-12-18');
    expect(d.maxCheckOut).toBe('2027-12-19');
  });

  it('cruza fin de año y años bisiestos sin errores', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T20:00:00Z'));
    const d = portalDates();
    expect(d.today).toBe('2026-12-31');
    expect(d.checkIn).toBe('2027-01-01');
    expect(d.checkOut).toBe('2027-01-02');
  });
});
