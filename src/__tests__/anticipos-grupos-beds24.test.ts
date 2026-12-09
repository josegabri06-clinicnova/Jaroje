import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anticipoPaymentItem, depositAfterPayment, depositsInGroupTotal, groupPaidTotal, hasAppAnticipo, isInvoicePayment, paidInInvoice,
} from '@/lib/beds24';
import { parseGroupDeposit } from '@/lib/group-deposit';
import { groupDepositWarning } from '@/lib/group-deposit-client';
import { isPaymentTrackedOta, mapBeds24Status } from '@/lib/beds24-status';
import { toReservationRow, type MappedBeds24Booking } from '@/lib/beds24-row';
import { retryBlockReason, RETRY_WAIT_MS, RETRY_DEADLINE_MS, MAX_WHATSAPP_ATTEMPTS } from '@/lib/send-retry-policy';
import { phoneMatches } from '@/lib/phone-match';
import { expediaHasBalanceDue, expediaNeedsArrivalReminder } from '@/lib/expedia-payable';
import { checkBookingWindow, getBookingWindow } from '@/lib/booking-window';

describe('anticipos: línea de pago para Beds24 (anticipoPaymentItem)', () => {
  it('arma la línea con el método en mayúsculas y la marca de la app', () => {
    expect(anticipoPaymentItem({ amount: 500, method: 'Efectivo' }))
      .toEqual({ type: 'payment', amount: 500, description: 'Anticipo EFECTIVO [Jaroje OS]' });
  });

  it('redondea el importe a centavos', () => {
    expect(anticipoPaymentItem({ amount: '99.999', method: 'tarjeta' })?.amount).toBe(100);
  });

  it('rechaza importes no válidos y métodos desconocidos', () => {
    for (const p of [{ amount: 0, method: 'efectivo' }, { amount: -5, method: 'efectivo' }, { amount: 'abc', method: 'efectivo' },
      { amount: 500, method: 'cheque' }, { amount: 500 }, null, undefined]) {
      expect(anticipoPaymentItem(p as never)).toBeNull();
    }
  });
});

describe('anticipos: qué cuenta como pago en la factura de Beds24 (isInvoicePayment)', () => {
  it('los pagos son dinero recibido; los cargos no', () => {
    expect(isInvoicePayment({ type: 'payment', description: 'Pago Airbnb' })).toBe(true);
    expect(isInvoicePayment({ type: 'charge', description: 'Habitación' })).toBe(false);
    expect(isInvoicePayment(null)).toBe(false);
  });

  it('descuentos, cupones y bonos no son pagos aunque vengan como payment', () => {
    for (const description of ['Descuento cliente frecuente', 'Cupón 10%', 'Voucher', 'Bono regalo', 'Código PROMO']) {
      expect(isInvoicePayment({ type: 'payment', description })).toBe(false);
    }
    expect(isInvoicePayment({ type: 'discount', description: 'x' })).toBe(false);
  });

  it('"Abono por transferencia" es dinero cobrado (no se confunde con "bono")', () => {
    expect(isInvoicePayment({ type: 'payment', description: 'Abono por transferencia bancaria' })).toBe(true);
  });

  it('un cobro con la marca de la app cuenta siempre, aunque el texto diga "descuento"', () => {
    expect(isInvoicePayment({ type: 'payment', description: 'Pago con descuento [Jaroje OS]' })).toBe(true);
  });
});

describe('anticipos: lo pagado y el depósito de una reserva', () => {
  const booking = {
    id: 1,
    invoiceItems: [
      { type: 'payment', lineTotal: -500, description: 'Pago' },        // Beds24 puede anotarlo en negativo
      { type: 'charge', lineTotal: 2000, description: 'Habitación' },
      { type: 'payment', amount: 300, bookingId: 2, description: 'Pago' }, // es de otra habitación del grupo
      { type: 'payment', amount: 200, bookingId: 1, description: 'Pago' },
    ],
  };

  it('paidInInvoice suma solo los pagos de esa reserva, en positivo', () => {
    expect(paidInInvoice(booking)).toBe(700);
  });

  it('depositAfterPayment parte del depósito actual y suma el anticipo nuevo', () => {
    expect(depositAfterPayment({ deposit: 1000 }, 500)).toBe(1500);
  });

  it('si el depósito está a 0 parte de los pagos ya anotados', () => {
    expect(depositAfterPayment({ ...booking, deposit: 0 }, 300)).toBe(1000);
  });

  it('el resultado queda en centavos exactos', () => {
    expect(depositAfterPayment({ deposit: 0.1 }, 0.2)).toBe(0.3);
  });
});

