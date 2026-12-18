import { describe, it, expect } from 'vitest';
import { bookingRetainedTaxes, isOperatingExpense } from '@/lib/analytics-metrics';
import { isCommissionRecord } from '@/lib/ota-accounts';

const comisiones = { group_type: 'COMISIONES', name: 'COMISIÓN BOOKING' };
const retenciones = { group_type: 'COMISIONES', name: 'RETENCIÓN DE IMPUESTOS' };
const obra = { group_type: 'COMISIONES', name: 'OBRA' };
const banco = { group_type: 'BANCOS', name: 'HSBC FISCAL' };
type Account = { group_type: string; name: string } | undefined;

const stays = new Map([
  ['80000001', { status: 'confirmed', commission: 116, taxesRetained: 380 }],
  ['80000002', { status: 'confirmed', commission: 0, taxesRetained: 0 }],
  ['80000003', { status: 'cancelled', commission: 116, taxesRetained: 380 }],
]);
const charge = (id: string, concept = 'Comisión Booking.com') => `Ana López (ID: ${id}) - Hab 301 - ${concept}`;

describe('gasto operativo y apuntes de comisiones', () => {
  const cuenta = (category: string, description: string, account: Account) =>
    isOperatingExpense({ type: 'gasto', category, commission_record: isCommissionRecord({ description }, account, stays) });

  it('no cuenta un cargo que ya se resta desde su reserva', () => {
    expect(cuenta('Comisiones', charge('80000001'), comisiones)).toBe(false);
    expect(cuenta('Impuestos', charge('80000001', 'Retención de Impuestos Airbnb'), retenciones)).toBe(false);
    expect(cuenta('Comisiones', 'Hab 301 - Ana López - (ID: 80000001) -  - Comisión Airbnb', undefined)).toBe(false);
  });
  it('sí cuenta un cargo que solo consta en Finanzas', () => {
    expect(cuenta('Comisiones', charge('80000002'), comisiones)).toBe(true);
    expect(cuenta('Impuestos', charge('80000002', 'Retención de Impuestos Airbnb'), retenciones)).toBe(true);
    expect(cuenta('Comisiones', charge('80000003'), comisiones)).toBe(true);
    expect(cuenta('Comisiones', charge('99999999'), comisiones)).toBe(true);
  });
  it('no cuenta lo anotado a mano en una cuenta de comisiones o retenciones', () => {
    expect(cuenta('Comisiones', 'Conciliación Octubre', comisiones)).toBe(false);
    expect(cuenta('Comisiones', 'Conciliación Octubre', retenciones)).toBe(false);
  });
  it('sí cuenta lo pagado desde un banco, una caja o una cuenta de obra', () => {
    expect(cuenta('Comisiones', 'Comisión a una recomendación (106)', banco)).toBe(true);
    expect(cuenta('Impuestos', 'ISH', banco)).toBe(true);
    expect(cuenta('Proveedores', 'Material', obra)).toBe(true);
  });
});

describe('impuestos retenidos por Booking', () => {
  const nights = '2026-11-01 (1) MXN 1000.00\n2026-11-02 (2) MXN 1000.00';
  it('retiene el 12% de la tarifa sin impuestos', () => {
    expect(bookingRetainedTaxes('Booking.com', 2380, nights)).toBe(240);
    expect(bookingRetainedTaxes('Booking.com', 2380, '')).toBe(240);
  });
  it('0 si el precio no los lleva, o si no es de Booking', () => {
    expect(bookingRetainedTaxes('Booking.com', 2000, nights)).toBe(0);
    expect(bookingRetainedTaxes('Airbnb', 2380, nights)).toBe(0);
    expect(bookingRetainedTaxes('Directo', 2380, nights)).toBe(0);
  });
});
