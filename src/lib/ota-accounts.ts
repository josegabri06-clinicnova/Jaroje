/** Cuenta de Finanzas donde entra el ingreso neto de las plataformas (Airbnb y Booking.com) */
export function findOtaNetAccount<T extends { name?: string | null }>(accounts: T[]): T | undefined {
  const nameOf = (a: T) => String(a.name || '').trim().toUpperCase();
  return accounts.find(a => nameOf(a) === 'HSBC FISCAL') || accounts.find(a => nameOf(a).includes('HSBC'));
}

import { extractBookingIdsFromDescription } from './finance-ids';
import { isSoldStay } from './analytics-metrics';

// Cargos que se anotan solos al hacer check-in: "Nombre (ID: N) - Hab X - Comisión Booking.com".
// Al editarlos en Finanzas la descripción se reordena, pero conserva el ID y el final.
const OTA_CHARGE = /\(ID:[^)]*\).*-\s*(Comisión|Retención de Impuestos)\s+(?:Airbnb|Booking)/i;

type CountedStay = { status?: string | null; commission?: number; taxesRetained?: number };

/**
 * Apunte de comisiones que Analytics no debe contar como gasto operativo:
 * - Un cargo automático del check-in, solo si esa comisión (o ese impuesto) ya se resta desde su reserva. Si no (reservas
 *   "PAGADO A/B", Airbnb sin sus cifras, canceladas…), el cargo es el único sitio donde consta y sí cuenta.
 * - Lo anotado a mano en una cuenta de comisiones o de retenciones (conciliaciones): no sale dinero de ningún banco ni caja.
 *   El grupo COMISIONES tiene además otras cuentas (obra, proveedores) cuyos gastos sí cuentan.
 */
export function isCommissionRecord(
  movement: { description?: string | null },
  account: { name?: string | null; group_type?: string | null } | undefined,
  stays: ReadonlyMap<string, CountedStay>
): boolean {
  const charge = OTA_CHARGE.exec(movement.description || '');
  if (charge) {
    const concept = charge[1].toLowerCase() === 'comisión' ? 'commission' : 'taxesRetained';
    const ids = extractBookingIdsFromDescription(movement.description || '');
    return ids.length > 0 && ids.every((id) => {
      const stay = stays.get(id);
      return !!stay && isSoldStay(stay) && Number(stay[concept]) > 0;
    });
  }
  return account?.group_type === 'COMISIONES' && /comisi|retenci/i.test(account.name || '');
}

/**
 * Cuánto cambió el saldo de su cuenta al registrar un movimiento. Para deshacerlo se aplica lo contrario.
 *
 * Un gasto resta, salvo los cargos de comisión e impuestos de una OTA: las cuentas de COMISIONES los acumulan (suman).
 * Lo que se anota a mano en esas cuentas (por ejemplo, pagar la comisión) resta como cualquier gasto.
 */
export function balanceEffect(
  movement: { type: string; amount: number | string; description?: string | null },
  account?: { group_type?: string | null } | null
): number {
  const amount = Number(movement.amount) || 0;
  if (movement.type === 'ingreso') return amount;
  const accumulates = account?.group_type === 'COMISIONES' && OTA_CHARGE.test(movement.description || '');
  return accumulates ? amount : -amount;
}

/**
 * Suma un movimiento al saldo de una cuenta. Es el ÚNICO sitio que debe cambiar un saldo por un movimiento.
 *
 * El saldo nuevo solo se guarda si el anterior sigue siendo el que se acaba de leer; si otra persona u otra pantalla lo cambió
 * entre medias, se vuelve a leer y a sumar. Así ningún movimiento pisa a otro. La comparación admite una milésima porque hay
 * saldos con más decimales de los que el navegador representa exactos, y cualquier movimiento real cambia al menos un centavo.
 *
 * Devuelve el saldo nuevo, o null si no se pudo guardar (y en el navegador avisa: el movimiento ya está en Finanzas y habrá
 * que revisar el saldo).
 */
export async function addToAccountBalance(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sirve igual el cliente del navegador que el del servidor
  db: { from: (table: 'accounts') => any },
  accountId: string,
  amount: number,
  { notify = true }: { notify?: boolean } = {}
): Promise<number | null> {
  let reason = 'otros movimientos estaban cambiando la cuenta a la vez';
  // Un importe que no es un número dejaría el saldo vacío: no se intenta
  const attempts = Number.isFinite(Number(amount)) ? MAX_ATTEMPTS : 0;
  if (!attempts) reason = 'el importe no es un número';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const { data, error } = await db.from('accounts').select('balance').eq('id', accountId).single();
    if (error || !data) {
      reason = error?.message || 'no se encontró la cuenta';
      break;
    }
    const current = data.balance === null ? null : Number(data.balance);
    const balance = (current ?? 0) + Number(amount);
    const update = db.from('accounts').update({ balance }).eq('id', accountId);
    const { data: saved, error: updateError } = await (current === null
      ? update.is('balance', null)
      : update.gte('balance', current - BALANCE_MARGIN).lte('balance', current + BALANCE_MARGIN)
    ).select('balance');
    if (updateError) {
      reason = updateError.message;
      break;
    }
    if (saved?.length) return balance;
  }
  console.error(`No se pudo actualizar el saldo de la cuenta ${accountId} (${amount}): ${reason}`);
  if (notify && typeof window !== 'undefined') {
    window.alert(`⚠️ El movimiento quedó en Finanzas, pero no se pudo confirmar que se actualizara el saldo de la cuenta (${amount}). No lo registréis otra vez: revisad primero el saldo en Finanzas.`);
  }
  return null;
}

const MAX_ATTEMPTS = 8;
const BALANCE_MARGIN = 0.001;
