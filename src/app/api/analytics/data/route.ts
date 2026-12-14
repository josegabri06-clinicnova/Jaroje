import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { airbnbRetainedTaxes, bookingRetainedTaxes, effectiveOtaCommission } from '@/lib/analytics-metrics';
import { isCommissionRecord } from '@/lib/ota-accounts';
import { normalizeChannel, isManualOtaEntry } from '@/lib/channels';
import { getUnitName, cleanGuestEmail } from '@/lib/beds24';
import { isTestGuest } from '@/lib/cancellation-policy';
import { isTestFinance } from '@/lib/finance-ids';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Helper para traer todos los registros de una tabla en Supabase sin límite de 1,000 filas
async function fetchAllRows(tableName: string, selectFields = '*', filterFn?: (q: any) => any) {
  const PAGE_SIZE = 1000;
  let allRows: any[] = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    // Con orden fijo: sin él, al leer por páginas pueden faltar o repetirse filas
    let query = supabase.from(tableName).select(selectFields).order('id').range(from, from + PAGE_SIZE - 1);
    if (filterFn) {
      query = filterFn(query);
    }
    const { data, error } = await query;
    if (error) {
      console.error(`[Analytics Data] Error al consultar tabla ${tableName} (offset ${from}):`, error);
      break;
    }
    if (data && data.length > 0) {
      allRows = allRows.concat(data);
      if (data.length < PAGE_SIZE) {
        hasMore = false;
      } else {
        from += PAGE_SIZE;
      }
    } else {
      hasMore = false;
    }
  }
  return allRows;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const forceSync = searchParams.get('sync') === 'true';

    // 1. Obtener todas las reservas de Beds24 (excluyendo categorías virtuales locales para evitar duplicados)
    const dbB24Reservations = await fetchAllRows('beds24_reservations', '*', (q) => q.neq('room_id', '685542').neq('room_id', '685543'));

    // 2. Obtener todas las reservas locales
    const localReservas = await fetchAllRows('local_reservas', '*');

    // 3. Obtener todos los registros de finanzas
    const finances = await fetchAllRows('finances', '*');
    // Cada movimiento está en la moneda de su cuenta
    const accounts = await fetchAllRows('accounts', 'id, currency, group_type, name');
    type Account = { id: string; currency: string | null; group_type: string | null; name: string | null };
    const accountById = new Map<string, Account>(accounts.map((a: Account) => [a.id, a]));

    // Mapear reservas de Beds24 a formato unificado
    const mappedBeds24 = dbB24Reservations.map((b: any) => {
      const arrivalDate = b.check_in ? new Date(b.check_in + 'T12:00:00') : null;
      const departureDate = b.check_out ? new Date(b.check_out + 'T12:00:00') : null;
      const nights = (arrivalDate && departureDate)
        ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

      const beds24Info = Array.isArray(b.invoice_items) ? b.invoice_items.find((it: any) => it.metaType === 'beds24_commission_info') : null;
      const rawCommission = Number(b.commission || beds24Info?.commission || 0);
      // Las que el personal metió a mano con "PAGADO A…/PAGADO B…" en el nombre son reservas directas en Beds24; la app las trata como
      // Airbnb/Booking solo para los cobros. Aquí se muestra el canal real de Beds24 para que las noches por canal coincidan con sus informes.
      const channel = isManualOtaEntry(b.guest_name) ? 'Directo' : normalizeChannel(b.channel);
      const price = Number(b.price || b.price_estimate || 0);
      const rateDesc = beds24Info?.rateDescription || b.rate_description || '';
      const commissionVal = effectiveOtaCommission(channel, price, rawCommission, rateDesc);

      return {
        id: String(b.id),
        masterId: b.master_id || null,
        actualPaid: Number(b.actual_paid || 0),
        rawDeposit: Number(b.deposit || 0),
        check_in: b.check_in,
        check_out: b.check_out,
        arrival: b.check_in,
        departure: b.check_out,
        guest_name: b.guest_name || 'Huésped',
        guest_phone: b.guest_phone || null,
        guest_email: cleanGuestEmail(b.guest_email),
        status: b.status, // 'confirmed', 'cancelled', 'black', 'pending'
        source: 'beds24',
        channel: channel,
        room_name: b.room_name || '',
        room: b.room || '',
        room_id: Number(b.room_id || 0),
        unit_id: String(b.unit_id || ''),
        nights: nights,
        price_estimate: price,
        price: price,
        deposit: Number(b.deposit || 0),
        balance: Number(b.balance || 0),
        notes: b.notes || null,
        num_adult: Number(b.num_adult || 1),
        num_child: Number(b.num_child || 0),
        commission: commissionVal,
        taxesRetained: airbnbRetainedTaxes(channel, price, commissionVal, beds24Info?.rateDescription)
          + bookingRetainedTaxes(channel, price, rateDesc),
        rate_description: b.rate_description || '',
        invoice_items: b.invoice_items || [],
        created_at: b.created_at || b.check_in || null,
        updated_at: b.updated_at || null
      };
    });

    // Mapear reservas locales a formato unificado
    const mappedLocales = localReservas.map((l: any) => {
      const arrivalDate = l.check_in ? new Date(l.check_in + 'T12:00:00') : null;
      const departureDate = l.check_out ? new Date(l.check_out + 'T12:00:00') : null;
      const nights = (arrivalDate && departureDate)
        ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

      const price = Number(l.price || 0);
      const roomNumber = getUnitName(String(l.room_id || ''), String(l.unit_id || '')) || ''; // 500-507 y 601-607

      return {
        id: String(l.id),
        masterId: null,
        actualPaid: Number(l.deposit || 0),
        rawDeposit: Number(l.deposit || 0),
        check_in: l.check_in,
        check_out: l.check_out,
        arrival: l.check_in,
        departure: l.check_out,
        guest_name: l.guest_name || 'Huésped Local',
        guest_phone: l.phone || l.guest_phone || null,
        guest_email: cleanGuestEmail(l.email || l.guest_email),
        status: l.status || 'confirmed',
        source: 'local',
        channel: normalizeChannel(l.channel),
        room_name: roomNumber ? `Habitación ${roomNumber}` : 'Habitación Local',
        room: roomNumber,
        room_id: 0,
        unit_id: roomNumber,
        nights: nights,
        price_estimate: price,
        price: price,
        deposit: Number(l.deposit || 0),
        balance: Math.max(0, price - Number(l.deposit || 0)),
        notes: l.notes || null,
        num_adult: Number(l.num_adult || 1),
        num_child: Number(l.num_child || 0),
        commission: 0,
        taxesRetained: 0,
        rate_description: 'Reserva Directa Local',
        invoice_items: [],
        created_at: l.created_at || l.check_in || null,
        updated_at: l.updated_at || null
      };
    });

    // Unir todas las reservas eliminando duplicados por ID
    const allReservasMap = new Map<string, any>();
    mappedBeds24.forEach(r => allReservasMap.set(r.id, r));
    mappedLocales.forEach(r => {
      if (!allReservasMap.has(r.id)) {
        allReservasMap.set(r.id, r);
      }
    });

    // Las reservas de prueba no cuentan, ni sus movimientos
    const allReservas = Array.from(allReservasMap.values());
    const testIds = new Set<string>(allReservas.filter((r) => isTestGuest(r.guest_name)).map((r) => String(r.id)));
    const combinedReservas = allReservas.filter((r) => !testIds.has(String(r.id)));
    const realFinances = finances
      .filter((f: any) => !isTestFinance(f.description, testIds))
      .map((f: { account_id: string; description: string | null }) => ({
        ...f,
        currency: accountById.get(f.account_id)?.currency || 'MXN',
        commission_record: isCommissionRecord(f, accountById.get(f.account_id), allReservasMap),
      }));

    return NextResponse.json({
      success: true,
      data: {
        reservas: combinedReservas,
        finances: realFinances,
        summary: {
          totalReservas: combinedReservas.length,
          totalBeds24: mappedBeds24.length,
          totalLocales: mappedLocales.length,
          totalFinances: realFinances.length
        }
      }
    });
  } catch (err: any) {
    console.error("[Analytics Data GET] Error:", err);
    return NextResponse.json({ success: false, error: err.message || String(err) }, { status: 500 });
  }
}
