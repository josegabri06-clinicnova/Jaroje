import { describe, it, expect, vi, afterEach } from 'vitest';
import { DEFAULT_RATES, fetchExchangeRates, formatMoney, stayInMXN, toMXN } from '../lib/currency';

afterEach(() => vi.unstubAllGlobals());

describe('Moneda de los movimientos', () => {
  it('muestra cada importe con la moneda de su cuenta', () => {
    expect(formatMoney(3562, 'USD')).toBe('US$3,562');
    expect(formatMoney(952, 'MXN')).toBe('MX$952');
    expect(formatMoney(90, 'EUR')).toBe('€90');
    expect(formatMoney(100, null)).toBe('MX$100');
    expect(formatMoney(100, 'cad')).toBe('CAD 100');
  });

  it('suma en pesos convirtiendo solo lo que no está en pesos', () => {
    const rates = { USD: 17, EUR: 20, MXN: 1 };
    expect(toMXN(100, 'USD', rates)).toBe(1700);
    expect(toMXN(100, 'EUR', rates)).toBe(2000);
    expect(toMXN(100, 'MXN', rates)).toBe(100);
    expect(toMXN(100, undefined, rates)).toBe(100);
    expect(toMXN(Number('x'), 'USD', rates)).toBe(0);
  });

  it('calcula el tipo de cambio en pesos por unidad', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ rates: { MXN: 18, EUR: 0.9 } })));
    expect(await fetchExchangeRates()).toEqual({ USD: 18, EUR: 20, MXN: 1 });
  });

  it('si el servicio falla devuelve null y quedan los de respaldo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => { throw new Error('sin red'); });
    expect(await fetchExchangeRates()).toBeNull();
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    expect(await fetchExchangeRates()).toBeNull();
    expect(DEFAULT_RATES.USD).toBeGreaterThan(1);
  });
});

describe('Reservas en dólares en Analytics', () => {
  const rates = { USD: 20, EUR: 25, MXN: 1 };

  it('convierte todos sus importes a pesos sin cambiar la reserva original', () => {
    const original = { guest_name: 'Ana (US DOLLARS) 2/3', price: 100, price_estimate: 100, deposit: 40, balance: 60, commission: 0, taxesRetained: null, nights: 2 };
    const pesos = stayInMXN(original, rates);
    expect(pesos).toMatchObject({ price: 2000, price_estimate: 2000, deposit: 800, balance: 1200, commission: 0, taxesRetained: null, nights: 2 });
    expect(original.price).toBe(100);
  });

  it('deja igual las reservas en pesos', () => {
    const original = { guest_name: 'Luis', price: 3000 };
    expect(stayInMXN(original, rates)).toBe(original);
  });
});
