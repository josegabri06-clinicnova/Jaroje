import { describe, it, expect } from 'vitest';
import { accountsForMethod, sortAccounts, type Account } from '@/lib/accounts';
import { distributeGuestsInRooms } from '@/lib/room-assignment';
import { fmtCurrency, normalizeText } from '@/lib/format';
import { keepIfEqual } from '@/lib/keep-if-equal';
import { safeFormatDate } from '@/lib/safe-format-date';

describe('cuentas según la forma de pago', () => {
  const accounts = [
    { name: 'EFECTIVO', currency: 'MXN', group_type: 'EFECTIVO' }, { name: 'HSBC FISCAL', currency: 'MXN', group_type: 'BANCOS' },
    { name: 'MERCADO PAGO', currency: 'MXN', group_type: 'BANCOS' }, { name: 'EFE DLLS', currency: 'USD', group_type: 'EFECTIVO' },
    { name: 'WISE', currency: 'USD', group_type: 'EXTRANJERO' },
  ];
  const names = (method: string | null, usd = false) => accountsForMethod(accounts, method, usd).map(a => a.name);
  it('en pesos', () => {
    expect(names('efectivo')).toEqual(['EFECTIVO']);
    expect(names('tarjeta')).toEqual(['HSBC FISCAL', 'MERCADO PAGO']);
    expect(names('transferencia')).toEqual(['HSBC FISCAL', 'MERCADO PAGO', 'WISE']);
    expect(names(null)).toEqual([]);
  });
  it('en dólares, solo cuentas en dólares', () => {
    expect(names('efectivo', true)).toEqual(['EFE DLLS']);
    expect(names('transferencia', true)).toEqual(['WISE']);
  });
  it('orden elegido por el hotel; sin orden, al final y por nombre', () => {
    const list = [{ name: 'Z' }, { name: 'B' }, { name: 'C', sort_index: 2 }, { name: 'D', sort_index: 1 }] as Account[];
    expect(sortAccounts(list).map(a => a.name)).toEqual(['D', 'C', 'B', 'Z']);
    expect(list[0].name).toBe('Z');
  });
});

describe('reparto de huéspedes', () => {
  const rooms = [{ roomId: '679077', unitId: '1' }, { roomId: '679077', unitId: '2' }];
  const split = (adults: number, children: number) => distributeGuestsInRooms(rooms, adults, children, null).map(r => [r.adults, r.children]);
  it('un adulto en cada habitación y nunca se pierde nadie', () => {
    expect(split(2, 0)).toEqual([[1, 0], [1, 0]]);
    for (const [adults, children] of [[1, 0], [3, 2], [8, 3], [20, 9]]) {
      const parts = split(adults, children);
      expect(parts.reduce((sum, [a]) => sum + a, 0)).toBe(adults);
      expect(parts.reduce((sum, [, c]) => sum + c, 0)).toBe(children);
    }
  });
});

describe('importes, textos y fechas', () => {
  it('importe con su moneda', () => {
    expect(fmtCurrency(1234.6)).toBe('MX$1,235');
    expect(fmtCurrency(100, 'John (US Dollars)')).toBe('USD$100');
    expect(fmtCurrency(NaN)).toBe('MX$0');
  });
  it('búsqueda sin acentos', () => expect(normalizeText('José ÁVILA')).toBe('jose avila'));
  it('fecha que falta o no es válida', () => {
    expect(safeFormatDate(null, 'dd/MM')).toBe('—');
    expect(safeFormatDate('nada', 'dd/MM')).toBe('—');
    expect(safeFormatDate('2026-12-24T12:00:00', 'dd/MM')).toBe('24/12');
  });
});

it('los datos iguales conservan la lista anterior', () => {
  const prev = [{ id: 1, rooms: ['101'] }];
  expect(keepIfEqual([{ id: 1, rooms: ['101'] }])(prev)).toBe(prev);
  const next = [{ id: 1, rooms: ['102'] }];
  expect(keepIfEqual(next)(prev)).toBe(next);
  expect(keepIfEqual<object[]>([])(prev)).toEqual([]);
});
