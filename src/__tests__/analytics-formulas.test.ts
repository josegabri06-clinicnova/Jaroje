import { describe, it, expect } from 'vitest';
import { availableNights, averageStayNights, BEDS24_ROOMS } from '@/lib/analytics-metrics';

describe('availableNights', () => {
  it('cuenta habitaciones × días cuando hay datos desde el inicio', () => {
    expect(availableNights('2026-12-01', '2026-12-31', '2026-05-12')).toBe(BEDS24_ROOMS * 31);
  });
  it('no cuenta los días anteriores al primer día con datos', () => {
    expect(availableNights('2026-01-01', '2026-12-31', '2026-05-12')).toBe(BEDS24_ROOMS * 234);
  });
  it('devuelve 0 si el periodo es anterior a los datos o falta una fecha', () => {
    expect(availableNights('2026-01-01', '2026-03-01', '2026-05-12')).toBe(0);
    expect(availableNights('', '2026-03-01', '2026-05-12')).toBe(0);
  });
});

describe('averageStayNights', () => {
  it('usa las noches completas de cada estancia', () => {
    const s = [{ check_in: '2026-12-30', check_out: '2027-01-03' }, { check_in: '2026-12-10', check_out: '2026-12-12' }] as never[];
    expect(averageStayNights(s)).toBe(3);
  });
  it('0 sin estancias', () => expect(averageStayNights([])).toBe(0));
});

import { isBalanceAdjustment, isFinancialExpense, isInvestmentExpense, isOperatingExpense } from '@/lib/analytics-metrics';

describe('clasificación de gastos', () => {
  const g = (category: string, extra = {}) => ({ type: 'gasto', category, ...extra });
  it('la tarjeta es gasto financiero, no operativo', () => {
    for (const c of ['Tarjeta de Crédito', 'tarjeta de credito ']) {
      expect(isFinancialExpense(g(c))).toBe(true);
      expect(isOperatingExpense(g(c))).toBe(false);
    }
  });
  it('los préstamos son anticipos al personal: operativos, como la nómina', () => {
    expect(isOperatingExpense(g('Préstamos'))).toBe(true);
    expect(isFinancialExpense(g('Préstamos'))).toBe(false);
  });
  it('un ajuste de saldo no es gasto de ningún tipo', () => {
    expect(isBalanceAdjustment(g('Ajuste'))).toBe(true);
    for (const isExpense of [isOperatingExpense, isFinancialExpense, isInvestmentExpense]) expect(isExpense(g('Ajuste'))).toBe(false);
    expect(isBalanceAdjustment({ type: 'ingreso', category: 'Ajuste' })).toBe(false);
  });
  it('la obra no es operativa ni financiera', () => {
    expect(isInvestmentExpense(g('Obra'))).toBe(true);
    expect(isOperatingExpense(g('Obra'))).toBe(false);
    expect(isFinancialExpense(g('Obra'))).toBe(false);
  });
  it('proveedores, nómina e impuestos siguen siendo operativos', () => {
    for (const c of ['Proveedores', 'Nomina Fiscal', 'Impuestos', 'Otros']) expect(isOperatingExpense(g(c))).toBe(true);
  });
  it('cada gasto cae en un solo grupo y los ingresos en ninguno', () => {
    expect(isOperatingExpense({ type: 'ingreso', category: 'Obra' })).toBe(false);
    expect(isFinancialExpense({ type: 'ingreso', category: 'Tarjeta de Crédito' })).toBe(false);
    expect(isFinancialExpense(g('Tarjeta de Crédito', { commission_record: true }))).toBe(false);
  });
});