describe('anticipos de grupo: total pagado', () => {
  it('depositsInGroupTotal suma los depósitos de cada habitación', () => {
    expect(depositsInGroupTotal([500, 0, 700], 5000)).toBe(1200);
    expect(depositsInGroupTotal([1000, 1000], 5000)).toBe(2000);
    expect(depositsInGroupTotal([], 5000)).toBe(0);
  });

  it('si Beds24 repite el anticipo total en cada habitación (y la suma pasa del precio) se cuenta una sola vez', () => {
    expect(depositsInGroupTotal([1000, 1000, 1000], 2500)).toBe(1000);
  });

  it('una sola habitación nunca se toma por repetida', () => {
    expect(depositsInGroupTotal([3000], 1000)).toBe(3000);
  });

  it('groupPaidTotal: si hay pagos mandan los pagos; si no, los depósitos', () => {
    expect(groupPaidTotal(500, 800, true, false)).toBe(500);
    expect(groupPaidTotal(0, 800, true, false)).toBe(800);
    expect(groupPaidTotal(500, 800, false, false)).toBe(500);
  });

  it('groupPaidTotal: venta directa con anticipo de la app toma el mayor; una OTA no', () => {
    expect(groupPaidTotal(500, 800, false, true)).toBe(800);
    expect(groupPaidTotal(500, 800, true, true)).toBe(500);
  });

  it('hasAppAnticipo reconoce los anticipos de la app y los abonos del portal', () => {
    expect(hasAppAnticipo({ hasAppAnticipo: true })).toBe(true);
    expect(hasAppAnticipo({ invoiceItems: [{ type: 'payment', description: 'Anticipo TARJETA [Jaroje OS]' }] })).toBe(true);
    expect(hasAppAnticipo({ invoiceItems: [{ type: 'payment', description: 'Abono por transferencia bancaria (ref 12)' }] })).toBe(true);
    expect(hasAppAnticipo({ invoiceItems: [{ type: 'payment', description: 'Pago Airbnb' }] })).toBe(false);
    expect(hasAppAnticipo({ invoiceItems: [{ type: 'charge', description: 'Anticipo TARJETA [Jaroje OS]' }] })).toBe(false);
    expect(hasAppAnticipo({})).toBe(false);
  });
});

describe('anticipos de grupo: validación de lo que manda la pantalla (parseGroupDeposit)', () => {
  it('acepta un anticipo correcto y normaliza ids, importes y método', () => {
    expect(parseGroupDeposit({ method: 'Transferencia', rooms: [{ id: '123', amount: '500' }, { id: 456, amount: 0 }] }))
      .toEqual({ method: 'transferencia', rooms: [{ id: '123', amount: 500 }, { id: '456', amount: 0 }] });
  });

  it('rechaza datos incompletos, raros o peligrosos', () => {
    const room = (id: unknown, amount: unknown) => ({ id, amount });
    const bad = [
      null,
      { method: 'efectivo', rooms: [] },
      { method: 'efectivo', rooms: Array.from({ length: 31 }, (_, i) => room(String(i + 1), 10)) },
      { method: 'efectivo', rooms: [room('abc', 100)] },
      { method: 'efectivo', rooms: [room('1', -100)] },
      { method: 'efectivo', rooms: [room('1', 100), room('1', 50)] },
      { method: 'efectivo', rooms: [room('1', 0), room('2', 0)] },
      { method: 'cheque', rooms: [room('1', 100)] },
    ];
    for (const input of bad) expect(parseGroupDeposit(input)).toBeNull();
  });
});

describe('anticipos de grupo: aviso si quedó a medias (groupDepositWarning)', () => {
  it('sin problemas no hay aviso', () => {
    expect(groupDepositWarning(1000, 1000, [], [])).toBeNull();
  });

  it('dice qué habitaciones faltan y cuáles no llegaron a Finanzas', () => {
    const msg = groupDepositWarning(500, 1000, ['302'], ['303']) || '';
    expect(msg).toContain('Sin registrar: 302');
    expect(msg).toContain('NO en Finanzas: 303');
  });
});

