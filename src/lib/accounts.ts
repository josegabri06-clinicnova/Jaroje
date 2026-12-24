/** Sobres de efectivo: S01 a S99 */
export const ENVELOPES = Array.from({ length: 99 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`);

type AccountLike = { name: string; currency?: string | null; group_type?: string | null };

/**
 * Cuentas en las que puede entrar un cobro según la forma de pago. Las reservas en dólares solo van a cuentas en dólares; en pesos,
 * el efectivo va a EFECTIVO, la tarjeta a HSBC FISCAL o MERCADO PAGO y las transferencias a bancos o cuentas extranjeras.
 */
export function accountsForMethod<T extends AccountLike>(accounts: T[], method: string | null, isUsd: boolean): T[] {
  return accounts.filter(acc => {
    const name = acc.name.trim().toUpperCase();
    if (isUsd) {
      if (acc.currency?.toUpperCase() !== 'USD') return false;
      const isCash = name.includes('EFE') || name.includes('CASH');
      return method === 'efectivo' ? isCash || name.includes('DLL') : !isCash;
    }
    if (method === 'efectivo') return name === 'EFECTIVO';
    if (method === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
    return method === 'transferencia' && (acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO');
  });
}

export type Account = {
  id: string;
  name: string;
  group_type: 'EFECTIVO' | 'BANCOS' | 'AHORROS' | 'EXTRANJERO' | 'CUENTAS X COBRAR' | 'CUENTAS X PAGAR' | 'COMISIONES';
  balance: number;
  currency: string;
  sort_index?: number | null;
};

/** Cuentas en el orden elegido por el hotel; las que no lo tienen van al final, por nombre */
export const sortAccounts = (accounts: Account[]): Account[] => [...accounts].sort((a, b) =>
  (a.sort_index ?? 999) - (b.sort_index ?? 999) || a.name.trim().toUpperCase().localeCompare(b.name.trim().toUpperCase()));
