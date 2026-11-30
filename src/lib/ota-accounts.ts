import type { createDbClient } from '@/lib/db-client';

/** Cuenta de Finanzas donde entra el ingreso neto de las plataformas (Airbnb y Booking.com) */
export function findOtaNetAccount<T extends { name?: string | null }>(accounts: T[]): T | undefined {
  const nameOf = (a: T) => String(a.name || '').trim().toUpperCase();
  return accounts.find(a => nameOf(a) === 'HSBC FISCAL') || accounts.find(a => nameOf(a).includes('HSBC'));
}

/**
 * Suma un movimiento al saldo de una cuenta partiendo del saldo guardado EN ESE MOMENTO, no del que cargó la pantalla: así no
 * se pisan ajustes hechos después ni la habitación anterior de un check-in grupal. Devuelve el saldo nuevo, o null si no se
 * pudo guardar (y avisa: el movimiento ya está en Finanzas y habrá que revisar el saldo).
 */
export async function addToAccountBalance(
  db: ReturnType<typeof createDbClient>,
  accountId: string,
  amount: number
): Promise<number | null> {
  const { data, error } = await db.from('accounts').select('balance').eq('id', accountId).single();
  if (!error && data) {
    const balance = Number(data.balance || 0) + amount;
    const { error: updateError } = await db.from('accounts').update({ balance }).eq('id', accountId);
    if (!updateError) return balance;
    console.error('No se pudo actualizar el saldo de la cuenta:', updateError.message);
  } else {
    console.error('No se pudo leer el saldo de la cuenta:', error?.message);
  }
  if (typeof window !== 'undefined') {
    window.alert(`⚠️ El movimiento quedó en Finanzas, pero NO se actualizó el saldo de la cuenta (${amount}). Revisadlo en Finanzas.`);
  }
  return null;
}
