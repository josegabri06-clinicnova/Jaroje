// Cada movimiento de Finanzas está en la moneda de su cuenta: un abono en "WISE USD" son dólares, no pesos.

export type ExchangeRates = Record<string, number>;

/** Pesos por unidad si no se puede consultar el tipo de cambio del día */
export const DEFAULT_RATES: ExchangeRates = { USD: 17.5, EUR: 18.8, MXN: 1 };

const PREFIX: Record<string, string> = { MXN: 'MX$', USD: 'US$', EUR: '€' };
const code = (currency?: string | null) => (currency || 'MXN').toUpperCase();

export const formatMoney = (amount: number, currency?: string | null) =>
  `${PREFIX[code(currency)] ?? `${code(currency)} `}${Math.round(Number(amount) || 0).toLocaleString('es-MX')}`;

export const toMXN = (amount: number, currency: string | null | undefined, rates: ExchangeRates) =>
  (Number(amount) || 0) * (rates[code(currency)] || 1);

/** Tipo de cambio de hoy (pesos por unidad). Devuelve null si el servicio no responde: se usan los de respaldo. */
export async function fetchExchangeRates(): Promise<ExchangeRates | null> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (!res.ok) return null;
    const rates = (await res.json())?.rates;
    if (!rates?.MXN) return null;
    return { USD: rates.MXN, EUR: rates.MXN / (rates.EUR || 1), MXN: 1 };
  } catch (err) {
    console.warn('No se pudo consultar el tipo de cambio:', err);
    return null;
  }
}

/** Las reservas en dólares se identifican por la marca en el nombre del huésped */
export const isUsdGuest = (guestName?: string | null) => String(guestName || '').toUpperCase().includes('(US DOLLARS)');

const STAY_AMOUNTS = ['price', 'price_estimate', 'deposit', 'balance', 'commission', 'taxesRetained'] as const;

/** La reserva con sus importes en pesos, para sumarla con las demás. Las que ya están en pesos se devuelven tal cual. */
export function stayInMXN<T extends { guest_name?: string | null }>(stay: T, rates: ExchangeRates): T {
  if (!isUsdGuest(stay.guest_name)) return stay;
  const converted: Record<string, unknown> = { ...stay };
  for (const field of STAY_AMOUNTS) {
    if (converted[field] !== undefined && converted[field] !== null) {
      converted[field] = toMXN(Number(converted[field]), 'USD', rates);
    }
  }
  return converted as T;
}
