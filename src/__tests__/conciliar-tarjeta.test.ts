import { describe, it, expect } from 'vitest';
import {
  needsReconciliation, reconciliation, heldByAccount, shownBalance, reconciledEstimate, isReconciled, looksLikeTypo, RECONCILE_START, parseAmount, netAfterCardFee,
} from '@/lib/card-reconciliation';
import { evaluateDbRequest } from '@/lib/db-gateway';

const channels: Record<string, string> = {
  '97000001': 'Airbnb', '88000002': 'Booking.com', '96000003': 'Expedia', '10000004': 'Google', '20000005': 'Directo',
};
const channelOf = (id: string) => channels[id];
const base = { type: 'ingreso', category: 'Check In', date: RECONCILE_START, amount: 1000 };
const d = (id: string, extra = '') => `Ana López (ID: ${id}) - Hab 205 - Cobro Check-in${extra}`;
const OTA = (id: string, ch: string) => `Ana López (ID: ${id}) - Hab 205 - Cobro Check-in Automático (${ch}) (Operado por: X) | Ingreso Neto (sin comisión ${ch}) [Pending Sync: B24]`;

describe('qué cobros se concilian', () => {
  it('el depósito de Airbnb y Booking no se concilia', () => {
    for (const payment_method of ['transferencia', 'tarjeta']) {
      expect(needsReconciliation({ ...base, payment_method, description: OTA('97000001', 'Airbnb') }, channelOf)).toBe(false);
      expect(needsReconciliation({ ...base, payment_method, description: OTA('88000002', 'Booking.com') }, channelOf)).toBe(false);
    }
  });

  it('un abono en efectivo de una reserva de Airbnb no se concilia', () => {
    expect(needsReconciliation({ ...base, category: 'Alojamiento', payment_method: 'efectivo', description: d('97000001', ' (extensión)') }, channelOf)).toBe(false);
  });

  it('directa, Expedia y Google: solo con tarjeta, en la cuenta que sea', () => {
    for (const id of ['20000005', '96000003', '10000004']) {
      expect(needsReconciliation({ ...base, payment_method: 'tarjeta', description: d(id) }, channelOf)).toBe(true);
      expect(needsReconciliation({ ...base, payment_method: 'transferencia', description: d(id) }, channelOf)).toBe(false);
      expect(needsReconciliation({ ...base, payment_method: 'efectivo', description: d(id) }, channelOf)).toBe(false);
    }
  });

  it('tarjeta también en abonos y walk-in', () => {
    expect(needsReconciliation({ ...base, category: 'Alojamiento', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(true);
    expect(needsReconciliation({ ...base, category: 'Walk In', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(true);
    // El anticipo que se cobra al crear la reserva desde «Nueva reserva»
    expect(needsReconciliation({ ...base, category: 'Reserva Directa', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(true);
  });

  it('no aplica a gastos, a movimientos a mano ni a cobros anteriores al 18 de diciembre', () => {
    expect(needsReconciliation({ ...base, type: 'gasto', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(false);
    expect(needsReconciliation({ ...base, payment_method: 'tarjeta', description: 'Venta de chatarra' }, channelOf)).toBe(false);
    expect(needsReconciliation({ ...base, category: 'Suministros', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(false);
    expect(needsReconciliation({ ...base, date: '2026-12-17', payment_method: 'tarjeta', description: d('20000005') }, channelOf)).toBe(false);
    expect(needsReconciliation({ ...base, date: '2026-12-17', payment_method: 'transferencia', description: OTA('97000001', 'Airbnb') }, channelOf)).toBe(false);
  });

  it('si no se conoce el canal de la reserva, solo cuenta la tarjeta', () => {
    expect(needsReconciliation({ ...base, payment_method: 'transferencia', description: OTA('99999999', 'Airbnb') }, channelOf)).toBe(false);
    expect(needsReconciliation({ ...base, payment_method: 'tarjeta', description: d('99999999') }, channelOf)).toBe(true);
  });
});

describe('conciliar', () => {
  const rec = { ...base, payment_method: 'tarjeta', description: d('20000005') + ' [Pending Sync: B24]' };

  it('el movimiento pasa a lo recibido, guarda lo estimado y corrige el saldo por la diferencia', () => {
    const c = reconciliation(rec, 960.4);
    expect(c.amount).toBe(960.4);
    expect(c.balanceChange).toBe(-39.6);
    expect(reconciledEstimate(c.description)).toBe(1000);
    expect(c.description).toContain('[Pending Sync: B24]');
  });

  it('una vez conciliado ya no sale en gris, así no se corrige dos veces', () => {
    const c = reconciliation(rec, 960.4);
    expect(isReconciled(c.description)).toBe(true);
    expect(needsReconciliation({ ...rec, description: c.description }, channelOf)).toBe(false);
  });

  it('si llegó más de lo estimado, el saldo sube', () => {
    expect(reconciliation(rec, 1010.25).balanceChange).toBe(10.25);
  });

  it('calcula el neto quitando el % de la tarjeta al bruto', () => {
    expect(netAfterCardFee(4000, 3.5)).toBe(3860);
    expect(netAfterCardFee(1234.56, parseAmount('2,9%'))).toBe(1198.76);
    expect(netAfterCardFee(1000, 0)).toBe(1000);
    for (const [gross, fee] of [[1000, NaN], [NaN, 3], [1000, -1], [1000, 100]]) expect(netAfterCardFee(gross, fee)).toBeNull();
    expect([parseAmount('1,960.40'), parseAmount('1960,40'), parseAmount('$ 500')]).toEqual([1960.4, 1960.4, 500]);
  });

  it('avisa de importes que se alejan mucho (error al teclear)', () => {
    expect(looksLikeTypo(20000, 2000)).toBe(true);
    expect(looksLikeTypo(500, 2000)).toBe(true);
    expect(looksLikeTypo(1960.4, 2000)).toBe(false);
  });
});

describe('conciliar: peticiones que acepta la pasarela', () => {
  const call = (method: string, search: string, bodyText: string | null, accept: string | null = null) =>
    evaluateDbRequest({ role: 'admin', method, segments: ['rest', 'v1', 'finances'], search: new URLSearchParams(search), accept, prefer: null, bodyText });

  it('lee el movimiento con su cuenta', () => {
    expect(call('GET', 'select=id,type,amount,category,description,payment_method,date,account_id,accounts(name)&id=eq.123&limit=1', null, 'application/vnd.pgrst.object+json').ok).toBe(true);
  });
  it('actualiza importe y descripción solo si el importe sigue igual', () => {
    const body = JSON.stringify({ amount: 960.4, description: 'Ana (ID: 20000005) [Conciliado: 1000.00]' });
    expect(call('PATCH', 'id=eq.123&amount=eq.1000&select=id', body).ok).toBe(true);
  });
});

describe('saldo real de las cuentas (sin lo que está por conciliar)', () => {
  const card = (id: string, account_id: string, amount: number, extra: Record<string, unknown> = {}) =>
    ({ ...base, id, account_id, amount, payment_method: 'tarjeta', description: d('20000005'), ...extra });

  it('suma por cuenta solo los cobros por conciliar', () => {
    const held = heldByAccount([
      card('a', 'hsbc', 1000.5),
      card('b', 'hsbc', 2000),
      card('c', 'mp', 300),
      card('d', 'hsbc', 999, { payment_method: 'transferencia' }),                       // transferencia: cuenta siempre
      card('e', 'hsbc', 999, { date: '2026-12-17' }),                                    // anterior al 18: cuenta siempre
      card('f', 'hsbc', 999, { description: d('20000005') + ' [Conciliado: 999.00]' }),  // ya conciliado
      card('g', 'hsbc', 999, { type: 'gasto' }),
      card('h', null as unknown as string, 999),                                         // sin cuenta
    ], channelOf);
    expect(held.get('hsbc')).toBe(3000.5);
    expect(held.get('mp')).toBe(300);
    expect(held.size).toBe(2);
  });

  it('sin cobros por conciliar no resta nada', () => {
    expect(heldByAccount([], channelOf).size).toBe(0);
  });

  it('el saldo enseñado es el guardado menos lo pendiente, al centavo', () => {
    expect(shownBalance(10000, 3000.5)).toBe(6999.5);
    expect(shownBalance('10000.10', 0.1)).toBe(10000);
    expect(shownBalance(null, 0)).toBe(0);
  });

  it('al conciliar, el saldo enseñado sube justo lo que llegó al banco', () => {
    const stored = 10000;                                   // ya incluye el cobro estimado de 1000
    const record = card('a', 'hsbc', 1000);
    const before = shownBalance(stored, heldByAccount([record], channelOf).get('hsbc') || 0);
    expect(before).toBe(9000);
    const c = reconciliation(record, 960.4);
    const storedAfter = stored + c.balanceChange;           // el saldo guardado se corrige por la diferencia
    const after = shownBalance(storedAfter, heldByAccount([{ ...record, amount: c.amount, description: c.description }], channelOf).get('hsbc') || 0);
    expect(after).toBe(9960.4);                             // 9000 + lo recibido
  });

  it('borrar un cobro pendiente no cambia el saldo enseñado (nunca estuvo contando)', () => {
    const record = card('a', 'hsbc', 1000);
    const before = shownBalance(10000, heldByAccount([record], channelOf).get('hsbc') || 0);
    const after = shownBalance(10000 - 1000, heldByAccount([], channelOf).get('hsbc') || 0); // se borra: el saldo guardado baja 1000
    expect(after).toBe(before);
  });
});
