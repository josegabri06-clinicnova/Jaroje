import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getSessionFromRequest } from '@/lib/session';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { isTestGuest } from '@/lib/cancellation-policy';
import { monthlyTaxSummary, type TaxRow } from '@/lib/tax-summary';

export const dynamic = 'force-dynamic';

type Row = TaxRow & { id: number | string };

/** Resumen de impuestos de un año. Solo administrador y solo lectura; devuelve totales, nunca datos de huéspedes. */
export async function GET(req: Request) {
  const session = await getSessionFromRequest(req);
  if (session?.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Se requieren privilegios de administrador.' }, { status: 403 });
  }

  const year = Number(new URL(req.url).searchParams.get('year'));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ success: false, error: 'Año no válido.' }, { status: 400 });
  }

  // Solo las estancias que pisan el año
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const [beds24, local] = await Promise.all([
    fetchAllRows<Row>((a, b) => supabase.from('beds24_reservations')
      .select('id, check_in, check_out, status, channel, price, guest_name, invoice_items')
      .neq('room_id', '685542').neq('room_id', '685543') // categorías locales: ya vienen de local_reservas
      .gt('check_out', from).lte('check_in', to).order('id').range(a, b)),
    fetchAllRows<Row>((a, b) => supabase.from('local_reservas')
      .select('id, check_in, check_out, status, channel, price, guest_name')
      .gt('check_out', from).lte('check_in', to).order('id').range(a, b)),
  ]);
  if (beds24.error || local.error) {
    console.error('[finances/taxes] No se pudieron leer las reservas:', beds24.error || local.error);
    return NextResponse.json({ success: false, error: 'No se pudieron leer las reservas.' }, { status: 500 });
  }

  const byId = new Map<string, Row>();
  for (const r of [...(local.data || []), ...(beds24.data || [])]) byId.set(String(r.id), r);
  const rows = [...byId.values()].filter((r) => !isTestGuest(r.guest_name));

  return NextResponse.json(
    { success: true, months: monthlyTaxSummary(rows, year) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
