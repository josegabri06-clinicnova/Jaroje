import { describe, it, expect } from 'vitest';
import {
  isHeldDeposit, depositConfirmation, confirmedEstimate, looksLikeTypo, heldByAccount, DEPOSIT_START,
} from '@/lib/deposit-confirmation';
import { evaluateDbRequest } from '@/lib/db-gateway';

const OTA = 'Ana López (ID: 97000001) - Hab 205 - Cobro Check-in (Operado por: X) | Ingreso Neto (sin comisión Airbnb) [Pending Sync: B24]';
const CARD = 'Luis Pérez (ID: 97000002) - Hab 206 - Cobro Check-in (Operado por: X) [Pending Sync: B24]';
const base = { type: 'ingreso', date: DEPOSIT_START, amount: 1000 };

describe('depósitos por confirmar', () => {
  it('el ingreso neto de Airbnb y Booking queda pendiente, en la cuenta que sea', () => {
    expect(isHeldDeposit({ ...base, category: 'Check In', description: OTA, payment_method: 'transferencia' }, 'HSBC FISCAL')).toBe(true);
    expect(isHeldDeposit({ ...base, description: OTA.replace('Airbnb', 'Booking.com') }, 'HSBC FISCAL')).toBe(true);
  });

  it('un pago con tarjeta queda pendiente solo en MERCADO PAGO y solo si es de una reserva', () => {
    const card = { ...base, category: 'Check In', description: CARD, payment_method: 'tarjeta' };
    expect(isHeldDeposit(card, 'MERCADO PAGO')).toBe(true);
    expect(isHeldDeposit({ ...card, category: 'Alojamiento' }, ' mercado  pago ')).toBe(true);
    expect(isHeldDeposit({ ...card, category: 'Walk In' }, 'MERCADO PAGO')).toBe(true);
    expect(isHeldDeposit(card, 'HSBC FISCAL')).toBe(false);
    expect(isHeldDeposit({ ...card, payment_method: 'efectivo' }, 'MERCADO PAGO')).toBe(false);
    expect(isHeldDeposit({ ...card, category: 'Ajuste' }, 'MERCADO PAGO')).toBe(false);
    // Anotado a mano en Finanzas: sin reserva, nunca pendiente
    expect(isHeldDeposit({ ...card, description: 'Ajuste de caja' }, 'MERCADO PAGO')).toBe(false);
  });

  it('un cobro de Expedia queda pendiente solo si es con tarjeta, en la cuenta que sea', () => {
    const expedia = new Set(['97000009']);
    const charge = { ...base, category: 'Check In', description: 'Jeff Inventado (ID: 97000009) - Hab 302 - Cobro Check-in (Operado por: X (112))', payment_method: 'transferencia' };
    const card = { ...charge, payment_method: 'tarjeta' };
    expect(isHeldDeposit(card, 'HSBC FISCAL', expedia)).toBe(true);
    expect(isHeldDeposit({ ...card, category: 'Alojamiento' }, 'SANTANDER', expedia)).toBe(true);
    // Transferencia o efectivo del huésped: no aplica
    expect(isHeldDeposit(charge, 'HSBC FISCAL', expedia)).toBe(false);
    expect(isHeldDeposit({ ...charge, payment_method: 'efectivo' }, 'EFECTIVO', expedia)).toBe(false);
    expect(isHeldDeposit({ ...card, category: 'Comisión de Procesamiento' }, 'HSBC FISCAL', expedia)).toBe(false);
    // Otra reserva (no es de Expedia) o sin saber los canales: como antes
    expect(isHeldDeposit({ ...card, description: card.description.replace('97000009', '97000010') }, 'HSBC FISCAL', expedia)).toBe(false);
    expect(isHeldDeposit(card, 'HSBC FISCAL')).toBe(false);
    // El saldo mostrado también resta lo de Expedia
    expect(heldByAccount([{ ...card, account_id: 'a', accounts: { name: 'HSBC FISCAL' } }], expedia).get('a')).toBe(1000);
  });

  it('no afecta a gastos, a la comisión ni a los cobros anteriores al cambio', () => {
    expect(isHeldDeposit({ ...base, type: 'gasto', description: OTA }, 'HSBC FISCAL')).toBe(false);
    expect(isHeldDeposit({ ...base, date: '2026-12-17', description: OTA }, 'HSBC FISCAL')).toBe(false);
    expect(isHeldDeposit({ ...base, description: 'Ana (ID: 1) - Hab 205 - Comisión Airbnb' }, 'COMISIÓN AIRBNB')).toBe(false);
  });

  it('al confirmar: vale lo recibido, con la fecha de hoy, y el saldo se corrige por la diferencia', () => {
    const record = { ...base, amount: 1000, description: OTA };
    const c = depositConfirmation(record, 968.5, '2026-12-20');
    expect(c.amount).toBe(968.5);
    expect(c.date).toBe('2026-12-20');
    expect(c.balanceChange).toBe(-31.5);
    expect(confirmedEstimate(c.description)).toBe(1000);
    // Ya confirmado: deja de estar pendiente y no se puede confirmar otra vez
    expect(isHeldDeposit({ ...record, amount: c.amount, description: c.description }, 'HSBC FISCAL')).toBe(false);
    // Recibe más de lo estimado: el saldo sube
    expect(depositConfirmation(record, 1000.37, '2026-12-20').balanceChange).toBe(0.37);
  });

  it('avisa de importes que no encajan, sin molestar con una comisión normal', () => {
    expect(looksLikeTypo(9685, 1000)).toBe(true);
    expect(looksLikeTypo(96.85, 1000)).toBe(true);
    expect(looksLikeTypo(970, 1000)).toBe(false);
    expect(looksLikeTypo(800, 1000)).toBe(false);
  });

  it('el saldo mostrado resta solo lo pendiente de cada cuenta', () => {
    const held = heldByAccount([
      { ...base, account_id: 'a', description: OTA, accounts: { name: 'HSBC FISCAL' } },
      { ...base, account_id: 'a', amount: 500.5, description: OTA.replace('97000001', '97000009'), accounts: { name: 'HSBC FISCAL' } },
      { ...base, account_id: 'b', category: 'Check In', payment_method: 'tarjeta', description: CARD, accounts: { name: 'MERCADO PAGO' } },
      { ...base, account_id: 'c', description: 'Nómina (ID: 1)', accounts: { name: 'SANTANDER' } },
    ]);
    expect(held.get('a')).toBe(1500.5);
    expect(held.get('b')).toBe(1000);
    expect(held.has('c')).toBe(false);
  });
});

