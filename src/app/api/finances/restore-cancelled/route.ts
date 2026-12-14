import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getSessionFromRequest } from '@/lib/session';
import { isSafeReservationId, MAX_REACTIVATE_BATCH } from '@/lib/reactivation-guard';
import { getBeds24Token } from '@/lib/beds24';
import { addToAccountBalance } from '@/lib/ota-accounts';

export const dynamic = 'force-dynamic';

const REVERTED = 'finanzas_revertidas_cancelacion';
type Removed = {
  id: string; type: string; amount: number; amount_reverted?: number; category: string; description: string;
  account_id: string | null; date: string; payment_method?: string | null; balance_change?: number;
};
const money = (r: Removed) => Number(r.amount_reverted ?? r.amount) || 0;

/**
 * Recupera los movimientos de Finanzas que se quitaron al cancelar una reserva que ahora se reactiva.
 * `preview: true` solo cuenta; `restore: true` los vuelve a registrar; `restore: false` los da por devueltos al huésped.
 */
export async function POST(req: Request) {
  const session = await getSessionFromRequest(req);
  if (session?.role !== 'admin') return NextResponse.json({ error: 'No autorizado.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.map(String) : [];
  if (!ids.length || ids.length > MAX_REACTIVATE_BATCH || !ids.every(isSafeReservationId)) {
    return NextResponse.json({ error: 'Lista de reservas no válida.' }, { status: 400 });
  }

  const { data: logs, error } = await supabase
    .from('employee_logs').select('id, room, details').eq('action', REVERTED).in('room', ids.map((id) => `Reserva ${id}`));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const entries = (logs || []).map((log: { id: string | number; room: string; details: string }) => {
    let records: Removed[] = [];
    try { records = JSON.parse(log.details).records || []; } catch { /* registro antiguo ilegible */ }
    return { logId: log.id, bookingId: log.room.replace('Reserva ', ''), records };
  });

  if (body.preview) {
    const all = entries.flatMap((e) => e.records);
    return NextResponse.json({ count: all.length, total: all.filter((r) => r.type === 'ingreso').reduce((s, r) => s + money(r), 0) });
  }

  let restored = 0;
  let failed = 0;
  for (const entry of entries) {
    // Se marca antes de tocar nada: dos pulsaciones no pueden registrar el dinero dos veces
    const { data: claimed, error: claimErr } = await supabase
      .from('employee_logs')
      .update({ action: body.restore === true ? 'finanzas_restauradas_reactivacion' : 'finanzas_devueltas_al_huesped' })
      .eq('id', entry.logId).eq('action', REVERTED).select('id');
    if (claimErr) { failed += entry.records.length; continue; }
    if (!claimed?.length || body.restore !== true) continue;

    let deposit = 0;
    for (const record of entry.records) {
      // Movimiento de grupo: el original sigue (con menos importe), así que la parte quitada entra como movimiento aparte
      const { data: existing } = await supabase.from('finances').select('id').eq('id', record.id).maybeSingle();
      if (existing && record.amount_reverted === undefined) { failed++; continue; }
      const { error: insertErr } = await supabase.from('finances').insert([{
        ...(existing ? {} : { id: record.id }),
        type: record.type,
        amount: money(record),
        category: record.category,
        description: existing ? `Cobro restaurado al reactivar [Reserva B24: ${entry.bookingId}]` : record.description,
        account_id: record.account_id,
        date: record.date,
        payment_method: record.payment_method || 'transferencia',
      }]);
      if (insertErr) { failed++; continue; }
      restored++;
      if (record.type === 'ingreso') deposit += money(record);
      if (!record.account_id) continue;
      // Lo contrario de lo que hizo la cancelación. Los registros antiguos no lo guardaban: se deduce del tipo, como entonces
      const change = record.balance_change !== undefined ? -record.balance_change
        : record.type === 'ingreso' ? money(record) : -money(record);
      if ((await addToAccountBalance(supabase, record.account_id, change)) === null) failed++;
    }

    if (deposit > 0) await restoreDeposit(entry.bookingId, deposit).catch((e) => {
      console.error(`[restore-cancelled] No se pudo restaurar el anticipo de ${entry.bookingId}:`, e);
      failed++;
    });
  }

  return NextResponse.json({ restored, failed });
}

/** Al cancelar el anticipo se puso a 0 (en Beds24 o en la reserva local): se vuelve a anotar */
async function restoreDeposit(id: string, deposit: number) {
  if (/^\d{1,6}$/.test(id)) {
    const { error } = await supabase.from('local_reservas').update({ deposit }).eq('id', Number(id));
    if (error) throw error;
    return;
  }
  const res = await fetch('https://api.beds24.com/v2/bookings', {
    method: 'POST',
    headers: { token: await getBeds24Token(), 'Content-Type': 'application/json' },
    body: JSON.stringify([{ id: Number(id), deposit }]),
  });
  if (!res.ok) throw new Error(`Beds24 ${res.status}`);
  const { error } = await supabase.from('beds24_reservations').update({ deposit }).eq('id', id);
  if (error) throw error;
}
