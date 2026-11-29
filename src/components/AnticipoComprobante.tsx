'use client';

import type { createDbClient } from '@/lib/db-client';
import { VoucherPicker, methodRequiresVoucher } from '@/components/VoucherPicker';

/** Datos que hay que aportar cuando al editar una reserva sube el anticipo (es un cobro nuevo). */
export type AnticipoProof = { method: string; accountId: string; file: File | null };

export const EMPTY_PROOF: AnticipoProof = { method: '', accountId: '', file: null };

export const isProofComplete = (p: AnticipoProof) =>
  !!p.method && !!p.accountId && (!methodRequiresVoucher(p.method) || !!p.file);

type DepositRow = { id: string; before: unknown; after: unknown };

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Cuánto dinero nuevo hay en cada habitación. Cuenta el aumento del TOTAL: mover anticipo de una habitación a otra
 * (o bajarlo para corregirlo) no es un cobro y devuelve un objeto vacío.
 */
export function splitDepositIncrease(rows: DepositRow[]): Record<string, number> {
  const diffs = rows.map(r => ({ id: r.id, diff: cents(Number(r.after || 0) - Number(r.before || 0)) }));
  const total = cents(diffs.reduce((sum, d) => sum + d.diff, 0));
  if (!(total > 0)) return {};
  const ups = diffs.filter(d => d.diff > 0);
  const upSum = ups.reduce((sum, d) => sum + d.diff, 0);
  let left = total;
  const result: Record<string, number> = {};
  ups.forEach((d, i) => {
    const amount = i === ups.length - 1 ? cents(left) : cents(d.diff * total / upSum);
    left -= amount;
    if (amount > 0) result[d.id] = amount;
  });
  return result;
}

type Account = { id: string; name: string; currency?: string | null; group_type?: string | null };

/** Mismas cuentas destino que ofrece "Registrar Anticipo" para cada método. */
function accountsForMethod(accounts: Account[], method: string, isUsd: boolean) {
  return accounts.filter(acc => {
    const name = acc.name.trim().toUpperCase();
    if (isUsd) {
      if (acc.currency?.toUpperCase() !== 'USD') return false;
      const isCash = name.includes('EFE') || name.includes('CASH');
      return method === 'efectivo' ? isCash || name.includes('DLL') : !isCash;
    }
    if (method === 'efectivo') return name === 'EFECTIVO';
    if (method === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
    return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
  });
}

/** Anota en Finanzas el cobro y suma el saldo de la cuenta. Devuelve el mensaje de error, o null si todo fue bien. */
export async function registerDepositIncome(
  db: ReturnType<typeof createDbClient>,
  { amount, proof, description, voucherUrl }: { amount: number; proof: AnticipoProof; description: string; voucherUrl: string | null }
): Promise<string | null> {
  const { error } = await db.from('finances').insert({
    type: 'ingreso',
    amount,
    category: 'Alojamiento',
    description: voucherUrl ? `${description} | Voucher: ${voucherUrl}` : description,
    payment_method: proof.method,
    account_id: proof.accountId,
    date: new Date().toLocaleDateString('sv-SE')
  });
  if (error) return error.message;
  // Saldo leído en el momento para no pisar otros movimientos
  const { data, error: readError } = await db.from('accounts').select('balance').eq('id', proof.accountId).single();
  if (readError || !data) return readError?.message || 'No se pudo leer la cuenta';
  const { error: balanceError } = await db.from('accounts').update({ balance: Number(data.balance) + amount }).eq('id', proof.accountId);
  return balanceError ? balanceError.message : null;
}

/** Método, cuenta destino y foto del comprobante. Solo se muestra si el anticipo sube. */
export function AnticipoComprobante({ amount, proof, onChange, accounts, guestName }: {
  amount: number;
  proof: AnticipoProof;
  onChange: (proof: AnticipoProof) => void;
  accounts: Account[];
  guestName?: string | null;
}) {
  if (!(amount > 0)) return null;
  const isUsd = !!guestName?.toUpperCase().includes('(US DOLLARS)');

  return (
    <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl space-y-3">
      <p className="text-[11px] font-extrabold text-amber-950 leading-snug">
        El anticipo sube ${amount.toLocaleString('es-MX')}. Indica cómo se cobró: se anotará en Finanzas y en Beds24.
      </p>
      <div className="flex gap-1.5">
        {[['efectivo', 'Efectivo'], ['tarjeta', 'Tarjeta'], ['transferencia', 'Transf.']].map(([id, label]) => (
          <button
            key={id}
            type="button"
            // Al cambiar de método se vacían la cuenta y la foto: eran de otro tipo de cobro
            onClick={() => { if (proof.method !== id) onChange({ method: id, accountId: '', file: null }); }}
            className={`flex-1 py-2 px-2 border rounded-lg text-[11px] font-bold cursor-pointer ${
              proof.method === id ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {proof.method && (
        <select
          value={proof.accountId}
          onChange={e => onChange({ ...proof, accountId: e.target.value })}
          className="w-full bg-white border border-zinc-200 rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] outline-none cursor-pointer"
        >
          <option value="" disabled>Selecciona la cuenta destino...</option>
          {accountsForMethod(accounts, proof.method, isUsd).map(acc => (
            <option key={acc.id} value={acc.id}>{acc.name}</option>
          ))}
        </select>
      )}
      {methodRequiresVoucher(proof.method) && (
        <VoucherPicker method={proof.method} file={proof.file} onChange={file => onChange({ ...proof, file })} />
      )}
    </div>
  );
}
