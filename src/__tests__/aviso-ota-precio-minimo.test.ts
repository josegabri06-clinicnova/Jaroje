import { describe, expect, it } from 'vitest';
import { findOtaFloorAlerts, type OtaStayRow } from '@/lib/ota-floor-alerts';
import type { PriceFloors } from '@/lib/price-floors';

const FLOORS: PriceFloors = { '679077': { baja: 1602, media: 1750, media_alta: 2000, alta: 2000 } };
const RANGES = [{ season: 'media', from: '2026-10-30', to: '2026-12-16' }];
const TODAY = '2026-12-07';

// Doble del 14 al 16 de diciembre: 2 noches de temporada media → mínimo 3,500 (se acepta desde 3,498 por el margen)
const row = (over: Partial<OtaStayRow> = {}): OtaStayRow => ({
  id: 1, channel: 'Booking.com', room_id: '679077', check_in: '2026-12-14', check_out: '2026-12-16',
  price: 3000, status: 'confirmed', created_at: '2026-12-07T15:00:00Z', ...over,
});
const alerts = (rows: OtaStayRow[], reviewed?: Set<string>) => findOtaFloorAlerts(rows, FLOORS, RANGES, { today: TODAY, reviewed });

describe('aviso de reservas de OTA por debajo del mínimo', () => {
  it('avisa de una reserva de Booking, Airbnb o Expedia por debajo del mínimo, con su precio y el mínimo', () => {
    expect(alerts([row()])).toEqual([{ reservationId: '1', channel: 'Booking.com', price: 3000, floor: 3500, nights: 2 }]);
    expect(alerts([row({ channel: 'Airbnb' }), row({ id: 2, channel: 'Expedia' })])).toHaveLength(2);
  });

  it('no avisa si cumple el mínimo (con el margen de 1 peso por noche)', () => {
    expect(alerts([row({ price: 3498 }), row({ id: 2, price: '3600' })])).toEqual([]);
    expect(alerts([row({ price: 3497 })])).toHaveLength(1);
  });

  it('no avisa de reservas directas: esas ya se bloquean al crearlas', () => {
    expect(alerts([row({ channel: 'Directo' }), row({ id: 2, channel: null })])).toEqual([]);
  });

  it('no avisa de reservas sin precio todavía', () => {
    expect(alerts([row({ price: 0 }), row({ id: 2, price: null }), row({ id: 3, price: 'x' })])).toEqual([]);
  });

  it('solo avisa de las reservas que entran desde que existen los mínimos (6 de diciembre, hora del hotel)', () => {
    expect(alerts([row({ created_at: '2026-12-06T05:59:00Z' })])).toEqual([]);
    expect(alerts([row({ created_at: '2026-12-06T06:00:00Z' })])).toHaveLength(1);
    expect(alerts([row({ created_at: null })])).toEqual([]);
  });

  it('no avisa de reservas canceladas o ya terminadas', () => {
    expect(alerts([row({ status: 'cancelled' }), row({ id: 2, status: 'black' })])).toEqual([]);
    expect(alerts([row({ check_in: '2026-12-01', check_out: '2026-12-06' })])).toEqual([]);
    expect(alerts([row({ check_in: '2026-12-05', check_out: '2026-12-07' })])).toHaveLength(1); // sale hoy: sigue vigente
  });

  it('el aviso desaparece cuando el gerente lo marca como revisado', () => {
    expect(alerts([row(), row({ id: 2 })], new Set(['1']))).toEqual([expect.objectContaining({ reservationId: '2' })]);
  });

  it('aplica el descuento por estancia larga, igual que en las reservas directas', () => {
    // 7 noches de temporada baja: 7 × 1,602 × 0.85 = 9,532
    const long = row({ check_in: '2027-02-01', check_out: '2027-02-08' });
    expect(alerts([{ ...long, price: 9525 }])).toEqual([]);
    expect(alerts([{ ...long, price: 9524 }])).toEqual([expect.objectContaining({ floor: 9532, nights: 7 })]);
  });

  it('no avisa de tipos de habitación sin mínimo', () => {
    expect(alerts([row({ room_id: '685542' }), row({ id: 2, room_id: null })])).toEqual([]);
  });
});
