import { getTestReservationIds } from '@/lib/finances';
import { isTestFinance } from '@/lib/finance-ids';
import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { format } from 'date-fns';
import { authorizeExportRequest } from '@/lib/session';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { hotelToday } from '@/lib/hotel-date';
import { isHeldDeposit } from '@/lib/deposit-confirmation';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    // 1. Control estricto de acceso financiero: Solo Administrador
    const auth = await authorizeExportRequest(req, ['admin']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Se requieren privilegios de administrador para exportar contabilidad.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const timeFilter = searchParams.get('time') || 'todo'; // 'hoy' | 'semana' | 'mes' | 'todo'
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';
    const searchFilter = searchParams.get('search') || '';
    const accountFilter = searchParams.get('account') || 'todo';

    // 1. Obtener los movimientos del libro contable (finances)
    // Por páginas: una sola consulta devuelve como máximo 1.000 filas y dejaría fuera los movimientos más antiguos
    const { data: records, error } = await fetchAllRows((from, to) => supabase
      .from('finances')
      .select('*, accounts(name, currency)')
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to));
    if (error) throw error;
    const testIds = await getTestReservationIds();
    // Un cobro de Expedia no dice «Expedia»: se sabe por la reserva a la que pertenece
    const { data: expediaRows, error: expediaErr } = await fetchAllRows((from, to) => supabase
      .from('beds24_reservations').select('id').ilike('channel', '%expedia%').order('id').range(from, to));
    if (expediaErr) console.error('[finances/export] No se pudieron leer las reservas de Expedia:', expediaErr);
    const expediaIds = new Set<string>((expediaRows || []).map(r => String(r.id)));

    // 2. Filtrar los movimientos por rango de tiempo, por rango de fechas y por búsqueda de texto
    const todayStr = hotelToday();
    const weekAgoStr = hotelToday(-7);
    const filtered = (records || []).filter(r => {
      if (isTestFinance(r.description, testIds)) return false;
      // Depósito por confirmar: todavía no tiene el importe que llegó al banco
      if (isHeldDeposit(r, (r.accounts as { name?: string } | null)?.name, expediaIds)) return false;
      // Filtrar por tiempo (días del hotel: el servidor está en UTC)
      let matchTime = true;
      if (timeFilter !== 'todo') {
        const datePart = (r.date || '').substring(0, 10);
        if (timeFilter === 'hoy') {
          matchTime = datePart === todayStr;
        } else if (timeFilter === 'semana') {
          matchTime = datePart > weekAgoStr;
        } else if (timeFilter === 'mes') {
          matchTime = datePart.slice(0, 7) === todayStr.slice(0, 7);
        }
      }

      // Filtrar por rango de fechas específico
      let matchDateRange = true;
      const datePartRange = (r.date || '').substring(0, 10);
      if (startDate) {
        matchDateRange = matchDateRange && (datePartRange >= startDate);
      }
      if (endDate) {
        matchDateRange = matchDateRange && (datePartRange <= endDate);
      }

      // Filtrar por búsqueda de texto
      let matchSearch = true;
      if (searchFilter.trim()) {
        const query = searchFilter.toLowerCase().trim();
        const desc = String(r.description || '').toLowerCase();
        const cat = String(r.category || '').toLowerCase();
        const amt = String(r.amount || '');
        const accountName = String(r.accounts?.name || '').toLowerCase();
        const dateStr = String(r.date || '');
        const typeStr = String(r.type || '').toLowerCase();

        matchSearch = desc.includes(query) || 
                      cat.includes(query) || 
                      amt.includes(query) || 
                      accountName.includes(query) ||
                      dateStr.includes(query) ||
                      typeStr.includes(query);
      }

      // Filtrar por cuenta
      let matchAccount = true;
      if (accountFilter && accountFilter !== 'todo') {
        matchAccount = r.account_id === accountFilter;
      }

      return matchTime && matchDateRange && matchSearch && matchAccount;
    });

    if (filtered.length === 0) {
      return new Response('No hay datos para exportar.', { status: 204 });
    }

    // 3. Formatear como CSV delimitado por punto y coma (Super compatible con Excel en Español)
    // "Moneda" va al final para no mover las columnas que ya se usaban
    const headers = ["Fecha", "Tipo", "Categoria", "Monto", "Cuenta", "Descripcion", "Moneda"];
    const csvContent = [
      "sep=;", // Le indica a Excel que fuerce la separación por punto y coma
      headers.join(";"),
      ...filtered.map(r => {
        const datePart = (r.date || '').substring(0, 10);
        const rDate = datePart ? new Date(datePart + 'T00:00:00') : new Date(); // Evitar desfasamiento de zona horaria
        const dateStr = format(rDate, 'dd/MM/yyyy');
        const descStr = String(r.description || '').replace(/"/g, '""').replace(/;/g, ' ').replace(/\r?\n|\r/g, ' ');
        const catStr = String(r.category || '').replace(/"/g, '""').replace(/;/g, ' ');
        const accountName = r.accounts?.name || 'Desconocido';
        return [
          dateStr,
          r.type,
          `"${catStr}"`,
          r.amount,
          `"${accountName}"`,
          `"${descStr}"`,
          r.accounts?.currency || 'MXN'
        ].join(";");
      })
    ].join("\n");

    const filename = `Finanzas_Jaroje_${format(new Date(), 'yyyy-MM-dd')}.csv`;

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      }
    });

  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
