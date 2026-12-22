import { describe, it, expect } from 'vitest';
import { evaluateAmount, isExpression, parseAmount } from '@/lib/card-reconciliation';

describe('evaluateAmount: cuentas en el neto de la conciliación', () => {
  it('el ejemplo del gerente: monto − comisión − IVA', () => {
    expect(evaluateAmount('6000 - 250 - 17')).toBe(5733);
    expect(evaluateAmount('6000-350-17')).toBe(5633);
  });
  it('suma, producto, división y paréntesis con su prioridad', () => {
    expect(evaluateAmount('1000 + 500 * 2')).toBe(2000);
    expect(evaluateAmount('(1000 + 500) * 2')).toBe(3000);
    expect(evaluateAmount('6000 / 4 - 100')).toBe(1400);
    expect(evaluateAmount('250 * 1.16')).toBe(290);
    expect(evaluateAmount('6000 - 250 × 1.16')).toBe(5710);
  });
  it('acepta = al inicio, $, espacios, comas de miles y de decimales', () => {
    expect(evaluateAmount('= $6,000 - 250')).toBe(5750);
    expect(evaluateAmount('6000,5 - 0,5')).toBe(6000);
    expect(evaluateAmount('1,960.40 - 20')).toBe(1940.4);
  });
  it('varias comas de miles y la x como por', () => {
    expect(evaluateAmount('1,500,000 - 5,000')).toBe(1495000);
    expect(evaluateAmount('250 x 2')).toBe(500);
    expect(evaluateAmount('0x10')).toBe(0);
  });
  it('el % es sobre el número anterior', () => {
    expect(evaluateAmount('6000 - 350 - 17%')).toBe(5590.5);
    expect(evaluateAmount('6000 - 3.5%')).toBe(5790);
    expect(evaluateAmount('1000 + 10%')).toBe(1100);
    expect(evaluateAmount('6000 - 250 - 16%')).toBe(5710);
  });
  it('el % junto a un por o entre es la fracción', () => {
    expect(evaluateAmount('250 * 16%')).toBe(40);
    expect(evaluateAmount('(6000 - 250) * 3.5%')).toBe(201.25);
  });
  it('el % dentro de paréntesis', () => {
    expect(evaluateAmount('(6000 - 10%) - 100')).toBe(5300);
  });
  it('redondea al centavo', () => {
    expect(evaluateAmount('100 / 3')).toBe(33.33);
  });
  it('un importe suelto se lee como antes', () => {
    for (const t of ['5733', '1,960.40', '1960,40', '$ 6001.5']) expect(evaluateAmount(t)).toBe(parseAmount(t));
  });
  it('lo que no se entiende da NaN', () => {
    for (const t of ['', 'abc', '6000 -', '6000 - - ', '(6000', '6000)', '5 / 0', '17%', '%', '6000 - %', '6000 - 17%%', '2**3', 'alert(1)', '6000 - 250; 1', '1'.repeat(90) + '+1']) {
      expect(evaluateAmount(t)).toBeNaN();
    }
  });
});

describe('isExpression', () => {
  it('detecta las cuentas y no los importes sueltos', () => {
    expect(isExpression('6000 - 250 - 17')).toBe(true);
    expect(isExpression('6000-250')).toBe(true);
    expect(isExpression('(1000+500)*2')).toBe(true);
    expect(isExpression('6000 - 17%')).toBe(true);
    expect(isExpression('17%')).toBe(true);
    expect(isExpression('5733.00')).toBe(false);
    expect(isExpression('1,960.40')).toBe(false);
    expect(isExpression('-5')).toBe(false);
    expect(isExpression('')).toBe(false);
  });
});