describe('sincronización con Beds24: estado de la reserva (mapBeds24Status)', () => {
  it('canceladas, bloqueos y confirmadas, en formato nuevo y antiguo', () => {
    expect(mapBeds24Status('cancelled')).toBe('cancelled');
    expect(mapBeds24Status('0')).toBe('cancelled');
    expect(mapBeds24Status(0)).toBe('cancelled');
    expect(mapBeds24Status('black')).toBe('black');
    expect(mapBeds24Status('confirmed')).toBe('confirmed');
    expect(mapBeds24Status(1)).toBe('confirmed');
  });

  it('una OTA con pago registrado pasa a confirmada', () => {
    expect(mapBeds24Status('new', { channel: 'Airbnb', actualPaid: 500 })).toBe('confirmed');
    expect(mapBeds24Status('new', { channel: 'Booking.com', actualPaid: 1 })).toBe('confirmed');
  });

  it('sin pago, Expedia y las demás siguen pendientes', () => {
    expect(mapBeds24Status('new', { channel: 'Expedia', actualPaid: 0 })).toBe('pending');
    expect(mapBeds24Status('new', { channel: 'Airbnb' })).toBe('pending');
  });

  it('una solicitud nunca se confirma sola, ni una reserva directa por tener pago', () => {
    expect(mapBeds24Status('request', { channel: 'Booking.com', actualPaid: 500 })).toBe('pending');
    expect(mapBeds24Status('3', { channel: 'Booking.com', actualPaid: 500 })).toBe('pending');
    expect(mapBeds24Status('new', { channel: 'Directo', actualPaid: 500 })).toBe('pending');
  });

  it('isPaymentTrackedOta reconoce Airbnb, Booking y Expedia', () => {
    for (const c of ['Airbnb', 'Booking.com', 'booking', 'Expedia']) expect(isPaymentTrackedOta(c)).toBe(true);
    for (const c of ['Directo', '', null, undefined]) expect(isPaymentTrackedOta(c)).toBe(false);
  });
});

describe('sincronización con Beds24: fila que se guarda en la copia (toReservationRow)', () => {
  afterEach(() => { vi.useRealTimers(); });

  const base: MappedBeds24Booking = {
    id: 12345, check_in: '2026-12-10', check_out: '2026-12-12', guest_name: 'Ana', guest_phone: '', guest_email: null,
    status: 'confirmed', channel: 'Booking.com', room_name: 'Habitación Doble (302)', room: '302', room_id: null,
    price_estimate: 2380, deposit: 0, balance: 2380, num_adult: 2, num_child: 0, notes: null, actualPaid: 0, booking_time: null,
  };

  it('normaliza ids y campos vacíos y copia la habitación física en unit_id', () => {
    const row = toReservationRow(base);
    expect(row).toMatchObject({
      id: '12345', master_id: null, guest_phone: null, room_id: '', unit_id: '302', price: 2380, created_at: null,
    });
  });

  it('sin comisión, tarifa ni cancelación no añade información extra a las facturas', () => {
    expect(toReservationRow({ ...base, invoiceItems: [{ type: 'payment' }] }).invoice_items).toEqual([{ type: 'payment' }]);
  });

  it('la comisión viaja como un elemento aparte y se reemplaza, no se duplica', () => {
    const old = { metaType: 'beds24_commission_info', commission: 100 };
    const row = toReservationRow({ ...base, commission: 250, rate_description: 'Flexible', invoiceItems: [{ type: 'payment' }, old] });
    const metas = row.invoice_items.filter((it: { metaType?: string }) => it.metaType === 'beds24_commission_info');
    expect(metas).toHaveLength(1);
    expect(metas[0]).toMatchObject({ commission: 250, rateDescription: 'Flexible' });
    expect(row.invoice_items).toHaveLength(2);
  });

  it('en una cancelada, updated_at es la fecha de cancelación', () => {
    const row = toReservationRow({ ...base, status: 'cancelled', cancelled_at: '2026-12-01T10:00:00Z' });
    expect(row.updated_at).toBe('2026-12-01T10:00:00.000Z');
    expect(row.invoice_items[0]).toMatchObject({ cancelTime: '2026-12-01T10:00:00Z' });
  });

  it('una cancelada sin fecha de cancelación y ya pasada usa la fecha de salida', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    expect(toReservationRow({ ...base, status: 'cancelled' }).updated_at).toBe('2026-12-12T00:00:00.000Z');
  });

  it('descarta correos proxy de OTAs en guest_email pero conserva correos reales', () => {
    expect(toReservationRow({ ...base, guest_email: 'fnieve.440364@guest.booking.com' }).guest_email).toBeNull();
    expect(toReservationRow({ ...base, guest_email: 'fb4kpv503d@m.expediapartnercentral.com' }).guest_email).toBeNull();
    expect(toReservationRow({ ...base, guest_email: 'ana.real@gmail.com' }).guest_email).toBe('ana.real@gmail.com');
  });
});

