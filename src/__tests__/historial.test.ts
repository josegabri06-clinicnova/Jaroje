import { describe, it, expect } from 'vitest';
import { NO_FILTERS, filterHistoryEvents, resolveDeepLink, toHistoryEvent } from '@/lib/history-events';

const log = (extra = {}) => ({ id: 1, action: 'check_in', module: 'recepcion', employee_name: 'Lucía', room: '101', details: 'Registró Check-In de Ana', created_at: new Date().toISOString(), ...extra });

describe('registros de actividad', () => {
  it('título, tipo y descripción', () => {
    expect(toHistoryEvent(log())).toMatchObject({ type: 'checkin', title: 'Check-In 🔑 · Lucía', desc: 'Habitación 101 · Registró Check-In de Ana', date: 'Hoy' });
    expect(toHistoryEvent(log({ action: 'reserva_creada_webhook', details: 'Reserva de Airbnb' })).title).toContain('Nueva Reserva (Airbnb)');
    expect(toHistoryEvent(log({ action: 'change_room_status', details: 'Habitación 101 limpia ✅' }))).toMatchObject({ type: 'limpieza', title: 'Limpieza Terminada ✅ · Lucía' });
    expect(toHistoryEvent(log({ action: 'payment_received' })).type).toBe('finanzas');
    expect(toHistoryEvent(log({ action: 'accion_nueva', module: 'ajustes' }))).toMatchObject({ type: 'sistema', title: 'accion nueva · Lucía' });
  });
  it('una incidencia resuelta separa el comentario de cierre', () => {
    const { parsed } = toHistoryEvent(log({ action: 'resolve_task', details: 'Marcó como RESUELTA la tarea técnica en Habitación 305: fuga - Cierre: cambio de empaque' }));
    expect(parsed.mantenimiento).toEqual({ status: 'resuelta', description: 'Marcó como RESUELTA la tarea técnica en Habitación 305: fuga', resolutionComments: 'cambio de empaque' });
  });
  it('los detalles guardados como datos', () => {
    const ev = toHistoryEvent(log({ action: 'movimiento_financiero', details: JSON.stringify({ text: 'Ingreso', finance: { type: 'ingreso', amount: 500 } }) }));
    expect(ev.parsed.finance.amount).toBe(500);
    expect(ev.desc).toBe('Habitación 101 · Ingreso');
  });
  it('sin detalles ni empleado no falla', () => {
    expect(toHistoryEvent(log({ details: null, employee_name: null, room: null }))).toMatchObject({ employee_name: 'Sistema', desc: 'Sistema · Módulo: recepcion' });
  });
});

describe('filtros', () => {
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();
  const events = [
    log({ id: 1, action: 'resolve_task', module: 'mantenimiento', details: 'Cambió el foco', created_at: at(2026, 11, 20, 22) }),
    log({ id: 2, action: 'payment_received', employee_name: 'José', created_at: at(2026, 11, 22) }),
    log({ id: 3, action: 'change_room_status', module: 'limpieza' }),
  ].map(toHistoryEvent);
  const ids = (extra: object) => filterHistoryEvents(events, { ...NO_FILTERS, ...extra }).map(e => e.id);
  it('texto sin acentos y áreas', () => {
    expect(ids({ search: 'jose' })).toEqual(['2']);
    expect(ids({ area: 'mantenimiento' })).toEqual(['1']);
    expect(ids({ area: 'finanzas' })).toEqual(['2']);
    expect(ids({ area: 'recepcion' })).toEqual(['2', '3']);
  });
  it('los comprobantes del portal salen en Recepción y en Finanzas', () => {
    const receipt = [toHistoryEvent(log({ id: 4, action: 'transfer_receipt_submitted', module: 'reservas' }))];
    for (const area of ['recepcion', 'finanzas']) expect(filterHistoryEvents(receipt, { ...NO_FILTERS, area })).toHaveLength(1);
    expect(filterHistoryEvents(receipt, { ...NO_FILTERS, area: 'inventario' })).toHaveLength(0);
  });
  it('un registro de la noche cuenta en su día, no en el siguiente', () => {
    expect(ids({ date: 'personalizado', from: '2026-12-20', to: '2026-12-20' })).toEqual(['1']);
    expect(ids({ date: 'hoy' })).toEqual(['3']);
    expect(ids({ date: 'personalizado', from: '2026-12-22' })).toEqual(['2', '3']);
  });
});

it('a qué pantalla lleva', () => {
  expect(resolveDeepLink(log({ details: 'Reserva #98765432 modificada' }))).toBe('/reservas?id=98765432');
  expect(resolveDeepLink(log({ action: 'inicio_sesion_turno' }))).toBeNull();
});