// Lo que la pantalla de Finanzas manda al confirmar:  tiene que pasar la pasarela real (no solo mi prueba local).
describe('confirmar depósito: peticiones que acepta la pasarela', () => {
  const call = (method: string, search: string, bodyText: string | null, accept: string | null = null, role = 'admin') =>
    evaluateDbRequest({ role, method, segments: ['rest', 'v1', 'finances'], search: new URLSearchParams(search), accept, prefer: null, bodyText });

  it('lee el movimiento con su cuenta (una sola fila)', () => {
    const r = call('GET', 'select=id,type,amount,category,description,payment_method,date,account_id,accounts(name)&id=eq.123&limit=1', null, 'application/vnd.pgrst.object+json');
    expect(r.ok).toBe(true);
  });

  it('actualiza importe, fecha y descripción solo si el importe sigue igual', () => {
    const body = JSON.stringify({ amount: 1960.4, date: '2026-12-18', description: 'Ana López (ID: 97000001) [Depósito confirmado: 2000.00]' });
    expect(call('PATCH', 'id=eq.123&amount=eq.2000&select=id', body).ok).toBe(true);
  });

  it('sin rol válido no pasa (recepción sí puede escribir en finances por los cobros; el botón solo existe en Finanzas, que es del gerente)', () => {
    const body = JSON.stringify({ amount: 1 });
    expect(call('PATCH', 'id=eq.123&select=id', body, null, 'nadie').ok).toBe(false);
  });
});