describe('reintentos de mensajes automáticos (retryBlockReason)', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const min = 60_000;

  it('sin fallos se puede enviar', () => {
    expect(retryBlockReason([], now)).toBeNull();
  });

  it('pasada la espera y dentro del plazo se reintenta', () => {
    expect(retryBlockReason([now - RETRY_WAIT_MS - min], now)).toBeNull();
  });

  it('si falló hace poco se espera', () => {
    expect(retryBlockReason([now - 5 * min], now)).toMatch(/espera/);
  });

  it('pasado el plazo desde el primer fallo ya no se reintenta', () => {
    expect(retryBlockReason([now - RETRY_DEADLINE_MS - min], now)).toMatch(/plazo/);
  });

  it('WhatsApp: tras 2 fallos no se reintenta más', () => {
    expect(retryBlockReason([now - 30 * min, now - 15 * min], now, MAX_WHATSAPP_ATTEMPTS)).toMatch(/Límite/);
  });
});

describe('mismo teléfono escrito de formas distintas (phoneMatches)', () => {
  it('ignora prefijos, espacios y guiones', () => {
    expect(phoneMatches('+52 1 951 123 4567', '951-123-4567')).toBe(true);
    expect(phoneMatches('0034 608 123 456', '+34608123456')).toBe(true);
  });

  it('números distintos, cortos o de relleno nunca coinciden', () => {
    expect(phoneMatches('9511234567', '9511234568')).toBe(false);
    expect(phoneMatches('1234567', '1234567')).toBe(false);
    expect(phoneMatches('0000000000', '0000000000')).toBe(false);
    expect(phoneMatches(null, '9511234567')).toBe(false);
  });
});

describe('Expedia: saldo pendiente y recordatorio', () => {
  it('expediaHasBalanceDue solo con Expedia y saldo de más de un centavo', () => {
    expect(expediaHasBalanceDue('Expedia', 2000, 500)).toBe(true);
    expect(expediaHasBalanceDue('Expedia', 2000, 'abc')).toBe(true);
    expect(expediaHasBalanceDue('Expedia', 2000, 2000)).toBe(false);
    expect(expediaHasBalanceDue('Expedia', 2000, 1999.995)).toBe(false);
    expect(expediaHasBalanceDue('Expedia', 0, 0)).toBe(false);
    expect(expediaHasBalanceDue('Airbnb', 2000, 0)).toBe(false);
  });

  it('el recordatorio de llegada solo va a Expedia sin ningún anticipo', () => {
    expect(expediaNeedsArrivalReminder('Expedia', 0)).toBe(true);
    expect(expediaNeedsArrivalReminder('Expedia', 100)).toBe(false);
    expect(expediaNeedsArrivalReminder('Booking.com', 0)).toBe(false);
  });
});

describe('ventana de reservas de 365 días (checkBookingWindow)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('la última noche es hoy (hora del hotel) + 365 días', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z')); // todavía 7 de diciembre en el hotel
    expect(getBookingWindow()).toEqual({ lastNight: '2027-12-07', maxCheckOut: '2027-12-08' });
  });

  it('acepta hasta la última noche y rechaza lo que pasa de ella', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T12:00:00Z'));
    expect(checkBookingWindow('2027-12-07', '2027-12-08')).toEqual({ ok: true });
    expect(checkBookingWindow('2027-12-08', '2027-12-09').ok).toBe(false);
    expect(checkBookingWindow('2027-12-06', '2027-12-09').ok).toBe(false);
  });
});
