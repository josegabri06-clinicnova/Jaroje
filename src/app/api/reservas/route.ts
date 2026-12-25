import { NextResponse } from 'next/server';
import { newReservationsFloorErrors, editedReservationsFloorError } from '@/lib/reservation-floor-guard';
import { floorOverrideOrReject } from '@/lib/price-pin-server';
import { roomConflicts, createRoomConflicts, reviewEdit } from '@/lib/room-availability-server';
import { isBeforeHotelToday, PAST_DATE_MESSAGE } from '@/lib/hotel-date';
import { withPhoneChangeResend } from '@/lib/resend-last-template';
import { isBelowFloorError } from '@/lib/price-floors';
import { CHANNEL_COLLECT_OTAS, keepsOtaPrice, normalizeChannel, WALK_IN_CHANNEL } from '@/lib/channels';
import { getSessionFromRequest } from '@/lib/session';
import { airbnbFigures, bookingPriceExcludesTax } from '@/lib/analytics-metrics';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { isTestGuest } from '@/lib/cancellation-policy';
import { getBeds24Bookings, getBeds24Token, getOtaRoom500Bookings, clearBeds24Cache, areBookingsInSameGroup, syncBeds24BookingLocal, anticipoPaymentItem, groupPaidTotal, hasAppAnticipo, depositsInGroupTotal, depositAfterPayment, cleanGuestEmail } from '@/lib/beds24';
import { parseGroupDeposit, registerGroupDeposit } from '@/lib/group-deposit';
import { beds24FetchTracked } from '@/lib/beds24-credits';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { deleteCancelledReservationFinances, moveBookingFinances } from '@/lib/finances';
import { OTA_MULTIPLIERS } from '@/lib/ota-multipliers';
import {
  MAX_REACTIVATE_BATCH,
  isSafeReservationId,
  isSafeBeds24Id,
  physicalRoomOfRow,
  isPlatformBooking,
  OTA_REACTIVATION_MESSAGE,
  reactivationBlockedMessage,
  roomOccupiedMessage,
  type ReactivationRoomSlot,
} from '@/lib/reactivation-guard';
import {
  sendTemplate1_SolicitudRecibida,
  sendTemplate3_ReservacionConfirmada,
  sendTemplate4_DisponibilidadLiberada,
  detectLanguageFromPhone,
  normalizePhone
} from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

// Mapeo unitId → nombre físico para las habitaciones locales 500-507
const UNIT_TO_ROOM: Record<string, string> = {
  '1': '500', '2': '501', '3': '502', '4': '503',
  '5': '504', '6': '505', '7': '506', '8': '507'
};
// Mapeo unitId → nombre físico para las habitaciones locales 601-607
const UNIT_TO_ROOM_600: Record<string, string> = {
  '1': '601', '2': '602', '3': '603', '4': '604',
  '5': '605', '6': '606', '7': '607'
};
// unitIds disponibles para auto-asignación OTA (501-507 = unitId 2-8)
const OTA_ASSIGNABLE_UNITS = ['2', '3', '4', '5', '6', '7', '8'];

// --- Auxiliares para repartir el cargo de huéspedes extra en la factura de Beds24 ---
// Reserva de un canal con precio fijo (el precio lo pone el canal, no se reparte)
const isOtaSource = (b: any) =>
  ['airbnb', 'booking', 'expedia', 'google', 'vrbo'].some(ch =>
    `${b?.referer || ''} ${b?.source || ''} ${b?.apiSource || ''} ${b?.apiReference || ''} ${b?.channel || ''}`.toLowerCase().includes(ch));
// Reserva de Airbnb/Booking/Expedia sin cambio de fechas: conserva el precio vendido en la OTA, aunque la pantalla mande otro
// (check-in, edición o cambio de habitación). Así no se reescriben ni el precio ni la factura en Beds24.
const mustKeepOtaPrice = (b: Record<string, unknown> | null | undefined, checkIn?: string, checkOut?: string) =>
  !!b
  && keepsOtaPrice(`${b.referer || ''} ${b.source || ''} ${b.apiSource || ''} ${b.apiReference || ''} ${b.channel || ''}`)
  && !(checkIn && checkIn !== b.arrival) && !(checkOut && checkOut !== b.departure);
// Total de una línea de factura de Beds24
const invoiceLineTotal = (item: any) =>
  item.lineTotal !== undefined ? Number(item.lineTotal) : Number(item.qty || 1) * Number(item.price !== undefined ? item.price : (item.amount || 0));
const nightsBetween = (arrival: string, departure: string) =>
  Math.round((new Date(departure + 'T12:00:00').getTime() - new Date(arrival + 'T12:00:00').getTime()) / 86400000);
async function loadCapacitySettings(): Promise<any> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', 'capacity_settings').maybeSingle();
    if (data?.value) return typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
  } catch (e) {
    console.warn('[Reservas] No se pudo cargar capacity_settings:', e);
  }
  return null;
}

/**
 * Lo que de verdad ha pagado el huésped de una reserva de Expedia está en Payments de Beds24, y puede cambiar sin que la aplicación se
 * entere al instante (paga en el portal, en el check-in, o recepción anota un pago en Beds24). Para el check-in se pide a Beds24 ESA
 * reserva y se guarda en Supabase antes de calcular el saldo. Solo Expedia (una llamada por reserva); Airbnb y Booking vienen pagadas y las
 * reservas directas anotan sus pagos a través de la aplicación. Si Beds24 no responde, se sigue con lo que hay en Supabase.
 */
async function refreshExpediaFromBeds24(ids: string[]): Promise<void> {
  try {
    const real = ids.filter(id => /^\d{7,}$/.test(id)); // las locales (500 y 600) tienen ids cortos y no están en Beds24
    if (real.length === 0) return;
    const { data: rows } = await supabase.from('beds24_reservations').select('id, channel').in('id', real);
    const expediaIds = (rows || []).filter((r: any) => String(r.channel || '').toLowerCase().includes('expedia')).map((r: any) => String(r.id));
    if (expediaIds.length === 0) return;
    const token = await getBeds24Token();
    for (const id of expediaIds) {
      const res = await beds24FetchTracked('checkin:expedia', 'reserva-id', `https://api.beds24.com/v2/bookings?id=${id}&includeInvoiceItems=true`, {
        headers: { token },
        cache: 'no-store'
      });
      if (!res.ok) { console.warn(`[Reservas GET live] Beds24 respondió ${res.status} para la reserva ${id}; se usa lo guardado.`); continue; }
      const json = await res.json().catch(() => null);
      const b = json?.data?.[0];
      // Una cancelada no se sincroniza aquí (la cancelación y sus avisos los gestiona el webhook)
      if (!b || String(b.status) === '0' || b.status === 'cancelled') continue;
      await syncBeds24BookingLocal(b);
    }
  } catch (e) {
    console.warn('[Reservas GET live] No se pudo refrescar desde Beds24; se usa lo guardado:', e);
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    // ?vista=finanzas: con canceladas, pero devuelve solo lo que Finanzas usa (ver el final)
    const financeView = searchParams.get('vista') === 'finanzas';
    const includeCancelled = financeView || searchParams.get('includeCancelled') === 'true';
    const bypassCache = searchParams.get('bypassCache') === 'true';
    // ?ids=...&live=true (check-in): antes de calcular, se refrescan desde Beds24 las reservas de Expedia pedidas (máx. 5)
    if (searchParams.get('ids') && searchParams.get('live') === 'true') {
      await refreshExpediaFromBeds24(searchParams.get('ids')!.split(',').map(x => x.trim()).filter(Boolean).slice(0, 5));
    }

    if (bypassCache) {
      console.log("[Reservas GET] bypassCache detectado. Forzando recarga de Beds24 y sincronización con Supabase...");
      try {
        // Sin todo el histórico de canceladas (costaba más del doble de créditos): basta con las modificadas en el último mes, que es
        // lo que ya trae el listado del cron. La respuesta sale de la copia de Supabase, así que las antiguas siguen apareciendo.
        await getBeds24Bookings(true, false, true, 'panel:reservas');
      } catch (err) {
        console.error("Error al forzar getBeds24Bookings en GET:", err);
      }
    }

    // ?completedDays=30 (pestaña "Completadas"): amplía hacia atrás las salidas que se devuelven, como máximo 30 días.
    // Sin el parámetro no cambia nada: 48 h en Beds24 y 24 h en las habitaciones locales.
    const completedDays = Math.min(30, Math.max(0, Math.floor(Number(searchParams.get('completedDays')) || 0)));

    // Se construye de nuevo en cada página
    const beds24Query = () => {
      let query = supabase.from('beds24_reservations').select('*');
      if (!includeCancelled) {
        const formatter = new Intl.DateTimeFormat('fr-CA', {
          timeZone: 'America/Mexico_City',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
        const fortyEightHoursAgoStr = formatter.format(new Date(Date.now() - (completedDays ? completedDays * 24 : 48) * 60 * 60 * 1000));
        const oneMonthAgoIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        // Traer las no canceladas operativas (checkout en últimas 48h, o en los días pedidos, o futuro)
        // y las canceladas del último mes (hasta 30 días)
        query = query.or(`and(status.neq.cancelled,check_out.gte.${fortyEightHoursAgoStr}),and(status.eq.cancelled,updated_at.gte.${oneMonthAgoIso})`);
      }
      // Excluir las categorías virtuales locales (500-507: 685542, 601-607: 685543) para evitar duplicados, ya que se asignan localmente
      return query.neq('room_id', '685542').neq('room_id', '685543').order('id', { ascending: true });
    };
    // Por páginas: una sola consulta devuelve como máximo 1.000 filas y, sin filtro de fechas, faltaban cientos de reservas
    const { data: dbB24Reservations, error: dbB24Error } = await fetchAllRows((from, to) => beds24Query().range(from, to));
    if (dbB24Error) {
      console.error("[Reservas GET] Error al leer beds24_reservations de Supabase:", dbB24Error);
    }

    const mappedBookings = (dbB24Reservations || []).map((b: any) => {
      const meta = (b.invoice_items || []).find((it: any) => it.metaType === 'beds24_commission_info');
      const arrivalDate = b.check_in ? new Date(b.check_in) : null;
      const departureDate = b.check_out ? new Date(b.check_out) : null;
      const nights = (arrivalDate && departureDate)
        ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

      return {
        ...airbnbFigures(b.channel, Number(b.price || 0), Number(b.commission || meta?.commission || 0), b.rate_description || meta?.rateDescription),
        price_without_tax: bookingPriceExcludesTax(b.channel, Number(b.price || 0), b.rate_description || meta?.rateDescription),
        id: b.id,
        masterId: b.master_id || null,
        actualPaid: Number(b.actual_paid || 0),
        rawDeposit: Number(b.deposit || 0),
        check_in: b.check_in,
        check_out: b.check_out,
        arrival: b.check_in,
        departure: b.check_out,
        guest_name: b.guest_name || 'Huésped',
        firstName: b.guest_name || 'Huésped',
        lastName: '',
        guest_phone: b.guest_phone || null,
        phone: b.guest_phone || '',
        mobile: b.guest_phone || '',
        guest_email: cleanGuestEmail(b.guest_email),
        email: cleanGuestEmail(b.guest_email),
        status: b.status,
        source: 'beds24',
        channel: normalizeChannel(b.channel),
        room_name: b.room_name,
        room: b.room || '',
        room_id: Number(b.room_id || 0),
        roomId: Number(b.room_id || 0),
        unit_id: String(b.unit_id || ''),
        unitId: Number(b.unit_id || 0),
        nights: nights,
        price_estimate: Number(b.price || 0),
        price: Number(b.price || 0),
        deposit: Number(b.deposit || 0),
        balance: Number(b.balance || 0),
        notes: b.notes || null,
        comments: b.notes || null,
        num_adult: Number(b.num_adult || 1),
        numAdult: Number(b.num_adult || 1),
        num_child: Number(b.num_child || 0),
        numChild: Number(b.num_child || 0),
        rooms: { name: b.room_name },
        invoiceItems: b.invoice_items || [],
        commission: (b.commission !== undefined && Number(b.commission) > 0)
          ? Number(b.commission)
          : Number(meta?.commission || 0),
        rate_description: b.rate_description || meta?.rateDescription || '',
        rateDescription: b.rate_description || meta?.rateDescription || '',
        last_notice_sent: Boolean(b.last_notice_sent),
        is_acknowledged: Boolean(b.is_acknowledged),
        booking_time: b.created_at || b.check_in || null,
        cancelled_at: b.status === 'cancelled' 
          ? (b.cancelled_at || meta?.cancelTime || b.updated_at || null)
          : null
      };
    });
    
    // Obtener reservas locales de Supabase
    let localBookings: any[] = [];
    let localRawData: any[] = [];
    try {
      let localQuery = supabase.from('local_reservas').select('*');
      if (!includeCancelled) {
        const formatter = new Intl.DateTimeFormat('fr-CA', {
          timeZone: 'America/Mexico_City',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
        const yesterdayStr = formatter.format(new Date(Date.now() - (completedDays || 1) * 24 * 60 * 60 * 1000));
        const oneMonthAgoIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        // Traer las no canceladas que tengan checkout ayer o posterior (activas y completadas recientes < 24h),
        // y además las canceladas de hasta 1 mes (30 días).
        // local_reservas no tiene columna updated_at: las canceladas se acotan por created_at
        localQuery = localQuery.or(`and(status.neq.cancelled,check_out.gte.${yesterdayStr}),and(status.eq.cancelled,created_at.gte.${oneMonthAgoIso})`);
      }
      const { data } = await localQuery;
      
      if (data) {
        localRawData = data;
        localBookings = data.map((b: any) => {
          const arrivalDate = b.check_in ? new Date(b.check_in) : null;
          const departureDate = b.check_out ? new Date(b.check_out) : null;
          const nights = (arrivalDate && departureDate)
            ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
            : 1;

          const is600 = String(b.room_id) === '685543';
          const physicalName = b.unit_id 
            ? (is600 ? (UNIT_TO_ROOM_600[String(b.unit_id)] || String(b.unit_id)) : (UNIT_TO_ROOM[String(b.unit_id)] || String(b.unit_id)))
            : '';
          const roomLabel = is600 ? 'Condominio' : 'Habitación';

          return {
            id: b.id,
            roomId: Number(b.room_id),
            unitId: Number(b.unit_id),
            roomName: `${roomLabel} ${physicalName}`,
            room_name: `${roomLabel} ${physicalName}`,
            room: physicalName || '',
            arrival: b.check_in,
            departure: b.check_out,
            check_in: b.check_in,
            check_out: b.check_out,
            guest_name: b.guest_name,
            firstName: b.guest_name,
            lastName: '',
            status: b.status || 'confirmed',
            price: Number(b.price || 0),
            price_estimate: Number(b.price || 0),
            deposit: Number(b.deposit || 0),
            balance: Number(b.price || 0) - Number(b.deposit || 0),
            phone: b.phone || '',
            mobile: b.phone || '',
            guest_phone: b.phone || '',
            numAdult: Number(b.num_adult || 1),
            numChild: Number(b.num_child || 0),
            num_adult: Number(b.num_adult || 1),
            num_child: Number(b.num_child || 0),
            notes: b.notes || '',
            comments: b.notes || '',
            channel: normalizeChannel(b.channel || 'Walk-in'),
            isLocal: true,
            is_acknowledged: Boolean(b.is_acknowledged),
            last_notice_sent: Boolean(b.last_notice_sent),
            booking_time: b.created_at || b.check_in || null,
            nights,
            cancelled_at: b.status === 'cancelled' ? (b.updated_at || b.created_at || null) : null
          };
        });
      }
    } catch (dbErr) {
      console.error("[Reservas GET] Error reading local_reservas:", dbErr);
    }

    // --- Auto-sync: bookings de Beds24 hab 500 → local rooms ---
    try {
      const otaBookings = getOtaRoom500Bookings();
      if (otaBookings.length > 0) {
        for (const ota of otaBookings) {
          // Verificar si ya existe en local_reservas (por beds24_id en notes, o por nombre+fechas+canal)
          const alreadySynced = localRawData.some(lr => {
            if (lr.notes && lr.notes.includes(`B24:${ota.beds24_id}`)) return true;
            if (lr.guest_name === ota.guest_name && lr.check_in === ota.check_in && lr.check_out === ota.check_out && lr.channel === ota.channel) return true;
            return false;
          });
          if (alreadySynced) continue;

          let targetUnit = ota.unit_id;
          let roomName = UNIT_TO_ROOM[targetUnit] || '500';

          if (ota.isOTA) {
            // Si es OTA, recolocar en una de las locales 501-507 (unit_id 2-8) disponibles para liberar la 500
            const occupiedUnits = localRawData
              .filter(lr => lr.status !== 'cancelled' && lr.check_in < ota.check_out && lr.check_out > ota.check_in)
              .map(lr => String(lr.unit_id));

            const availableUnits = OTA_ASSIGNABLE_UNITS.filter(u => !occupiedUnits.includes(u));
            if (availableUnits.length === 0) {
              console.warn(`[OTA Sync] No hay hab locales 501-507 disponibles para B24:${ota.beds24_id} (${ota.guest_name})`);
              // Como fallback, la dejamos en su unidad original asignada en Beds24
              targetUnit = ota.unit_id;
              roomName = UNIT_TO_ROOM[targetUnit] || '500';
            } else {
              targetUnit = availableUnits[Math.floor(Math.random() * availableUnits.length)];
              roomName = UNIT_TO_ROOM[targetUnit];
            }
          }

          const { data: inserted, error: insertErr } = await supabase
            .from('local_reservas')
            .insert([{
              room_id: '685542',
              unit_id: targetUnit,
              guest_name: ota.guest_name,
              check_in: ota.check_in,
              check_out: ota.check_out,
              price: ota.price,
              deposit: ota.deposit,
              phone: ota.phone,
              num_adult: ota.num_adult,
              num_child: ota.num_child,
              notes: `Beds24 Auto-Sync | ${ota.channel} | B24:${ota.beds24_id}`,
              channel: ota.channel,
              status: 'confirmed'
            }])
            .select()
            .single();

          if (insertErr) {
            console.error(`[Beds24 Sync] Error insertando B24:${ota.beds24_id}:`, insertErr);
          } else {
            console.log(`[Beds24 Sync] ✅ B24:${ota.beds24_id} (${ota.guest_name}) → Hab ${roomName}`);
            const nights = ota.nights || 1;
            localBookings.push({
              id: inserted.id, roomId: 685542, unitId: Number(targetUnit),
              roomName: `Habitación ${roomName}`, room_name: `Habitación ${roomName}`,
              room: roomName || '',
              arrival: ota.check_in, departure: ota.check_out,
              check_in: ota.check_in, check_out: ota.check_out,
              guest_name: ota.guest_name, firstName: ota.guest_name, lastName: '',
              status: 'confirmed', price: ota.price, price_estimate: ota.price,
              deposit: ota.deposit, balance: ota.price - ota.deposit,
              phone: ota.phone, mobile: ota.phone,
              numAdult: ota.num_adult, numChild: ota.num_child,
              notes: `Beds24 Auto-Sync | ${ota.channel} | B24:${ota.beds24_id}`,
              comments: `Beds24 Auto-Sync | ${ota.channel} | B24:${ota.beds24_id}`,
              channel: ota.channel, isLocal: true,
              booking_time: new Date().toISOString(), nights
            });
            // Actualizar localRawData para siguiente iteración
            localRawData.push({
              id: inserted.id, room_id: '685542', unit_id: targetUnit,
              guest_name: ota.guest_name, check_in: ota.check_in, check_out: ota.check_out,
              price: ota.price, deposit: ota.deposit, phone: ota.phone,
              num_adult: ota.num_adult, num_child: ota.num_child,
              notes: `Beds24 Auto-Sync | ${ota.channel} | B24:${ota.beds24_id}`,
              channel: ota.channel, status: 'confirmed'
            });
          }
        }
      }
    } catch (syncErr) {
      console.error("[Beds24 Sync] Error en auto-sync de habitaciones locales:", syncErr);
    }

    // Excluir reservas de Beds24 que ya han sido clonadas o reasignadas localmente
    const reassignedB24Ids = new Set<string>();

    localRawData.forEach(lr => {
      // 1. Por ID explícito en notas
      if (lr.notes) {
        const match = lr.notes.match(/B24:\s*(\d+)/);
        if (match) {
          reassignedB24Ids.add(match[1]);
        }
      }
    });

    const filteredMappedBookings = mappedBookings.filter(b => {
      // Exclusión directa por ID de Beds24
      if (reassignedB24Ids.has(String(b.id))) return false;
      return true;
    });

    const combined = [...filteredMappedBookings, ...localBookings];

    // --- REDISTRIBUCIÓN AUTOMÁTICA DE ANTICIPOS GRUPALES EN TIEMPO REAL ---
    try {
      const groups: any[][] = [];
      const processed = new Set<string>();

      combined.forEach((b: any) => {
        if (b.status === 'cancelled' || processed.has(String(b.id))) return;
        const siblings = combined.filter((o: any) => o.status !== 'cancelled' && areBookingsInSameGroup(b, o));
        if (siblings.length > 0) {
          const allGroup = [b, ...siblings];
          allGroup.forEach(m => processed.add(String(m.id)));
          groups.push(allGroup);
        } else {
          processed.add(String(b.id));
        }
      });

      groups.forEach((group) => {
        if (group.length > 1) {
          // 1. Calcular el total del precio del grupo primero
          const totalPriceInGroup = group.reduce((sum, b) => sum + Number(b.price_estimate || b.price || 0), 0);

          // 2. Calcular el total del depósito del grupo de forma segura
          const totalPaidFromInvoices = group.reduce((sum, b) => sum + (b.actualPaid || 0), 0);
          const depositsInGroup = depositsInGroupTotal(group.map(b => Number(b.rawDeposit || b.deposit || 0)), totalPriceInGroup);
          const isOtaGroup = group.some(b => keepsOtaPrice(b.channel));
          const totalDepositInGroup = Math.min(groupPaidTotal(totalPaidFromInvoices, depositsInGroup, isOtaGroup, group.some(hasAppAnticipo)), totalPriceInGroup);

          // 3. Redistribuir proporcionalmente
          group.forEach((b: any) => {
            const bPrice = Number(b.price_estimate || b.price || 0);
            const prop = totalPriceInGroup > 0 ? (bPrice / totalPriceInGroup) : (1 / group.length);
            b.deposit = Math.round(totalDepositInGroup * prop * 100) / 100;
            b.balance = Math.max(0, bPrice - b.deposit);
          });
        }
      });
    } catch (rebalanceErr) {
      console.error("[Reservas GET] Error en rebalanceo automatico:", rebalanceErr);
    }

    // --- REGLA DE NEGOCIO: SI EL HUÉSPED HIZO CHECK-IN (EN CASA) O CHECK-OUT, EL ADEUDO ES CERO Y EL ANTICIPO ES EL TOTAL ---
    try {
      combined.forEach((b: any) => {
        const isCheckedIn = b.is_checked_in || b.status === 'checked_in' || String(b.status).toLowerCase() === 'checked_in';
        const isCheckedOut = b.is_checked_out || b.status === 'checked_out' || String(b.status).toLowerCase() === 'checked_out';
        const isOta = b.channel && CHANNEL_COLLECT_OTAS.some((c: string) => b.channel.toLowerCase().includes(c));
        if (isCheckedIn || isCheckedOut) {
          const bPrice = Number(b.price_estimate || b.price || 0);
          b.deposit = bPrice;
          b.balance = 0;
        } else if (isOta) {
          // Airbnb/Booking cobran el 100% online por adelantado; saldo en hotel = 0.
          // Airbnb: Payments trae solo el payout (comisión e ISH los retiene Airbnb), así que con un pago registrado el huésped ya pagó todo: anticipo = total.
          // Booking: Payments ya trae el pago completo, se usa tal cual (con tope en el precio).
          const bPrice = Number(b.price_estimate || b.price || 0);
          const paid = Number(b.actualPaid || 0) > 0 ? Number(b.actualPaid) : Number(b.deposit || 0);
          const isAirbnb = String(b.channel || '').toLowerCase().includes('airbnb');
          b.deposit = (isAirbnb && Number(b.actualPaid || 0) > 0 && bPrice > 0) ? bPrice : (bPrice > 0 ? Math.min(bPrice, paid) : paid);
          b.balance = 0;
        }
      });
    } catch (overrideErr) {
      console.error("[Reservas GET] Error al aplicar regla check-in/out:", overrideErr);
    }

    // --- DEBUG LOGGING REMOVED FOR HIGH PERFORMANCE ---

    // ?ids=1,2,3 -> solo esas reservas (máx. 20). Se calcula igual que la lista completa (mismo reparto de anticipos de grupo y mismas reglas),
    // así que sirve para comprobar el saldo actual de una reserva sin traer todas las demás. Sin el parámetro, no cambia nada.
    const idsParam = searchParams.get('ids');
    if (idsParam) {
      const wanted = new Set(idsParam.split(',').map(x => x.trim()).filter(Boolean).slice(0, 20));
      return NextResponse.json({ success: true, data: combined.filter((b: any) => wanted.has(String(b.id))) });
    }

    // Finanzas solo usa Booking, Airbnb y Expedia (sus comisiones) y las reservas de prueba (para no contarlas). Mandarle las ~2.000 con sus
    // facturas acercaba la respuesta al tamaño máximo que admite el servidor. Se filtra al final para que los grupos se calculen igual.
    if (financeView) {
      const data = combined.flatMap((b) => {
        if (isTestGuest(b.guest_name)) return [{ id: b.id, guest_name: b.guest_name }]; // solo hace falta saber cuáles son
        return /booking|airbnb|expedia/i.test(String(b.channel || '')) ? [b] : [];
      });
      return NextResponse.json({ success: true, data });
    }

    return NextResponse.json({ success: true, data: combined });
  } catch (err: any) {
    if (err.message === 'TOKEN_EXPIRED' || err.message === 'REFRESH_TOKEN_EXPIRED') {
      return NextResponse.json({ 
        success: false, 
        error: err.message,
        message: err.message === 'REFRESH_TOKEN_EXPIRED'
          ? 'El refresh token de Beds24 ha caducado. Genera uno nuevo en Beds24 > Marketplace > API.'
          : 'Token de Beds24 caducado o inválido. Intentando renovar automáticamente...'
      }, { status: 401 });
    }
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Crear reserva manual desde la App y enviarla a Beds24
export async function POST(req: Request) {
  try {
    const session = await getSessionFromRequest(req);
    if (session?.role !== 'admin' && session?.role !== 'recepcion') {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 });
    }
    const body = await req.json();
    const { 
      roomId, 
      unitId, 
      checkIn, 
      checkOut, 
      guestName, 
      isBlock = false, 
      deposit,
      phone,
      numAdult,
      numChild,
      notes,
      sendWhatsApp = true,
      portalSettings
    } = body;
    // Vacío o nulo = "sin precio". Sin esto se saltaba el mínimo y la reserva se guardaba en 0
    const price = body.price === null || body.price === '' ? undefined : body.price;
    // Origen elegido en pantalla. Solo se aceptan estos; sin indicar es Directo
    const origin: string = ['Directo', 'WhatsApp', WALK_IN_CHANNEL].includes(body.origin) ? body.origin : 'Directo';
    const isWalkIn = !isBlock && origin === WALK_IN_CHANNEL;

    if (!roomId || !unitId || !checkIn || !checkOut) {
      return NextResponse.json({ error: 'Faltan parámetros: roomId, unitId, checkIn, checkOut' }, { status: 400 });
    }

    if (checkIn >= checkOut) {
      return NextResponse.json({ error: 'La fecha de check-out debe ser posterior a la fecha de check-in' }, { status: 400 });
    }

    const paymentDenied = await rejectInvalidPayments(req, body.newPayment !== undefined ? [body.newPayment] : []);
    if (paymentDenied) return paymentDenied;

    // No se crean reservas ni bloqueos que empiecen en días que ya pasaron (según el día del hotel)
    if (isBeforeHotelToday(checkIn)) {
      return NextResponse.json({ error: PAST_DATE_MESSAGE, code: 'PAST_DATE' }, { status: 400 });
    }

    // Candado anti-sobreventa: la habitación no puede tener otra reserva activa (ni un bloqueo) esas noches. Si no se puede comprobar, no se crea.
    try {
      const taken = await createRoomConflicts({ roomId, unitId, checkIn, checkOut, guestName });
      if (taken.length > 0) {
        return NextResponse.json({
          error: roomOccupiedMessage(taken, isBlock ? 'bloquear' : 'crear la reserva', 'Elige otra habitación disponible o cambia las fechas.'),
          code: 'ROOM_CONFLICT',
          conflicts: taken,
        }, { status: 409 });
      }
    } catch (availabilityErr) {
      console.error('[Reservas POST] No se pudo comprobar la disponibilidad:', availabilityErr);
      return NextResponse.json({ error: 'No se pudo comprobar si la habitación está libre. Inténtalo de nuevo.', code: 'AVAILABILITY_UNKNOWN' }, { status: 503 });
    }

    // Precio mínimo de seguridad: por debajo del mínimo de su estancia solo con el PIN de administrador (los bloqueos no llevan precio)
    let belowFloorAuthorized = false;
    if (!isBlock) {
      const floorErrors = await newReservationsFloorErrors(checkIn, checkOut, [{ roomId, price }]);
      if (floorErrors.length) {
        if (!floorErrors.every(isBelowFloorError)) {
          return NextResponse.json({ error: floorErrors.join(' '), code: 'PRICE_BELOW_FLOOR' }, { status: 400 });
        }
        const rejected = await floorOverrideOrReject(req, `${guestName || 'Reserva nueva'}: ${floorErrors.join(' ')}`);
        if (rejected) return rejected;
        belowFloorAuthorized = true;
      }
    }
    // Habitación gratis autorizada: no hay nada que cobrar, así que nace confirmada y no se le pide anticipo al huésped
    const isCourtesy = belowFloorAuthorized && Number(price) === 0;

    // Normalizar teléfono a formato canónico de dígitos puros para que no se atore ninguna plantilla
    const cleanPhone = phone ? normalizePhone(phone) : '';

    const finalRoomId = Number(roomId);
    const finalUnitId = Number(unitId);

    if (finalRoomId === 685542 || finalRoomId === 685543) {
      // Es local! Guardar en local_reservas de Supabase
      const { data, error } = await supabase
        .from('local_reservas')
        .insert([{
          room_id: roomId.toString(),
          unit_id: unitId.toString(),
          guest_name: guestName || (isBlock ? 'Bloqueo' : 'Reserva Directa'),
          check_in: checkIn,
          check_out: checkOut,
          price: price ? Number(price) : 0,
          deposit: deposit ? Number(deposit) : 0,
          phone: cleanPhone,
          num_adult: numAdult ? Number(numAdult) : 1,
          num_child: numChild ? Number(numChild) : 0,
          notes: notes || '',
          channel: isBlock ? 'Bloqueo' : origin,
          status: isBlock ? 'black' : ((isCourtesy || (Number(price || 0) > 0 ? Number(deposit || 0) >= (Number(price) * 0.5 - 0.01) : Number(deposit || 0) > 0)) ? 'confirmed' : 'request')
        }])
        .select()
        .single();

      if (error) {
        console.error("[Reservas POST] Error inserting local reservation:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      // Guardar ajustes de portal (se inserta siempre para inicializar el idioma)
      try {
        await supabase
          .from('booking_portal_settings')
          .upsert({
            booking_id: String(data.id),
            show_card_payment: portalSettings?.showCardPayment ?? true,
            transfer_account: portalSettings?.transferAccount ?? 'santander',
            language: portalSettings?.language || detectLanguageFromPhone(cleanPhone)
          });
      } catch (dbErr) {
        console.error("Error al guardar portal settings locales:", dbErr);
      }

      // Enviar WhatsApp en segundo plano (reserva local)
      if (!isBlock && cleanPhone && sendWhatsApp) {
        (async () => {
          try {
            const is600 = finalRoomId === 685543;
            const physicalName = unitId 
              ? (is600 ? (UNIT_TO_ROOM_600[String(unitId)] || String(unitId)) : (UNIT_TO_ROOM[String(unitId)] || String(unitId)))
              : '';
            const roomLabel = is600 ? 'Condominio' : 'Habitación';
            const bookingIdStr = String(data.id);
            const bookingForWA = {
              id: bookingIdStr,
              guest_name: data.guest_name,
              phone: cleanPhone,
              room_name: `${roomLabel} ${physicalName}`,
              check_in: data.check_in,
              check_out: data.check_out,
              price: Number(data.price || 0),
              deposit: Number(data.deposit || 0),
              nights: Math.max(1, Math.round((new Date(data.check_out).getTime() - new Date(data.check_in).getTime()) / (1000 * 60 * 60 * 24))),
              num_adult: Number(data.num_adult || 1),
              num_child: Number(data.num_child || 0)
            };

            const isPrepaidOTA = ['airbnb', 'booking', 'vrbo'].some(ota => String(data.channel || '').toLowerCase().includes(ota));
            const isConfirmed = isCourtesy || isPrepaidOTA || Number(bookingForWA.deposit || 0) > 0 || Number((bookingForWA as any).actualPaid || 0) > 0;

            const { data: existingLog } = await supabase
              .from('whatsapp_logs')
              .select('id')
              .eq('reservation_id', bookingIdStr)
              .neq('status', 'failed')
              .in('template_name', ['solicitud_recibida', 'reservacion_confirmada', 'pago_anticipo_recibido'])
              .limit(1);

            if (existingLog && existingLog.length > 0 && !isConfirmed) {
              console.log(`[WA reservas local] Omitiendo solicitud_recibida, ya se envió mensaje inicial a reserva ${bookingIdStr}`);
              return;
            }

            let waRes;
            if (isConfirmed) {
              waRes = await sendTemplate3_ReservacionConfirmada(bookingForWA, false);
              if (waRes?.success) {
                console.log(`[WA reservas local] reservacion_confirmada procesado para reserva ${bookingIdStr}`);
              }
            } else {
              // Si la reserva proviene de Expedia y faltan más de 7 días, posponer la solicitud de anticipo a T-7 vía Cron
              const isExpedia = String(data.channel || '').toLowerCase().includes('expedia');
              if (isExpedia) {
                const todayMexicoStr = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
                const arrivalClean = (data.check_in || '').split('T')[0].split(' ')[0];
                let daysUntilArrival = 0;
                if (arrivalClean) {
                  const arrDate = new Date(`${arrivalClean}T00:00:00Z`);
                  const todayDate = new Date(`${todayMexicoStr}T00:00:00Z`);
                  daysUntilArrival = Math.round((arrDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
                }

                if (daysUntilArrival > 7) {
                  console.log(`[WA reservas local] Reserva Expedia no confirmada ${bookingIdStr} con llegada ${arrivalClean} (${daysUntilArrival} días > 7). Solicitud de anticipo 24h pospuesta a los 7 días previos vía Cron.`);
                  return;
                }
              }

              waRes = await sendTemplate1_SolicitudRecibida(bookingForWA);
              if (waRes?.success) {
                console.log(`[WA reservas local] solicitud_recibida procesado para reserva ${bookingIdStr}`);
              }
            }
          } catch (waErr) {
            console.error("Error en WhatsApp local:", waErr);
          }
        })();
      }

      return NextResponse.json({ 
        success: true, 
        message: "Reserva registrada localmente.", 
        data: { data: [{ id: data.id, success: true }] } 
      });
    }

    const BEDS24_TOKEN = await getBeds24Token();

    // Mapear el roomId y unitId usando getParentMapping para garantizar que enviamos el ID padre
    // que la API de Beds24 acepta, en lugar de IDs de room types individuales.
    const { getParentMapping } = await import('@/lib/beds24');
    const parentMapping = getParentMapping(finalRoomId.toString(), finalUnitId.toString());
    const targetRoomId = Number(parentMapping.roomId);
    const targetUnitId = Number(parentMapping.unitId);

    console.log(`[Reservas POST] Enviando a Beds24: roomId=${targetRoomId} unitId=${targetUnitId} (original: roomId=${finalRoomId} unitId=${finalUnitId})`);

    const bookingPayload = [{
      roomId: targetRoomId,
      unitId: targetUnitId,
      roomQty: 1,
      arrival: checkIn,
      departure: checkOut,
      ...(() => {
        if (isBlock) {
          const rawDesc = guestName ? guestName.trim() : 'Mantenimiento';
          // Si ya empieza con "bloqueo" (caso insensible), no lo duplicamos
          const hasPrefix = /^bloqueo:/i.test(rawDesc);
          const desc = hasPrefix ? rawDesc.substring(8).trim() : rawDesc;
          return {
            firstName: 'BLOQUEO:',
            lastName: desc || 'Mantenimiento'
          };
        }
        const fullName = guestName || 'Reserva Directa';
        const parts = fullName.trim().split(/\s+/);
        return parts.length > 1
          ? { firstName: parts[0], lastName: parts.slice(1).join(' ') }
          : { firstName: fullName.trim(), lastName: '' };
      })(),
      status: isBlock ? "black" : ((isCourtesy || (Number(price || 0) > 0 ? Number(deposit || 0) >= (Number(price) * 0.5 - 0.01) : Number(deposit || 0) > 0)) ? "confirmed" : "request"),
      ...(!isBlock && price !== undefined && price !== null ? { 
        price: Number(price),
        invoiceItems: [
          {
            description: '[ROOMNAME1] | [FIRSTNIGHT] - [LEAVINGDAY]',
            type: 'charge',
            amount: Number(price),
            qty: 1,
            vatRate: 19
          },
          {
            description: 'IVA 16% (Incluido en el precio)',
            type: 'charge',
            amount: 0,
            qty: 1,
            vatRate: 0
          },
          {
            description: 'Tax Hospedaje 3% (Incluido en el precio)',
            type: 'charge',
            amount: 0,
            qty: 1,
            vatRate: 0
          }
        ]
      } : {}),
      ...(!isBlock && deposit !== undefined && deposit !== null ? { deposit: Number(deposit) } : {}),
      ...(!isBlock ? {
        mobile: cleanPhone,
        phone: cleanPhone,
        numAdult: numAdult !== undefined ? Number(numAdult) : 1,
        numChild: numChild !== undefined ? Number(numChild) : 0,
        notes: notes || '',
        comments: notes || ''
      } : {}),
      // Beds24 guarda el origen: así el walk-in sigue siéndolo en cada sincronización
      ...(isWalkIn ? { referer: WALK_IN_CHANNEL } : {}),
      actions: {
        checkAvailability: false,
        assignBooking: true
      }
    }];

    // Anticipo cobrado al crear la reserva: se anota además como pago en Payments de Beds24
    const newPaymentItem = isBlock ? null : anticipoPaymentItem(body.newPayment);
    if (newPaymentItem) {
      const item = bookingPayload[0] as { invoiceItems?: object[] };
      item.invoiceItems = [...(item.invoiceItems || []), newPaymentItem];
    }

    console.log("[Reservas POST] Payload Beds24:", JSON.stringify(bookingPayload, null, 2));

    let beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(bookingPayload)
    });

    if (beds24Response.status === 429) {
      console.warn('[Beds24 POST] Rate limit (429) detectado. Reintentando en 2.5 segundos...');
      await new Promise(res => setTimeout(res, 2500));
      beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
        method: 'POST',
        headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingPayload)
      });
    }

    if (!beds24Response.ok) {
      const errText = await beds24Response.text();
      console.error("[Reservas POST] Error en respuesta Beds24 HTTP:", errText);
      if (beds24Response.status === 429 || errText.includes('Credit limit exceeded')) {
        return NextResponse.json({ 
          error: '⏳ El servidor de Beds24 está temporalmente en su límite de solicitudes por minuto. Por favor, reintenta en 10 segundos.' 
        }, { status: 429 });
      }
      throw new Error(`Beds24 rechazó la reserva: ${errText}`);
    }

    const dataB24 = await beds24Response.json();
    console.log("[Reservas POST] Respuesta Beds24 JSON:", JSON.stringify(dataB24, null, 2));
    
    // Validar errores individuales en el array de respuesta de Beds24 v2 (soporta array directo u objeto con campo data)
    const resultsArray = Array.isArray(dataB24) ? dataB24 : (dataB24 && Array.isArray(dataB24.data) ? dataB24.data : []);
    const firstResult = resultsArray[0];

    if (firstResult && firstResult.success === false) {
      const errorMsg = firstResult.errors 
        ? firstResult.errors.map((e: any) => `${e.field}: ${e.message}`).join(', ')
        : firstResult.message || 'Error individual en Beds24';
      console.error("[Reservas POST] Falló creación en Beds24:", errorMsg);
      return NextResponse.json({ error: `Beds24 rechazó la reserva: ${errorMsg}` }, { status: 400 });
    }

    const bookingId = firstResult
      ? (firstResult.id || firstResult.bookId || firstResult.new?.id || firstResult.new?.bookId || (firstResult.info && firstResult.info[0]?.id))
      : null;

    // Guardar ajustes de portal si se especificaron
    if (portalSettings && bookingId) {
      try {
        await supabase
          .from('booking_portal_settings')
          .upsert({
            booking_id: String(bookingId),
            show_card_payment: portalSettings.showCardPayment ?? true,
            transfer_account: portalSettings.transferAccount ?? 'santander',
            language: portalSettings.language || detectLanguageFromPhone(phone)
          });
      } catch (dbErr) {
        console.error("Error al guardar portal settings Beds24:", dbErr);
      }
    }

    // Enviar WhatsApp en segundo plano para Beds24 (busca en la raíz, en el objeto 'new' o en 'info')
    if (!isBlock && cleanPhone && bookingId && sendWhatsApp) {
      (async () => {
        try {
          const physicalName = unitId ? (UNIT_TO_ROOM[String(unitId)] || String(unitId)) : '';
          const bookingIdStr = String(bookingId);
          const bookingForWA = {
            id: bookingIdStr,
            guest_name: guestName || 'Huésped',
            phone: cleanPhone,
            room_name: `Habitación ${physicalName}`,
            check_in: checkIn,
            check_out: checkOut,
            price: price ? Number(price) : 0,
            deposit: deposit ? Number(deposit) : 0,
            nights: Math.max(1, Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / (1000 * 60 * 60 * 24))),
            num_adult: numAdult ? Number(numAdult) : 1,
            num_child: numChild ? Number(numChild) : 0
          };

          const isPrepaidOTA = ['airbnb', 'booking', 'vrbo'].some(ota => String(body.channel || '').toLowerCase().includes(ota));
          const isConfirmed = isCourtesy || isPrepaidOTA || Number(bookingForWA.deposit || 0) > 0 || Number((bookingForWA as any).actualPaid || 0) > 0;

          const { data: existingLog } = await supabase
            .from('whatsapp_logs')
            .select('id')
            .eq('reservation_id', bookingIdStr)
            .neq('status', 'failed')
            .in('template_name', ['solicitud_recibida', 'reservacion_confirmada', 'pago_anticipo_recibido'])
            .limit(1);

          if (existingLog && existingLog.length > 0 && !isConfirmed) {
            console.log(`[WA reservas B24] Omitiendo solicitud_recibida, ya se envió mensaje inicial a reserva ${bookingIdStr}`);
            return;
          }

          let waRes;
          if (isConfirmed) {
            waRes = await sendTemplate3_ReservacionConfirmada(bookingForWA, false);
            if (waRes?.success) {
              console.log(`[WA reservas B24] reservacion_confirmada procesado para reserva ${bookingIdStr}`);
            }
          } else {
            // Si la reserva proviene de Expedia y faltan más de 7 días, posponer la solicitud de anticipo a T-7 vía Cron
            const isExpedia = String(body.channel || '').toLowerCase().includes('expedia');
            if (isExpedia) {
              const todayMexicoStr = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
              const arrivalClean = (checkIn || '').split('T')[0].split(' ')[0];
              let daysUntilArrival = 0;
              if (arrivalClean) {
                const arrDate = new Date(`${arrivalClean}T00:00:00Z`);
                const todayDate = new Date(`${todayMexicoStr}T00:00:00Z`);
                daysUntilArrival = Math.round((arrDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
              }

              if (daysUntilArrival > 7) {
                console.log(`[WA reservas B24] Reserva Expedia no confirmada ${bookingIdStr} con llegada ${arrivalClean} (${daysUntilArrival} días > 7). Solicitud de anticipo 24h pospuesta a los 7 días previos vía Cron.`);
                return;
              }
            }

            waRes = await sendTemplate1_SolicitudRecibida(bookingForWA);
            if (waRes?.success) {
              console.log(`[WA reservas B24] solicitud_recibida procesado para reserva ${bookingIdStr}`);
            }
          }
        } catch (waErr) {
          console.error("Error en WhatsApp Beds24:", waErr);
        }
      })();
    }

    // Sincronizar de inmediato la reserva recién creada en Supabase (Supabase-First)
    if (bookingId) {
      try {
        console.log(`[Reservas POST] Sincronizando reserva recién creada en Beds24 (${bookingId}) en Supabase...`);
        let freshBooking: any = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const b24FetchRes = await fetch(`https://api.beds24.com/v2/bookings?id=${bookingId}&includeInvoiceItems=true`, {
            method: 'GET',
            headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
            cache: 'no-store'
          });
          if (b24FetchRes.ok) {
            const fetchJson = await b24FetchRes.json();
            if (fetchJson.data?.[0]) {
              freshBooking = fetchJson.data[0];
              break;
            }
          }
          await new Promise(r => setTimeout(r, 600));
        }

        const { syncBeds24BookingLocal } = await import('@/lib/beds24');
        if (freshBooking) {
          await syncBeds24BookingLocal(freshBooking);
        } else {
          // Fallback con los datos del payload para garantizar persistencia inmediata
          const parts = (guestName || 'Reserva Directa').trim().split(/\s+/);
          const fallbackBooking = {
            id: bookingId,
            roomId: targetRoomId,
            unitId: targetUnitId,
            arrival: checkIn,
            departure: checkOut,
            firstName: isBlock ? 'BLOQUEO:' : parts[0],
            lastName: isBlock ? ((guestName || 'Mantenimiento').replace(/^bloqueo:/i, '').trim() || 'Mantenimiento') : parts.slice(1).join(' '),
            phone: phone || '',
            mobile: phone || '',
            price: isBlock ? 0 : (price ? Number(price) : 0),
            deposit: isBlock ? 0 : (deposit ? Number(deposit) : 0),
            status: isBlock ? 'black' : ((isCourtesy || (Number(price || 0) > 0 ? Number(deposit || 0) >= (Number(price) * 0.5 - 0.01) : Number(deposit || 0) > 0)) ? 'confirmed' : 'request'),
            channel: 'direct',
            ...(isWalkIn ? { referer: WALK_IN_CHANNEL } : {}),
            numAdult: isBlock ? 1 : (numAdult ? Number(numAdult) : 1),
            numChild: isBlock ? 0 : (numChild ? Number(numChild) : 0),
            notes: notes || '',
            comments: notes || '',
            bookingTime: new Date().toISOString()
          };
          await syncBeds24BookingLocal(fallbackBooking);
        }
        console.log(`[Reservas POST] ✅ Reserva ${bookingId} sincronizada con éxito en Supabase.`);
      } catch (syncErr) {
        console.error(`[Reservas POST] Error sincronizando reserva creada ${bookingId}:`, syncErr);
      }
    }

    // Invalidar caché tras creación
    clearBeds24Cache();

    return NextResponse.json({ 
      success: true, 
      message: "Reserva registrada en Beds24.", 
      bookingId: bookingId ? String(bookingId) : undefined,
      data: dataB24 
    });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

const platformCancelDenied = (channel: unknown) => NextResponse.json({
  error: `Esta reserva es de ${channel}: se cancela en la aplicación de ${channel}. Al cancelarla allí se actualiza aquí sola.`,
  code: 'OTA_CANCEL'
}, { status: 403 });

/** Al cancelar una habitación de un grupo, sus comprobantes y sus ingresos siguen al anticipo a la habitación que continúa */
async function followDeposit(fromId: string | number, toId: string | number) {
  const { error } = await supabase.from('transfer_receipts').update({ booking_id: String(toId) }).eq('booking_id', String(fromId));
  if (error) console.error(`[Reservas DELETE] No se pudieron pasar los comprobantes de ${fromId} a ${toId}:`, error.message);
  await moveBookingFinances(fromId, toId);
}

// DELETE: Cancelar reserva en Beds24 y liberar checkins en Supabase
export async function DELETE(req: Request) {
  try {
    const session = await getSessionFromRequest(req);
    if (session?.role !== 'admin' && session?.role !== 'recepcion') {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Falta el parámetro id de la reserva' }, { status: 400 });
    }

    // 1. Intentamos buscar si la reserva es local en Supabase
    const { data: localRes } = await supabase
      .from('local_reservas')
      .select('*')
      .eq('id', Number(id))
      .maybeSingle();

    if (localRes) {
      if (isPlatformBooking(localRes.channel, localRes.guest_name)) {
        return platformCancelDenied(localRes.channel);
      }

      // Si es parte de una reserva grupal y tiene depósito, transferir el depósito a la habitación hermana activa
      const currentLocalDeposit = Number(localRes.deposit || 0);
      let depositMoved = false;
      if (currentLocalDeposit > 0) {
        const { data: siblings } = await supabase
          .from('local_reservas')
          .select('*')
          .eq('check_in', localRes.check_in)
          .neq('id', Number(id))
          .neq('status', 'cancelled');

        const activeSiblings = (siblings || []).filter(s => areBookingsInSameGroup(localRes, s));
        if (activeSiblings.length > 0) {
          const targetSibling = activeSiblings[0];
          const newSiblingDeposit = Number(targetSibling.deposit || 0) + currentLocalDeposit;
          await supabase
            .from('local_reservas')
            .update({ deposit: newSiblingDeposit })
            .eq('id', targetSibling.id);

          await followDeposit(id, targetSibling.id);
          depositMoved = true;
        }
      }

      // Es local! Cancelar localmente en Supabase
      const { error: cancelErr } = await supabase
        .from('local_reservas')
        .update({ status: 'cancelled', deposit: 0 })
        .eq('id', Number(id));

      if (cancelErr) {
        console.error("[Reservas DELETE] Error cancelling local reservation:", cancelErr);
        return NextResponse.json({ error: cancelErr.message }, { status: 500 });
      }

      // Revertir y eliminar transacciones en Finanzas de la reserva cancelada (si el anticipo pasó a otra habitación, no se devuelve)
      if (!depositMoved) {
        try {
          await deleteCancelledReservationFinances(id, 'Cancelación manual de reserva local');
        } catch (finErr) {
          console.error("[Reservas DELETE] Error limpiando finanzas de reserva local cancelada:", finErr);
        }
      }

      // Liberar registro de checkin local en Supabase si existía
      await supabase.from('checkins').delete().eq('reservation_id', id.toString());

      // Enviar WhatsApp de disponibilidad liberada
      try {
        await sendTemplate4_DisponibilidadLiberada(localRes);
      } catch (waErr) {
        console.error("[Reservas DELETE] Error sending WhatsApp cancellation for local booking:", waErr);
      }

      return NextResponse.json({ 
        success: true, 
        message: "Reserva local cancelada y liberada.", 
        data: { data: [{ id, success: true }] } 
      });
    }

    const BEDS24_TOKEN = await getBeds24Token();

    // Obtener detalles de la reserva de Beds24 antes de cancelarla
    let bookingForWA: any = null;
    let bookingB24Raw: any = null;
    try {
      // Agregamos un rango de fechas muy amplio para asegurar que encuentre reservas futuras o pasadas por ID
      const b24Res = await fetch(`https://api.beds24.com/v2/bookings?id=${id}&arrivalFrom=2024-01-01&arrivalTo=2035-12-31&includeCancelled=true`, {
        headers: { 'token': BEDS24_TOKEN }
      });
      if (b24Res.ok) {
        const b24Json = await b24Res.json();
        let dataList = b24Json.data || [];

        if (b24Json.success && dataList.length === 0) {
          const b24ResCancel = await fetch(`https://api.beds24.com/v2/bookings?id=${id}&arrivalFrom=2024-01-01&arrivalTo=2035-12-31&status=cancelled`, {
            headers: { 'token': BEDS24_TOKEN }
          });
          if (b24ResCancel.ok) {
            const b24JsonCancel = await b24ResCancel.json();
            if (b24JsonCancel.success && b24JsonCancel.data && b24JsonCancel.data.length > 0) {
              dataList = b24JsonCancel.data;
            }
          }
        }

        if (b24Json.success && dataList.length > 0) {
          const b = dataList[0];
          bookingB24Raw = b;
          bookingForWA = {
            id: id.toString(),
            firstName: b.firstName || '',
            lastName: b.lastName || '',
            guest_name: `${b.firstName || ''} ${b.lastName || ''}`.trim() || b.guestName || 'Huésped',
            phone: b.phone || b.mobile || b.guestPhone || '',
            arrival: b.arrival || null,
            departure: b.departure || null,
            roomId: b.roomId || null,
            unitId: b.unitId || null
          };
        }
      }
    } catch (err) {
      console.error("Error fetching reservation from Beds24 before cancellation:", err);
    }

    if (!bookingForWA) {
      return NextResponse.json({ 
        error: "Beds24 no devolvió los detalles de la reserva. Verifique que el ID de reserva sea correcto." 
      }, { status: 400 });
    }

    // Validar si la reserva proviene de un canal OTA (Airbnb, Booking.com, Expedia)
    const rawChannel = bookingB24Raw ? String(bookingB24Raw.channel || bookingB24Raw.referer || '').toLowerCase() : '';
    const isOTA = ['airbnb', 'booking', 'expedia', 'vrbo'].some(ota => rawChannel.includes(ota));

    // El canal guardado es el que ve el personal ('Google' no es una plataforma aunque el referer diga "booking page").
    // Las de "PAGADO A…/B…" las escribió el personal y sí se cancelan aquí.
    const { data: stored, error: storedErr } = await supabase
      .from('beds24_reservations').select('channel, guest_name').eq('id', String(id)).maybeSingle();
    if (storedErr) {
      return NextResponse.json({ error: 'No se pudo comprobar el canal de la reserva. Inténtalo de nuevo.' }, { status: 503 });
    }
    const channel = stored?.channel ?? bookingB24Raw?.channel;
    if (isPlatformBooking(channel, stored?.guest_name ?? bookingForWA.guest_name)) {
      return platformCancelDenied(channel);
    }

    // Verificar si es parte de una reserva grupal en Beds24 y tiene depósito acumulado
    const currentDeposit = Number(bookingB24Raw?.deposit || 0);
    let targetActiveSibling: any = null;
    let newSiblingDeposit = 0;

    if (bookingB24Raw && currentDeposit > 0) {
      try {
        const resSiblings = await fetch(`https://api.beds24.com/v2/bookings?arrivalFrom=${bookingB24Raw.arrival}&arrivalTo=${bookingB24Raw.arrival}&includeCancelled=false`, {
          headers: { 'token': BEDS24_TOKEN },
          cache: 'no-store'
        });
        if (resSiblings.ok) {
          const jsonSiblings = await resSiblings.json();
          const allArrival = jsonSiblings.data || [];
          const activeSiblings = allArrival.filter((b: any) => {
            if (String(b.id) === String(id)) return false;
            if (String(b.status) === '0' || b.status === 'cancelled') return false;
            return areBookingsInSameGroup(bookingB24Raw, b);
          });
          if (activeSiblings.length > 0) {
            targetActiveSibling = activeSiblings[0];
            newSiblingDeposit = Number(targetActiveSibling.deposit || 0) + currentDeposit;
          }
        }
      } catch (sibErr) {
        console.error("[Reservas DELETE] Error searching for active siblings in Beds24:", sibErr);
      }
    }

    // 1. Cancelar en Beds24 (y transferir depósito a la habitación activa si aplica)
    const updatePayloads: any[] = [];
    if (targetActiveSibling && newSiblingDeposit > 0) {
      updatePayloads.push({
        id: Number(targetActiveSibling.id),
        deposit: newSiblingDeposit
      });
      updatePayloads.push({
        id: Number(id),
        status: 'cancelled',
        deposit: 0
      });
    } else {
      updatePayloads.push({
        id: Number(id),
        status: 'cancelled',
        deposit: 0
      });
    }

    let beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(updatePayloads)
    });

    if (beds24Response.status === 429) {
      console.warn('[Beds24 DELETE] Rate limit (429) detectado. Reintentando en 2.5 segundos...');
      await new Promise(res => setTimeout(res, 2500));
      beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
        method: 'POST',
        headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayloads)
      });
    }

    if (!beds24Response.ok) {
      const errText = await beds24Response.text();
      if (beds24Response.status === 429 || errText.includes('Credit limit exceeded')) {
        return NextResponse.json({ 
          error: '⏳ El servidor de Beds24 está temporalmente en su límite de solicitudes por minuto. Por favor, reintenta en 10 segundos.' 
        }, { status: 429 });
      }
      throw new Error(`Beds24 rechazó la cancelación: ${errText}`);
    }

    const dataB24 = await beds24Response.json();
    // Array directo u objeto con data (Beds24 v2)
    const resultsArray = Array.isArray(dataB24) ? dataB24 : (dataB24 && Array.isArray(dataB24.data) ? dataB24.data : []);

    // Los comprobantes e ingresos solo se mueven con todo confirmado: la cancelación es el segundo resultado de la respuesta
    const depositMoved = Boolean(targetActiveSibling) && newSiblingDeposit > 0
      && resultsArray.every((r: { success?: boolean }) => r?.success !== false);
    if (depositMoved) await followDeposit(id, targetActiveSibling.id);

    // 2. Liberar registro de checkin local en Supabase si existía
    await supabase.from('checkins').delete().eq('reservation_id', id.toString());

    // 3. Si se transfirió depósito a una habitación activa, actualizarlo en Supabase
    if (targetActiveSibling && newSiblingDeposit > 0) {
      const siblingPrice = Number(targetActiveSibling.price || 0);
      const siblingBalance = Math.max(0, siblingPrice - newSiblingDeposit);
      await supabase
        .from('beds24_reservations')
        .update({
          deposit: newSiblingDeposit,
          balance: siblingBalance
        })
        .eq('id', String(targetActiveSibling.id));

      try {
        const { syncBeds24BookingLocal } = await import('@/lib/beds24');
        const updatedSiblingObj = {
          ...targetActiveSibling,
          deposit: newSiblingDeposit
        };
        await syncBeds24BookingLocal(updatedSiblingObj);
      } catch (sibSyncErr) {
        console.error("[Reservas DELETE] Error al sincronizar reserva hermana localmente:", sibSyncErr);
      }
    }

    // Cualquier cambio rechazado cuenta: con traspaso de anticipo, la cancelación no es el primer resultado
    const rejected = resultsArray.find((r: { success?: boolean }) => r?.success === false);
    if (rejected) {
      const errorMsg = rejected.errors 
        ? rejected.errors.map((e: any) => `${e.field}: ${e.message}`).join(', ')
        : rejected.message || 'Error individual al cancelar en Beds24';
      return NextResponse.json({ error: `Beds24 rechazó la cancelación: ${errorMsg}` }, { status: 400 });
    }

    // Enviar WhatsApp de disponibilidad liberada al instante solo para reservas directas/no-OTA
    if (!isOTA && bookingForWA && bookingForWA.phone) {
      try {
        const waRes = await sendTemplate4_DisponibilidadLiberada(bookingForWA, false);
        if (waRes.success) {
          console.log(`[Reservas DELETE] ✅ WhatsApp disponibilidad_liberada enviado al instante para B24:${id}`);
        } else {
          console.error(`[Reservas DELETE] Error al enviar disponibilidad_liberada:`, waRes.error);
        }
      } catch (waErr) {
        console.error("[Reservas DELETE] Error sending WhatsApp cancellation for Beds24 booking:", waErr);
      }
    }

    // Actualizar de inmediato en Supabase local (Supabase-First)
    if (bookingB24Raw) {
      try {
        const { syncBeds24BookingLocal } = await import('@/lib/beds24');
        const b24CancelledObj = {
          ...bookingB24Raw,
          status: '0', // cancelado en Beds24
          deposit: 0
        };
        await syncBeds24BookingLocal(b24CancelledObj);
        console.log(`[Reservas DELETE] ✅ Estado cancelado sincronizado síncronamente en Supabase para B24:${id}`);
      } catch (syncErr) {
        console.error("[Reservas DELETE] Error al sincronizar cancelación local:", syncErr);
      }
    }

    // Revertir y eliminar transacciones en Finanzas de la reserva cancelada en Beds24 (si el anticipo pasó a otra, no se devuelve)
    if (!depositMoved) {
      try {
        await deleteCancelledReservationFinances(id, 'Cancelación manual de reserva Beds24');
      } catch (finErr) {
        console.error("[Reservas DELETE] Error limpiando finanzas de reserva Beds24 cancelada:", finErr);
      }
    }

    // Invalidar caché de Beds24 ya que acabamos de cancelar una reserva
    clearBeds24Cache();

    return NextResponse.json({ success: true, message: "Reserva cancelada en Beds24 y liberada localmente.", data: dataB24 });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** Un cobro solo lo anotan Administrador y Recepción, y con importe y método válidos. Se comprueba antes de escribir nada. */
async function rejectInvalidPayments(req: Request, payments: Parameters<typeof anticipoPaymentItem>[0][]): Promise<NextResponse | null> {
  if (payments.length === 0) return null;
  const role = (await getSessionFromRequest(req))?.role;
  if (role !== 'admin' && role !== 'recepcion') {
    return NextResponse.json({ error: 'No autorizado para registrar cobros.' }, { status: 403 });
  }
  if (payments.some(p => !anticipoPaymentItem(p))) {
    return NextResponse.json({ error: 'Anticipo no válido: revisa el importe y el método de pago.' }, { status: 400 });
  }
  return null;
}

// PUT: Modificar datos de una reserva en Beds24 y en Supabase (habitación, nombre, teléfono, pax, tarifa)
async function updateReservation(req: Request) {
  try {
    const session = await getSessionFromRequest(req);
    if (session?.role !== 'admin' && session?.role !== 'recepcion') {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 });
    }
    const body = await req.json();
    const { id, roomName, guestName, phone, numAdult, numChild, notes, deposit, checkIn, checkOut, portalSettings, preview } = body;
    let { price } = body;
    // Vacío o nulo = "no cambiar el precio" (un número no válido llega como nulo). Sin esto se saltaba el mínimo y quedaba en 0
    if (price === null || price === '') price = undefined;
    if (Array.isArray(body.groupBookings)) {
      for (const m of body.groupBookings) {
        if (m && (m.price === null || m.price === '')) delete m.price;
      }
    }
    const cleanPhoneInput = phone !== undefined ? (phone ? normalizePhone(phone) : '') : undefined;

    if (!id) {
      return NextResponse.json({ error: 'Falta el parámetro id' }, { status: 400 });
    }

    if (checkIn && checkOut && checkIn >= checkOut) {
      return NextResponse.json({ error: 'La fecha de check-out debe ser posterior a la fecha de check-in' }, { status: 400 });
    }

    const requestedPayments = [body, ...(Array.isArray(body.groupBookings) ? body.groupBookings : [])]
      .map((x: { newPayment?: { amount?: unknown; method?: unknown } | null }) => x?.newPayment)
      .filter((p: unknown) => p !== undefined);
    const paymentDenied = await rejectInvalidPayments(req, requestedPayments);
    if (paymentDenied) return paymentDenied;

    // "Registrar anticipo" de un grupo: una sola petición para todas las habitaciones
    if (body.groupDeposit !== undefined) {
      const groupDeposit = parseGroupDeposit(body.groupDeposit);
      if (!groupDeposit) {
        return NextResponse.json({ error: 'Anticipo grupal no válido: revisa los importes y el método de pago.' }, { status: 400 });
      }
      const denied = await rejectInvalidPayments(req, groupDeposit.rooms.filter(r => r.amount > 0).map(r => ({ amount: r.amount, method: groupDeposit.method })));
      if (denied) return denied;
      const result = await registerGroupDeposit(groupDeposit);
      return NextResponse.json(result.body, { status: result.status });
    }

    // Candado anti-sobreventa al reasignar habitación o cambiar/alargar fechas: lo que cambia no puede chocar con otra reserva activa.
    // Solo se comprueba lo que cambia, así que editar notas, huéspedes o teléfono nunca se bloquea.
    if (!preview && body.action !== 'reactivate') {
      const memberIds: string[] = Array.isArray(body.groupBookings) && body.groupBookings.length > 0
        ? body.groupBookings.map((m: { id?: unknown }) => String(m?.id ?? '').trim()).filter(Boolean)
        : [String(id ?? '').trim()].filter(Boolean);
      if (memberIds.length > 0 && (roomName || checkIn || checkOut)) {
        try {
          // Mover la llegada a un día que ya pasó no se permite; editar una estancia que ya empezó, sí
          const { movesCheckIn, conflicts: taken } = await reviewEdit({ ids: memberIds, roomName, checkIn, checkOut });
          if (movesCheckIn && isBeforeHotelToday(checkIn)) {
            return NextResponse.json({ error: PAST_DATE_MESSAGE, code: 'PAST_DATE' }, { status: 400 });
          }
          if (taken.length > 0) {
            return NextResponse.json({
              error: roomOccupiedMessage(taken, roomName ? 'reasignar a esa habitación' : 'cambiar esas fechas', 'Elige otra habitación disponible o libera primero la otra reserva.'),
              code: 'ROOM_CONFLICT',
              conflicts: taken,
            }, { status: 409 });
          }
        } catch (availabilityErr) {
          console.error('[Reservas PUT] No se pudo comprobar la disponibilidad:', availabilityErr);
          return NextResponse.json({ error: 'No se pudo comprobar si la habitación está libre. Inténtalo de nuevo.', code: 'AVAILABILITY_UNKNOWN' }, { status: 503 });
        }
      }
    }

    // Precio mínimo de seguridad: un precio nuevo (de una reserva o de las habitaciones de un grupo) no puede quedar por debajo
    // del mínimo de la estancia. La vista previa no guarda nada, así que no se frena.
    // La edición de grupo guarda aunque venga `preview`, así que esa sí se comprueba
    if (!preview || (Array.isArray(body.groupBookings) && body.groupBookings.length > 0)) {
      const edits = Array.isArray(body.groupBookings) && body.groupBookings.length > 0
        ? body.groupBookings.map((m: { id?: unknown; price?: unknown }) => ({ id: m.id, price: m.price, checkIn, checkOut }))
        : [{ id, price, checkIn, checkOut, roomName }];
      const floorError = await editedReservationsFloorError(edits);
      if (floorError) {
        if (!isBelowFloorError(floorError)) return NextResponse.json({ error: floorError, code: 'PRICE_BELOW_FLOOR' }, { status: 400 });
        const rejected = await floorOverrideOrReject(req, `${guestName || `Reserva ${id}`}: ${floorError}`);
        if (rejected) return rejected;
      }
    }

    if (body.action === 'reactivate') {
      // Ciberseguridad / RBAC estricto en servidor: solo administradores pueden reactivar reservas canceladas
      if (session.role !== 'admin') {
        return NextResponse.json({ error: 'No autorizado. Solo los administradores pueden reactivar reservas.' }, { status: 403 });
      }

      let targetIds: string[] = [];
      if (Array.isArray(body.ids) && body.ids.length > 0) {
        if (body.ids.length > MAX_REACTIVATE_BATCH) {
          return NextResponse.json({ error: `Lote excesivo: máximo ${MAX_REACTIVATE_BATCH} habitaciones por reactivación.` }, { status: 400 });
        }
        targetIds = body.ids.map((i: unknown) => String(i).trim());
      } else if (id) {
        targetIds = [String(id).trim()];
      }

      if (targetIds.length === 0 || !targetIds.every(isSafeReservationId)) {
        return NextResponse.json({ error: 'Identificador de reserva no válido.' }, { status: 400 });
      }

      // Buscar exhaustivamente todas las reservas hermanas del grupo en Supabase/Beds24 para cualquier ID recibido
      const targetSlotsMap = new Map<string, ReactivationRoomSlot>();
      try {
        const expandedIds = new Set<string>(targetIds);
        for (const mainId of targetIds) {
          // 1. Buscar en beds24_reservations
          const { data: mainB24 } = await supabase
            .from('beds24_reservations')
            .select('*')
            .eq('id', mainId)
            .maybeSingle();

          if (mainB24) {
            targetSlotsMap.set(String(mainB24.id), {
              id: String(mainB24.id),
              room: physicalRoomOfRow(mainB24),
              room_name: mainB24.room_name,
              check_in: mainB24.check_in,
              check_out: mainB24.check_out,
              guest_name: mainB24.guest_name,
              status: mainB24.status,
            });
            const masterIdStr = mainB24.master_id ? String(mainB24.master_id).trim() : null;

            // a) Buscar por master_id validado estrictamente numérico (evita inyección en filtro PostgREST)
            if (masterIdStr && isSafeBeds24Id(masterIdStr)) {
              const { data: masterSiblings } = await supabase
                .from('beds24_reservations')
                .select('id, room, unit_id, room_name, check_in, check_out, guest_name, status')
                .or(`master_id.eq.${masterIdStr},id.eq.${masterIdStr}`);
              if (masterSiblings) {
                masterSiblings.forEach((s: any) => {
                  const sId = String(s.id).trim();
                  if (isSafeReservationId(sId)) {
                    expandedIds.add(sId);
                    targetSlotsMap.set(sId, {
                      id: sId,
                      room: physicalRoomOfRow(s),
                      room_name: s.room_name,
                      check_in: s.check_in,
                      check_out: s.check_out,
                      guest_name: s.guest_name,
                      status: s.status,
                    });
                  }
                });
              }
            }

            // b) Buscar donde esta reserva sea el master_id
            if (isSafeBeds24Id(mainId)) {
              const { data: subSiblings } = await supabase
                .from('beds24_reservations')
                .select('id, room, unit_id, room_name, check_in, check_out, guest_name, status')
                .eq('master_id', mainId);
              if (subSiblings) {
                subSiblings.forEach((s: any) => {
                  const sId = String(s.id).trim();
                  if (isSafeReservationId(sId)) {
                    expandedIds.add(sId);
                    targetSlotsMap.set(sId, {
                      id: sId,
                      room: physicalRoomOfRow(s),
                      room_name: s.room_name,
                      check_in: s.check_in,
                      check_out: s.check_out,
                      guest_name: s.guest_name,
                      status: s.status,
                    });
                  }
                });
              }
            }

            // c) Buscar por fechas idénticas y pertenencia al mismo grupo
            if (mainB24.check_in && mainB24.check_out) {
              const { data: siblings } = await supabase
                .from('beds24_reservations')
                .select('*')
                .eq('check_in', mainB24.check_in)
                .eq('check_out', mainB24.check_out)
                .neq('id', mainId);

              if (siblings && siblings.length > 0) {
                siblings.forEach((s: any) => {
                  if (areBookingsInSameGroup(mainB24, s)) {
                    const sId = String(s.id).trim();
                    if (isSafeReservationId(sId)) {
                      expandedIds.add(sId);
                      targetSlotsMap.set(sId, {
                        id: sId,
                        room: physicalRoomOfRow(s),
                        room_name: s.room_name,
                        check_in: s.check_in,
                        check_out: s.check_out,
                        guest_name: s.guest_name,
                        status: s.status,
                      });
                    }
                  }
                });
              }
            }
          }

          // 2. Buscar también en local_reservas por si hay habitaciones locales vinculadas
          const { data: mainLocal } = await supabase
            .from('local_reservas')
            .select('*')
            .eq('id', mainId)
            .maybeSingle();

          if (mainLocal) {
            const locPhysical = String(mainLocal.room_id) === '685543'
              ? (UNIT_TO_ROOM_600[String(mainLocal.unit_id)] || String(mainLocal.unit_id || ''))
              : (UNIT_TO_ROOM[String(mainLocal.unit_id)] || String(mainLocal.unit_id || ''));
            targetSlotsMap.set(String(mainLocal.id), {
              id: String(mainLocal.id),
              room: locPhysical,
              room_name: `Habitación ${locPhysical}`,
              check_in: mainLocal.check_in,
              check_out: mainLocal.check_out,
              guest_name: mainLocal.guest_name,
              status: mainLocal.status,
            });
            if (mainLocal.check_in && mainLocal.check_out) {
              const { data: localSiblings } = await supabase
                .from('local_reservas')
                .select('*')
                .eq('check_in', mainLocal.check_in)
                .eq('check_out', mainLocal.check_out)
                .neq('id', mainId);

              if (localSiblings && localSiblings.length > 0) {
                localSiblings.forEach((s: any) => {
                  if (areBookingsInSameGroup(mainLocal, s)) {
                    const sId = String(s.id).trim();
                    if (isSafeReservationId(sId)) {
                      const sPhys = String(s.room_id) === '685543'
                        ? (UNIT_TO_ROOM_600[String(s.unit_id)] || String(s.unit_id || ''))
                        : (UNIT_TO_ROOM[String(s.unit_id)] || String(s.unit_id || ''));
                      expandedIds.add(sId);
                      targetSlotsMap.set(sId, {
                        id: sId,
                        room: sPhys,
                        room_name: `Habitación ${sPhys}`,
                        check_in: s.check_in,
                        check_out: s.check_out,
                        guest_name: s.guest_name,
                        status: s.status,
                      });
                    }
                  }
                });
              }
            }
          }
        }
        // Un grupo más grande no se reactiva a medias en silencio: se avisa y no se toca nada
        if (expandedIds.size > MAX_REACTIVATE_BATCH) {
          return NextResponse.json({ error: `El grupo tiene ${expandedIds.size} habitaciones: el máximo para reactivar de una vez es ${MAX_REACTIVATE_BATCH}.` }, { status: 400 });
        }
        targetIds = Array.from(expandedIds);
      } catch (groupSearchErr) {
        console.error("[Reservas PUT Reactivate] Error buscando hermanos de grupo:", groupSearchErr);
      }

      // Las reservas de una plataforma no se reactivan. Si no se puede comprobar el canal, no se reactiva nada.
      const localNumericIds = targetIds.filter(t => /^\d+$/.test(t) && t.length < 7).map(Number);
      const [b24Channels, localChannels] = await Promise.all([
        supabase.from('beds24_reservations').select('channel, guest_name').in('id', targetIds),
        localNumericIds.length
          ? supabase.from('local_reservas').select('channel, guest_name').in('id', localNumericIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (b24Channels.error || localChannels.error) {
        return NextResponse.json({ error: 'No se pudo comprobar el canal de la reserva. Inténtalo de nuevo.' }, { status: 503 });
      }
      if ([...(b24Channels.data || []), ...(localChannels.data || [])].some(r => isPlatformBooking(r.channel, r.guest_name))) {
        return NextResponse.json({ error: OTA_REACTIVATION_MESSAGE, code: 'OTA_CANCELLED' }, { status: 409 });
      }

      // 0. Candado anti-sobreventa: NO se reactiva si alguna habitación del grupo ya la ocupa otra reserva mientras estaba cancelada.
      // No hay forma de forzarlo, y si no se puede comprobar tampoco se reactiva (nunca se deja pasar "por si acaso").
      {
        const slots = Array.from(targetSlotsMap.values()).filter(s => s.check_in && s.check_out);
        const unknown = () => NextResponse.json({ error: 'No se pudo comprobar si las habitaciones siguen libres. Inténtalo de nuevo.', code: 'AVAILABILITY_UNKNOWN' }, { status: 503 });
        if (slots.length === 0) return unknown();
        let conflicts;
        try {
          conflicts = await roomConflicts(slots);
        } catch (err) {
          console.error('[Reservas PUT Reactivate] No se pudo comprobar la disponibilidad:', err);
          return unknown();
        }
        if (conflicts.length > 0) {
          return NextResponse.json({ error: reactivationBlockedMessage(conflicts), code: 'ROOM_CONFLICT', conflicts }, { status: 409 });
        }
      }

      // Separar entre locales y Beds24
      const localIds: number[] = [];
      const beds24Ids: number[] = [];

      for (const tId of targetIds) {
        const isLocal = tId.startsWith('loc_') || 
                        tId.startsWith('walkin_') || 
                        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tId) || 
                        tId.length < 7;
        if (isLocal) {
          const num = Number(tId);
          if (Number.isFinite(num) && num > 0) localIds.push(num);
        } else {
          const num = Number(tId);
          if (Number.isFinite(num) && num > 0) beds24Ids.push(num);
        }
      }

      // 1. Reactivar en BD Local
      if (localIds.length > 0) {
        const { error: reactivateErr } = await supabase
          .from('local_reservas')
          .update({ 
            status: 'pending',
            last_notice_sent: false,
            is_acknowledged: false
          })
          .in('id', localIds);

        if (reactivateErr) {
          console.error("[Reservas PUT Reactivate] Error reactivating local reservations:", reactivateErr);
          return NextResponse.json({ error: reactivateErr.message }, { status: 500 });
        }
      }

      // 2. Reactivar en Beds24 en lote (batch)
      if (beds24Ids.length > 0) {
        const BEDS24_TOKEN = await getBeds24Token();
        const reactivatePayloads = beds24Ids.map(bId => ({
          id: Number(bId),
          status: 'request' // Las reservas reactivadas regresan a status 'request' (Pendiente / Nueva)
        }));

        const beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
          method: 'POST',
          headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify(reactivatePayloads)
        });

        if (!beds24Response.ok) {
          const errText = await beds24Response.text();
          return NextResponse.json({ error: `Beds24 rechazó la reactivación: ${errText}` }, { status: 400 });
        }

        const dataB24 = await beds24Response.json();
        const resultsArray = Array.isArray(dataB24) ? dataB24 : (dataB24 && Array.isArray(dataB24.data) ? dataB24.data : []);
        const errors = resultsArray.filter((r: any) => r.success === false);
        if (errors.length > 0 && errors.length === resultsArray.length) {
          return NextResponse.json({ error: `Beds24 rechazó la reactivación del grupo.` }, { status: 400 });
        }

        // Sincronizar de inmediato en Supabase localmente para cada miembro reactivado
        try {
          const { syncBeds24BookingLocal, clearBeds24Cache } = await import('@/lib/beds24');
          clearBeds24Cache();

          for (const bId of beds24Ids) {
            const b24ResFull = await fetch(`https://api.beds24.com/v2/bookings?id=${bId}&arrivalFrom=2024-01-01&arrivalTo=2035-12-31&includeInvoiceItems=true&includeCancelled=true`, {
              headers: { 'token': BEDS24_TOKEN }
            });
            if (b24ResFull.ok) {
              const b24JsonFull = await b24ResFull.json();
              const rawBooking = b24JsonFull.data?.[0];
              if (rawBooking) {
                // Forzar el nuevo estado ya aceptado por Beds24 (evita que un retraso de propagación read-after-write la vuelva a tratar como cancelada)
                rawBooking.status = 'request';
                delete rawBooking.cancelTime;
                await syncBeds24BookingLocal(rawBooking);
              }
            }

            // Restablecer banderas de aviso en beds24_reservations
            await supabase
              .from('beds24_reservations')
              .update({
                status: 'pending',
                last_notice_sent: false,
                is_acknowledged: false,
                updated_at: new Date().toISOString()
              })
              .eq('id', String(bId));
          }
        } catch (syncErr) {
          console.error("[Reservas PUT Reactivate] Error al sincronizar tras reactivación:", syncErr);
        }
      }

      // 3. CRÍTICO: Archivar los logs previos de 'ultimo_aviso' y 'disponibilidad_liberada' del ciclo anterior
      // (sin borrar auditoría) para que el cron de 3 horas NO vuelva a autocancelar la reserva recién reactivada.
      try {
        await Promise.all([
          supabase
            .from('whatsapp_logs')
            .update({ template_name: 'ultimo_aviso_archivado_reactivacion' })
            .in('reservation_id', targetIds)
            .eq('template_name', 'ultimo_aviso'),
          supabase
            .from('whatsapp_logs')
            .update({ template_name: 'disponibilidad_liberada_archivada_reactivacion' })
            .in('reservation_id', targetIds)
            .eq('template_name', 'disponibilidad_liberada'),
          supabase
            .from('ota_messages_log')
            .update({ template_type: 'disponibilidad_liberada_archivada_reactivacion' })
            .in('booking_id', targetIds)
            .eq('template_type', 'disponibilidad_liberada'),
          supabase
            .from('employee_logs')
            .insert([{
              employee_num: 'ADM',
              employee_name: 'Servidor (Reactivación)',
              department: 'admin',
              module: 'recepcion',
              action: 'reserva_reactivada_server',
              room: Array.from(targetSlotsMap.values()).map(s => s.room_name || s.room).filter(Boolean).join(', ') || 'General',
              details: JSON.stringify({
                bookingId: String(id),
                memberIds: targetIds,
              }),
            }]),
        ]);
      } catch (archiveErr) {
        console.error("[Reservas PUT Reactivate] Error archivando logs de ciclo previo:", archiveErr);
      }

      return NextResponse.json({ 
        success: true, 
        count: targetIds.length,
        message: `Se reactivaron con éxito ${targetIds.length} condominio(s) de la reserva.` 
      });
    }

    // Guardar ajustes de portal si vienen en la petición
    if (portalSettings) {
      try {
        const updateObj: any = {
          booking_id: String(id)
        };
        // Cuenta y botón de tarjeta: solo administrador (igual que /api/reservas/portal-settings)
        const isAdmin = (await getSessionFromRequest(req))?.role === 'admin';
        if (isAdmin && portalSettings.showCardPayment !== undefined) updateObj.show_card_payment = portalSettings.showCardPayment;
        if (isAdmin && portalSettings.transferAccount !== undefined) updateObj.transfer_account = portalSettings.transferAccount;
        if (portalSettings.language !== undefined) updateObj.language = portalSettings.language;

        await supabase
          .from('booking_portal_settings')
          .upsert(updateObj);
      } catch (dbErr) {
        console.error("[Reservas PUT] Error al guardar portal settings:", dbErr);
      }
    }

    // 0. Si viene groupBookings (modificación de grupo consolidado), actualizar todos los miembros
    if (Array.isArray(body.groupBookings) && body.groupBookings.length > 0) {
      console.log(`[Reservas PUT Group] Modificando grupo de ${body.groupBookings.length} habitaciones...`);
      const BEDS24_TOKEN = await getBeds24Token();
      const beds24BatchPayload: any[] = [];
      const updatedBeds24Ids: string[] = [];

      // Cargo por huéspedes extra del grupo, con la misma regla que el portal de venta: sobre el TOTAL del grupo (huéspedes -
      // capacidad base de todas las habitaciones), no por habitación. Se calcula aquí, en el servidor, y se reparte en las
      // líneas "Huéspedes adicionales". Solo si la pantalla lo pide (splitExtraGuestCharge), todas las habitaciones son de
      // Beds24 y directas, y las fechas no cambian; si no, se mantiene el comportamiento de siempre.
      const groupPlan = new Map<string, { price: number; extraAmount: number; extraPrice: number; nights: number }>();
      const prefetchedMembers: Record<string, any> = {};
      const keptPriceIds = new Set<string>(); // habitaciones de OTA cuyo precio no se toca
      if (body.splitExtraGuestCharge === true) {
        try {
          const { getGroupExtraGuestFee, allocateGroupExtraFee, getCapacityRules, EXTRA_GUEST_CHARGE_LABEL } = await import('@/lib/beds24');
          let eligible = true;
          for (const m of body.groupBookings) {
            const { data: localMem } = await supabase.from('local_reservas').select('id').eq('id', Number(m.id)).maybeSingle();
            if (localMem || m.price === undefined) { eligible = false; break; }
            const getRes = await fetch(`https://api.beds24.com/v2/bookings?id=${String(m.id)}&includeInvoiceItems=true`, {
              headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
              cache: 'no-store'
            });
            const getJson = await getRes.json().catch(() => null);
            const cur = getJson?.data?.[0];
            if (!cur || isOtaSource(cur) || (checkIn && checkIn !== cur.arrival) || (checkOut && checkOut !== cur.departure)) { eligible = false; break; }
            prefetchedMembers[String(m.id)] = cur;
          }
          if (eligible) {
            const caps = (await loadCapacitySettings()) || undefined;
            const members = body.groupBookings.map((m: any) => {
              const cur = prefetchedMembers[String(m.id)];
              const oldGuests = Number(cur.numAdult || 1) + Number(cur.numChild || 0);
              const newGuests = (m.numAdult !== undefined ? Number(m.numAdult) : Number(cur.numAdult || 1))
                + (m.numChild !== undefined ? Number(m.numChild) : Number(cur.numChild || 0));
              const extraLine = (Array.isArray(cur.invoiceItems) ? cur.invoiceItems : []).find((c: any) =>
                (c.type === 'charge' || !c.type) && (c.description || '').toLowerCase().includes(EXTRA_GUEST_CHARGE_LABEL.toLowerCase())
                && (!(c.bookingId || c.bookId) || String(c.bookingId || c.bookId) === String(m.id)));
              return { m, cur, oldGuests, newGuests, extraAmount: extraLine ? invoiceLineTotal(extraLine) : 0 };
            });
            const nights = nightsBetween(members[0].cur.arrival, members[0].cur.departure);
            const feeInfo = getGroupExtraGuestFee(members.map((x: any) => ({ roomId: x.cur.roomId, oldGuests: x.oldGuests, newGuests: x.newGuests })), nights, caps);
            if (feeInfo && members.every((x: any) => Number.isFinite(Number(x.m.price)))) {
              const allocated = allocateGroupExtraFee(members.map((x: any) => ({
                id: String(x.m.id),
                guestsOverBase: x.newGuests - getCapacityRules(x.cur.roomId, caps).base,
                price: Number(x.m.price),
                extraAmount: x.extraAmount
              })), feeInfo.fee);
              allocated.forEach(a => groupPlan.set(a.id, {
                price: Math.max(0, a.price),
                extraAmount: Math.min(Math.max(0, a.extraAmount), Math.max(0, a.price)),
                extraPrice: feeInfo.extraPrice,
                nights
              }));
              console.log(`[Reservas PUT Group] Extras del grupo: variación ${feeInfo.deltaExtras} huésped(es) = $${feeInfo.fee}`);
            }
          }
        } catch (planErr) {
          console.error('[Reservas PUT Group] No se pudo calcular el cargo por huéspedes extra del grupo; se guarda como siempre:', planErr);
          groupPlan.clear();
        }
      }

      for (const m of body.groupBookings) {
        const mIdStr = String(m.id);
        const mIdNum = Number(m.id);

        // A. Verificar si es reserva local
        const { data: localMem } = await supabase
          .from('local_reservas')
          .select('*')
          .eq('id', mIdNum)
          .maybeSingle();

        if (localMem) {
          const localUpdate: any = {};
          if (guestName) localUpdate.guest_name = guestName;
          if (cleanPhoneInput !== undefined) localUpdate.phone = cleanPhoneInput;
          if (m.numAdult !== undefined) localUpdate.num_adult = Number(m.numAdult);
          if (m.numChild !== undefined) localUpdate.num_child = Number(m.numChild);
          if (m.price !== undefined) localUpdate.price = Number(m.price);
          if (m.deposit !== undefined) localUpdate.deposit = Number(m.deposit);
          if (notes !== undefined) localUpdate.notes = notes;
          if (checkIn) localUpdate.check_in = checkIn;
          if (checkOut) localUpdate.check_out = checkOut;

          await supabase.from('local_reservas').update(localUpdate).eq('id', mIdNum);

          const dbUpdate: any = {};
          if (guestName) dbUpdate.guest_name = guestName;
          if (checkIn) dbUpdate.check_in_date = checkIn;
          if (checkOut) dbUpdate.check_out_date = checkOut;
          if (Object.keys(dbUpdate).length > 0) {
            await supabase.from('checkins').update(dbUpdate).eq('reservation_id', mIdStr);
          }
        } else {
          // B. Es reserva Beds24
          const b24Item: any = {
            id: mIdNum,
            bookId: mIdNum
          };
          if (checkIn) b24Item.arrival = checkIn;
          if (checkOut) b24Item.departure = checkOut;

          if (guestName) {
            const nameParts = guestName.trim().split(/\s+/);
            if (nameParts.length > 1) {
              b24Item.firstName = nameParts[0];
              b24Item.lastName = nameParts.slice(1).join(' ');
            } else {
              b24Item.firstName = guestName.trim();
              b24Item.lastName = '';
            }
          }
          if (cleanPhoneInput !== undefined) {
            b24Item.phone = cleanPhoneInput;
            b24Item.mobile = cleanPhoneInput;
          }
          if (m.numAdult !== undefined) b24Item.numAdult = Number(m.numAdult);
          if (m.numChild !== undefined) b24Item.numChild = Number(m.numChild);
          if (notes !== undefined) b24Item.notes = notes;
          if (m.deposit !== undefined) b24Item.deposit = Number(m.deposit);

          let currentMemBooking: any = prefetchedMembers[mIdStr] || null;
          if (!currentMemBooking) {
            try {
              const getRes = await fetch(`https://api.beds24.com/v2/bookings?id=${mIdStr}&includeInvoiceItems=true`, {
                headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
                cache: 'no-store'
              });
              const getJson = await getRes.json().catch(() => null);
              if (getJson && getJson.data && getJson.data.length > 0) {
                currentMemBooking = getJson.data[0];
              }
            } catch (e) {
              console.error(`[Reservas PUT Group] Error fetching member ${mIdStr}:`, e);
            }
          }

          if (mustKeepOtaPrice(currentMemBooking, checkIn, checkOut)) keptPriceIds.add(mIdStr);

          if (m.price !== undefined && !keptPriceIds.has(mIdStr)) {
            const plan = groupPlan.get(mIdStr);
            const finalPrice = plan ? plan.price : Number(m.price);
            b24Item.price = finalPrice;
            
            const currentItems = (currentMemBooking && Array.isArray(currentMemBooking.invoiceItems))
              ? currentMemBooking.invoiceItems.filter((item: any) => {
                  const itemBookingId = String(item.bookingId || item.bookId || '');
                  return !itemBookingId || itemBookingId === mIdStr;
                })
              : [];
            const charges = currentItems.filter((item: any) => item.type === 'charge' || !item.type);
            const invoiceItemsUpdate: any[] = [];

            // Línea de "Huéspedes adicionales" (la crea el portal de venta): se conserva aparte de la habitación
            const { EXTRA_GUEST_CHARGE_LABEL } = await import('@/lib/beds24');
            const extraGuestLine = charges.find((c: any) => (c.description || '').toLowerCase().includes(EXTRA_GUEST_CHARGE_LABEL.toLowerCase()));
            // Con reparto del grupo, la habitación se queda con su tarifa base y los extras van en su línea aparte
            const extraAmount = plan ? plan.extraAmount : 0;
            const roomAmount = finalPrice - extraAmount;
            const keptExtraLine = extraAmount > 0 ? (extraGuestLine || true) : null;

            let mainRoomCharge = charges.find((c: any) =>
              (c.description || '').includes('[ROOMNAME1]') ||
              (c.description || '').toLowerCase().includes('room charge')
            );
            const ivaCharge = charges.find((c: any) =>
              (c.description || '').toLowerCase().includes('iva')
            );
            const lodgingTaxCharge = charges.find((c: any) =>
              (c.description || '').toLowerCase().includes('hospedaje') ||
              (c.description || '').toLowerCase().includes('tax')
            );

            if (!mainRoomCharge) {
              mainRoomCharge = charges.find((c: any) => c !== ivaCharge && c !== lodgingTaxCharge && c !== extraGuestLine);
            }

            if (mainRoomCharge && mainRoomCharge.id) {
              invoiceItemsUpdate.push({
                id: mainRoomCharge.id,
                description: '[ROOMNAME1] | [FIRSTNIGHT] - [LEAVINGDAY]',
                qty: 1,
                amount: roomAmount,
                vatRate: 19
              });
            } else {
              invoiceItemsUpdate.push({
                description: '[ROOMNAME1] | [FIRSTNIGHT] - [LEAVINGDAY]',
                qty: 1,
                amount: roomAmount,
                vatRate: 19
              });
            }

            if (plan && extraAmount > 0) {
              invoiceItemsUpdate.push({
                ...(extraGuestLine && extraGuestLine.id ? { id: extraGuestLine.id } : { type: 'charge' }),
                description: `${EXTRA_GUEST_CHARGE_LABEL} | Cargo extra (${Math.round(extraAmount / (plan.extraPrice * plan.nights))} pax x $${plan.extraPrice} x ${plan.nights} n.)`,
                qty: 1,
                amount: extraAmount,
                vatRate: 19
              });
            }

            if (ivaCharge && ivaCharge.id) {
              invoiceItemsUpdate.push({
                id: ivaCharge.id,
                description: 'IVA 16% (Incluido en el precio)',
                qty: 1,
                amount: 0,
                vatRate: 0
              });
            }

            if (lodgingTaxCharge && lodgingTaxCharge.id) {
              invoiceItemsUpdate.push({
                id: lodgingTaxCharge.id,
                description: 'Tax Hospedaje 3% (Incluido en el precio)',
                qty: 1,
                amount: 0,
                vatRate: 0
              });
            }

            // Poner en 0 cualquier cargo duplicado previo para limpiar el folio de Beds24
            charges.forEach((c: any) => {
              if (c.id && c !== mainRoomCharge && c !== ivaCharge && c !== lodgingTaxCharge && c !== keptExtraLine) {
                invoiceItemsUpdate.push({
                  id: c.id,
                  amount: 0
                });
              }
            });

            b24Item.invoiceItems = invoiceItemsUpdate;
          }

          if (m.newPayment) b24Item.invoiceItems = [...(b24Item.invoiceItems || []), anticipoPaymentItem(m.newPayment)];

          beds24BatchPayload.push(b24Item);
          updatedBeds24Ids.push(mIdStr);
        }
      }

      // Enviar a Beds24 en lote
      if (beds24BatchPayload.length > 0) {
        let b24Res = await fetch('https://api.beds24.com/v2/bookings', {
          method: 'POST',
          headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify(beds24BatchPayload)
        });

        if (b24Res.status === 429) {
          await new Promise(res => setTimeout(res, 2500));
          b24Res = await fetch('https://api.beds24.com/v2/bookings', {
            method: 'POST',
            headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
            body: JSON.stringify(beds24BatchPayload)
          });
        }

        if (!b24Res.ok) {
          const errText = await b24Res.text();
          console.error("[Reservas PUT Group] Error en respuesta Beds24:", errText);
          throw new Error(`Beds24 rechazó la modificación del grupo: ${errText}`);
        }

        // Beds24 responde HTTP correcto aunque rechace una habitación concreta (success:false dentro de la respuesta)
        const b24GroupBody = await b24Res.json().catch(() => null);
        const b24GroupResults: any[] = Array.isArray(b24GroupBody) ? b24GroupBody : (Array.isArray(b24GroupBody?.data) ? b24GroupBody.data : []);
        const b24GroupFailed = b24GroupResults.filter((r: any) => r && r.success === false);
        if (b24GroupFailed.length > 0) {
          console.error("[Reservas PUT Group] Beds24 rechazó habitaciones del grupo:", JSON.stringify(b24GroupFailed).slice(0, 1500));
          throw new Error(`Beds24 rechazó la modificación de ${b24GroupFailed.length} habitación(es) del grupo: ${b24GroupFailed.map((r: any) => (r.errors || []).map((e: any) => `${e.field || ''} ${e.message || ''}`.trim()).join(', ') || r.message || 'sin detalle').join(' | ')}`);
        }

        // Actualizar Supabase y checkins para cada miembro de Beds24
        for (const bId of updatedBeds24Ids) {
          try {
            const memberObj = body.groupBookings.find((m: any) => String(m.id) === String(bId));
            const dbUpdate: any = {};
            if (guestName) dbUpdate.guest_name = guestName;
            if (checkIn) dbUpdate.check_in_date = checkIn;
            if (checkOut) dbUpdate.check_out_date = checkOut;
            if (Object.keys(dbUpdate).length > 0) {
              await supabase.from('checkins').update(dbUpdate).eq('reservation_id', bId);
            }

            // Actualización inmediata y directa en beds24_reservations
            const b24DirectUpdate: any = { updated_at: new Date().toISOString() };
            // Precio final de la habitación: el calculado con el reparto de extras del grupo, si lo hubo
            const plannedMem = groupPlan.get(String(bId));
            const finalMemPrice = keptPriceIds.has(String(bId)) ? undefined
              : plannedMem ? plannedMem.price : (memberObj?.price !== undefined ? Number(memberObj.price) : undefined);
            if (memberObj?.deposit !== undefined) b24DirectUpdate.deposit = Number(memberObj.deposit);
            if (finalMemPrice !== undefined) b24DirectUpdate.price = finalMemPrice;
            if (memberObj?.deposit !== undefined || finalMemPrice !== undefined) {
              const memP = finalMemPrice;
              const memD = memberObj?.deposit !== undefined ? Number(memberObj.deposit) : undefined;
              if (memP !== undefined && memD !== undefined) {
                b24DirectUpdate.balance = Math.max(0, memP - memD);
              }
            }
            if (notes !== undefined) b24DirectUpdate.notes = notes;
            if (guestName) b24DirectUpdate.guest_name = guestName;
            if (cleanPhoneInput !== undefined) b24DirectUpdate.guest_phone = cleanPhoneInput;
            if (checkIn) b24DirectUpdate.check_in = checkIn;
            if (checkOut) b24DirectUpdate.check_out = checkOut;
            await supabase.from('beds24_reservations').update(b24DirectUpdate).eq('id', bId);

            const b24FetchRes = await fetch(`https://api.beds24.com/v2/bookings?id=${bId}&includeInvoiceItems=true`, {
              method: 'GET',
              headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
              cache: 'no-store'
            });
            if (b24FetchRes.ok) {
              const fetchJson = await b24FetchRes.json();
              const freshBooking = fetchJson.data?.[0];
              if (freshBooking) {
                const { syncBeds24BookingLocal } = await import('@/lib/beds24');
                // Beds24 puede tardar en propagar el teléfono que le acabamos de enviar en este mismo
                // request; si no lo refleja todavía, no pisamos lo que nosotros mismos le pedimos guardar.
                await syncBeds24BookingLocal(freshBooking, cleanPhoneInput !== undefined ? { phone: cleanPhoneInput } : undefined);
              }
            }
          } catch (syncErr) {
            console.error(`[Reservas PUT Group] Error sincronizando miembro ${bId}:`, syncErr);
          }
        }
      }

      clearBeds24Cache();

      return NextResponse.json({
        success: true,
        message: `Grupo de ${body.groupBookings.length} habitaciones actualizado exitosamente.`,
        count: body.groupBookings.length,
        // Precio final de cada habitación cuando se repartió el cargo por huéspedes extra del grupo
        members: Array.from(groupPlan.entries()).map(([id, p]) => ({ id, price: p.price }))
      });
    }

    // 1. Intentamos buscar si la reserva es local en Supabase
    const { data: localRes } = await supabase
      .from('local_reservas')
      .select('*')
      .eq('id', Number(id))
      .maybeSingle();

    if (localRes) {
      if (preview) {
        let localBreakdown: any = null;
        let recalculatedLocalPrice = localRes.price || 0;
        let isSameRoom = true;

        if (roomName) {
          const { getBeds24RoomIdAndUnit, getParentMapping, getDirectStayBreakdown } = await import('@/lib/beds24');
          const currentParent = getParentMapping(localRes.room_id, localRes.unit_id);
          const targetMapping = getBeds24RoomIdAndUnit(roomName);
          if (targetMapping) {
            const targetParent = getParentMapping(targetMapping.roomId, targetMapping.unitId);
            isSameRoom = currentParent.roomId === targetParent.roomId;

            if (!isSameRoom) {
              let rulesList: any[] = [];
              let tempDiscounts: any[] = [];
              let seasonBasePrices: Record<string, any> = {};
              let seasonRanges: any[] = [];
              let capacitySettings: any = null;
              let otaMultipliers = { ...OTA_MULTIPLIERS };

              try {
                const [{ data: rulesData }, { data: discountRow }, { data: basePricesRow }, { data: seasonRow }, { data: capRow }, { data: otaRow }] = await Promise.all([
                  supabase.from('pricing_rules').select('*'),
                  supabase.from('settings').select('value').eq('key', 'temp_discounts').maybeSingle(),
                  supabase.from('settings').select('value').eq('key', 'season_base_prices').maybeSingle(),
                  supabase.from('settings').select('value').eq('key', 'season_ranges').maybeSingle(),
                  supabase.from('settings').select('value').eq('key', 'capacity_settings').maybeSingle(),
                  supabase.from('settings').select('value').eq('key', 'ota_multipliers').maybeSingle(),
                ]);
                if (rulesData) rulesList = rulesData;
                if (discountRow?.value) tempDiscounts = typeof discountRow.value === 'string' ? JSON.parse(discountRow.value) : discountRow.value;
                if (basePricesRow?.value) seasonBasePrices = typeof basePricesRow.value === 'string' ? JSON.parse(basePricesRow.value) : basePricesRow.value;
                if (seasonRow?.value) seasonRanges = typeof seasonRow.value === 'string' ? JSON.parse(seasonRow.value) : seasonRow.value;
                if (capRow?.value) capacitySettings = typeof capRow.value === 'string' ? JSON.parse(capRow.value) : capRow.value;
                if (otaRow?.value) {
                  const parsedOta = typeof otaRow.value === 'string' ? JSON.parse(otaRow.value) : otaRow.value;
                  if (parsedOta.airbnb) otaMultipliers.airbnb = Number(parsedOta.airbnb);
                  if (parsedOta.booking) otaMultipliers.booking = Number(parsedOta.booking);
                  if (parsedOta.google) otaMultipliers.google = Number(parsedOta.google);
                  if (parsedOta.expedia) otaMultipliers.expedia = Number(parsedOta.expedia);
                }
              } catch (e) {}

              const cleanRoomNum = roomName.replace(/[^0-9]/g, '');
              localBreakdown = getDirectStayBreakdown(
                cleanRoomNum,
                localRes.check_in,
                localRes.check_out,
                rulesList,
                Number(localRes.num_adult || 1),
                Number(localRes.num_child || 0),
                capacitySettings,
                tempDiscounts,
                seasonBasePrices,
                seasonRanges,
                localRes.channel || 'Directo',
                otaMultipliers
              );

              if (localBreakdown && localBreakdown.finalTotal > 0) {
                recalculatedLocalPrice = localBreakdown.finalTotal;
              }
            }
          }
        }

        return NextResponse.json({
          success: true,
          preview: true,
          old_price: localRes.price || 0,
          recalculated_price: recalculatedLocalPrice,
          price_changed: recalculatedLocalPrice !== (localRes.price || 0),
          same_room_type: isSameRoom,
          breakdown: localBreakdown || null
        });
      }
      // Es local! Modificar localmente
      const localUpdate: any = {};
      if (guestName) localUpdate.guest_name = guestName;
      if (cleanPhoneInput !== undefined) localUpdate.phone = cleanPhoneInput;
      if (numAdult !== undefined) localUpdate.num_adult = Number(numAdult);
      if (numChild !== undefined) localUpdate.num_child = Number(numChild);
      if (price !== undefined) localUpdate.price = Number(price);
      if (deposit !== undefined) localUpdate.deposit = Number(deposit);
      if (notes !== undefined) localUpdate.notes = notes;
      if (checkIn) localUpdate.check_in = checkIn;
      if (checkOut) localUpdate.check_out = checkOut;
      
      let displayRoomName = '';
      if (roomName) {
        const { getBeds24RoomIdAndUnit, getRoomMetadata } = await import('@/lib/beds24');
        const mapping = getBeds24RoomIdAndUnit(roomName);
        if (!mapping) {
          return NextResponse.json({ error: `La habitación ${roomName} no es válida.` }, { status: 400 });
        }
        localUpdate.room_id = mapping.roomId;
        localUpdate.unit_id = mapping.unitId;

        const roomData = getRoomMetadata(mapping.roomId, null);
        displayRoomName = roomData?.nombre || `Habitación ${roomName}`;
      }

      const { error: localErr } = await supabase
        .from('local_reservas')
        .update(localUpdate)
        .eq('id', Number(id));

      if (localErr) {
        console.error("[Reservas PUT] Error updating local reservation:", localErr);
        return NextResponse.json({ error: localErr.message }, { status: 500 });
      }

      // Actualizar checkin local si existe
      const dbUpdate: any = {};
      if (displayRoomName) dbUpdate.room = displayRoomName;
      if (guestName) dbUpdate.guest_name = guestName;
      if (checkIn) dbUpdate.check_in_date = checkIn;
      if (checkOut) dbUpdate.check_out_date = checkOut;

      if (Object.keys(dbUpdate).length > 0) {
        await supabase
          .from('checkins')
          .update(dbUpdate)
          .eq('reservation_id', id.toString());
      }

      return NextResponse.json({
        success: true,
        message: "Reserva local actualizada exitosamente.",
        room_name: displayRoomName || undefined,
        data: { data: [{ id, success: true }] }
      });
    }

    const { getBeds24RoomIdAndUnit, getRoomMetadata } = await import('@/lib/beds24');

    const updatePayload: any = {
      id: Number(id),
      bookId: Number(id)
    };

    if (checkIn) {
      updatePayload.arrival = checkIn;
    }
    if (checkOut) {
      updatePayload.departure = checkOut;
    }

    let displayRoomName = '';
    if (roomName) {
      const mapping = getBeds24RoomIdAndUnit(roomName);
      if (!mapping) {
        return NextResponse.json({ error: `La habitación ${roomName} no es una habitación física válida en staySync.` }, { status: 400 });
      }

      // Bloquear reasignación de reservas Beds24 a habitaciones locales (500-507 = 685542, 601-607 = 685543)
      if (mapping.roomId === '685542' || mapping.roomId === '685543') {
        return NextResponse.json({ 
          error: `Las habitaciones locales (500-507 y 601-607) son locales y no están conectadas a Beds24. No se puede reasignar una reserva de Beds24 a una habitación local. Crea la reserva manualmente en la app para estas habitaciones.` 
        }, { status: 400 });
      }

      updatePayload.roomId = Number(mapping.roomId);
      updatePayload.unitId = Number(mapping.unitId);

      const roomData = getRoomMetadata(mapping.roomId, null);
      displayRoomName = roomData?.nombre || `Habitación ${roomName}`;
    }

    if (guestName) {
      // Beds24 usa firstName + lastName separados.
      // Si solo enviamos firstName, el lastName viejo persiste y se concatena.
      // Solución: dividir el nombre y limpiar lastName explícitamente.
      const nameParts = guestName.trim().split(/\s+/);
      if (nameParts.length > 1) {
        updatePayload.firstName = nameParts[0];
        updatePayload.lastName = nameParts.slice(1).join(' ');
      } else {
        updatePayload.firstName = guestName.trim();
        updatePayload.lastName = '';
      }
    }
    if (cleanPhoneInput !== undefined) {
      updatePayload.phone = cleanPhoneInput;
      updatePayload.mobile = cleanPhoneInput;
    }
    if (numAdult !== undefined) {
      updatePayload.numAdult = Number(numAdult);
    }
    if (numChild !== undefined) {
      updatePayload.numChild = Number(numChild);
    }

    const BEDS24_TOKEN = await getBeds24Token();

    // ── Recálculo automático de tarifas al reasignar habitación ──────────────
    // Si solo viene roomName (reasignación pura, sin price explícito), obtenemos la reserva,
    // consultamos las tarifas de la nueva habitación y recalculamos el total.
    let recalculatedPrice: number | undefined = undefined;
    let calculatedBreakdown: any = null;
    let currentBooking: any = null;

    // Siempre obtener la reserva actual si es reasignación O si se está cambiando el precio manualmente
    if (roomName || price !== undefined) {
      try {
        let getRes = await fetch(`https://api.beds24.com/v2/bookings?id=${id}&includeInvoiceItems=true`, {
          headers: { 
            'token': BEDS24_TOKEN,
            'Content-Type': 'application/json'
          },
          cache: 'no-store'
        });
        let getJson = await getRes.json().catch(() => null);

        if (!getJson || !getJson.data || getJson.data.length === 0) {
          console.log(`[Reservas PUT] No se encontró reserva usando id[]=${id}, probando fallback con id=${id}`);
          getRes = await fetch(`https://api.beds24.com/v2/bookings?id=${id}&includeInvoiceItems=true`, {
            headers: { 
              'token': BEDS24_TOKEN,
              'Content-Type': 'application/json'
            },
            cache: 'no-store'
          });
          getJson = await getRes.json().catch(() => null);
        }

        if (getJson && getJson.data && getJson.data.length > 0) {
          currentBooking = getJson.data[0];
          console.log(`[Reservas PUT] Reserva ${id} recuperada exitosamente. Ítems: ${currentBooking.invoiceItems?.length || 0}`);
        } else {
          console.error(`[Reservas PUT] Error: no se pudo recuperar la reserva ${id}. Respuesta:`, getJson);
        }
      } catch (getErr) {
        console.error("[Reservas PUT] Error fetching current booking:", getErr);
      }
    }

    if (price !== undefined && mustKeepOtaPrice(currentBooking, checkIn, checkOut)) {
      console.log(`[Reservas PUT] Reserva OTA ${id} sin cambio de fechas: se mantiene su precio.`);
      price = undefined;
    }

    let roomTypeChanged = false;

    // Recalcular tarifa si hay cambios reales en las fechas o en el tipo de habitación (roomId)
    if (price === undefined && currentBooking) {
      try {
        const arrival = checkIn || currentBooking.arrival;
        const departure = checkOut || currentBooking.departure;
        const newRoomId = updatePayload.roomId ? String(updatePayload.roomId) : (currentBooking.roomId ? String(currentBooking.roomId) : null);
        const newUnitId = updatePayload.unitId ? String(updatePayload.unitId) : (currentBooking.unitId ? String(currentBooking.unitId) : '1');

        const { getParentMapping } = await import('@/lib/beds24');
        const currentParent = getParentMapping(currentBooking.roomId, currentBooking.unitId || '1');
        const newParent = getParentMapping(newRoomId, newUnitId);

        // Detectar si hay cambios reales respecto a los valores actuales
        const arrivalChanged = arrival && arrival !== currentBooking.arrival;
        const departureChanged = departure && departure !== currentBooking.departure;
        roomTypeChanged = String(currentParent.roomId || '').trim() !== String(newParent.roomId || '').trim();

        // Recalcular si cambiaron las fechas O si cambió el tipo de habitación (upgrade/downgrade de categoría)
        if ((arrivalChanged || departureChanged || roomTypeChanged) && arrival && departure && newRoomId) {
          console.log(`[Reservas PUT] Detectado cambio de fechas o categoría de habitación que requiere recálculo. Rango: ${arrival} al ${departure}`);
          
          const isOtaChannel = keepsOtaPrice(`${currentBooking.referer || ''} ${currentBooking.source || ''} ${currentBooking.apiSource || ''} ${currentBooking.apiReference || ''} ${currentBooking.channel || ''}`);
          const oldPrice = currentBooking.price || 0;

          if (isOtaChannel) {
            console.log(`[Reservas PUT] Reserva OTA. Manteniendo tarifa original sin importar cambio de categoría.`);
          } else {
            // Cargar capacitySettings de la base de datos
            let capacitySettings: any = null;
            try {
              const { data: settingsRow } = await supabase
                .from('settings')
                .select('value')
                .eq('key', 'capacity_settings')
                .maybeSingle();
              if (settingsRow && settingsRow.value) {
                capacitySettings = typeof settingsRow.value === 'string' ? JSON.parse(settingsRow.value) : settingsRow.value;
              }
            } catch (csErr) {
              console.warn("[Reservas PUT] No se pudieron cargar capacitySettings:", csErr);
            }

            // Cargar pricing_rules, temp_discounts, season_base_prices y season_ranges de la base de datos
            let rulesList: any[] = [];
            let tempDiscounts: any[] = [];
            let seasonBasePrices: Record<string, any> = {};
            let seasonRanges: any[] = [];

            try {
              const [{ data: rulesData }, { data: discountRow }, { data: basePricesRow }, { data: seasonRow }] = await Promise.all([
                supabase.from('pricing_rules').select('*'),
                supabase.from('settings').select('value').eq('key', 'temp_discounts').maybeSingle(),
                supabase.from('settings').select('value').eq('key', 'season_base_prices').maybeSingle(),
                supabase.from('settings').select('value').eq('key', 'season_ranges').maybeSingle()
              ]);

              if (rulesData) rulesList = rulesData;
              if (discountRow?.value) {
                tempDiscounts = typeof discountRow.value === 'string' ? JSON.parse(discountRow.value) : discountRow.value;
              }
              if (basePricesRow?.value) {
                seasonBasePrices = typeof basePricesRow.value === 'string' ? JSON.parse(basePricesRow.value) : basePricesRow.value;
              }
              if (seasonRow?.value) {
                seasonRanges = typeof seasonRow.value === 'string' ? JSON.parse(seasonRow.value) : seasonRow.value;
              }
            } catch (pricingLoadErr) {
              console.warn("[Reservas PUT] Error cargando reglas o descuentos:", pricingLoadErr);
            }

            const targetRoomString = roomName || currentBooking.room || currentBooking.roomName || '';
            const cleanRoomNum = targetRoomString.replace(/[^0-9]/g, '');
            let numAdults = Number(currentBooking.numAdult || 1);
            let numChildren = Number(currentBooking.numChild || 0);

            // Si la reserva pertenece a un grupo, resolver los huéspedes ajustados de forma proporcional
            // para evitar cobrar recargos de persona extra falsos en habitaciones individuales.
            try {
              const targetName = `${currentBooking.firstName || ''} ${currentBooking.lastName || ''}`.trim().toLowerCase();
              const targetPhone = (currentBooking.phone || currentBooking.mobile || currentBooking.guestPhone || '').trim();

              const resSiblings = await fetch(`https://api.beds24.com/v2/bookings?arrivalFrom=${currentBooking.arrival}&arrivalTo=${currentBooking.arrival}`, {
                headers: { 'token': BEDS24_TOKEN },
                cache: 'no-store'
              });
              const jsonSiblings = await resSiblings.json().catch(() => null);
              const allArrival = jsonSiblings?.data || [];

              const group = allArrival.filter((b: any) => {
                if (b.departure !== currentBooking.departure) return false;
                if (String(b.status) === '0' || b.status === 'cancelled') return false;
                const bName = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
                const bPhone = (b.phone || b.mobile || b.guestPhone || '').trim();
                const sameName = bName && targetName && (bName.includes(targetName) || targetName.includes(bName));
                const samePhone = bPhone && targetPhone && (bPhone.includes(targetPhone) || targetPhone.includes(bPhone));
                return sameName || samePhone;
              });

              if (group.length > 1) {
                // Actualizar la habitación temporalmente en el grupo para usar la capacidad de la habitación destino
                const groupWithNewRoom = group.map((b: any) => {
                  if (String(b.id) === String(id)) {
                    return {
                      ...b,
                      roomName: roomName || b.roomName || b.room || ''
                    };
                  }
                  return b;
                });

                const { detectAndAdjustGroupGuests } = await import('@/lib/beds24');
                const adjustedResult = detectAndAdjustGroupGuests(groupWithNewRoom, capacitySettings);
                const currentAdjusted = adjustedResult.members.find((m: any) => String(m.id) === String(id));
                if (currentAdjusted) {
                  numAdults = currentAdjusted.display_num_adult;
                  numChildren = currentAdjusted.display_num_child;
                  console.log(`[Reservas PUT] Reserva grupal detectada. Distribuidos huéspedes para la habitación ${roomName || currentBooking.roomName}: ${numAdults} adultos, ${numChildren} niños`);
                }
              }
            } catch (groupErr) {
              console.error("[Reservas PUT] Error resolviendo huéspedes grupales:", groupErr);
            }

            calculatedBreakdown = null;
            let otaMultipliers = { ...OTA_MULTIPLIERS };
            try {
              const { data: otaRow } = await supabase
                .from('settings')
                .select('value')
                .eq('key', 'ota_multipliers')
                .maybeSingle();
              if (otaRow && otaRow.value) {
                const parsed = typeof otaRow.value === 'string' ? JSON.parse(otaRow.value) : otaRow.value;
                if (parsed.airbnb) otaMultipliers.airbnb = Number(parsed.airbnb);
                if (parsed.booking) otaMultipliers.booking = Number(parsed.booking);
                if (parsed.google) otaMultipliers.google = Number(parsed.google);
                if (parsed.expedia) otaMultipliers.expedia = Number(parsed.expedia);
              }
            } catch (otaErr) {
              console.warn("[Reservas PUT] No se pudieron cargar ota_multipliers:", otaErr);
            }

            const { getDirectStayBreakdown } = await import('@/lib/beds24');
            calculatedBreakdown = getDirectStayBreakdown(
              cleanRoomNum,
              arrival,
              departure,
              rulesList,
              numAdults,
              numChildren,
              capacitySettings,
              tempDiscounts,
              seasonBasePrices,
              seasonRanges,
              currentBooking.channel || currentBooking.referer || 'Directo',
              otaMultipliers
            );

            const calculatedTotal = calculatedBreakdown ? calculatedBreakdown.totalDirect : 0;
            let finalCalculated = calculatedBreakdown ? calculatedBreakdown.finalTotal : calculatedTotal;

            if (finalCalculated > 0 && finalCalculated !== oldPrice) {
              recalculatedPrice = finalCalculated;
              console.log(`[Reservas PUT] Tarifa recalculada por cambio de categoría usando getDirectStayBreakdown con recargos de canal: $${oldPrice} → $${finalCalculated}`);
            }
          }
        } else {
          console.log(`[Reservas PUT] Reasignación de habitación o sin cambio de fechas. Manteniendo tarifa original.`);
        }
      } catch (rateErr) {
        console.error("[Reservas PUT] Error recalculando tarifas:", rateErr);
      }
    }

    // Si es una petición de vista previa, retornar el precio actual sin marcar cambios
    if (preview) {
      const currentRoomId = currentBooking?.roomId ? String(currentBooking.roomId) : null;
      const newRoomId = updatePayload.roomId ? String(updatePayload.roomId) : currentRoomId;
      
      const { getParentMapping } = await import('@/lib/beds24');
      const currentParent = getParentMapping(currentBooking?.roomId, currentBooking?.unitId || '1');
      const newParent = getParentMapping(newRoomId, updatePayload.unitId || currentBooking?.unitId || '1');
      const roomTypeChanged = currentParent.roomId !== newParent.roomId;

      return NextResponse.json({
        success: true,
        preview: true,
        old_price: currentBooking?.price || 0,
        recalculated_price: recalculatedPrice !== undefined ? recalculatedPrice : (currentBooking?.price || 0),
        price_changed: recalculatedPrice !== undefined && recalculatedPrice !== currentBooking?.price,
        same_room_type: !roomTypeChanged,
        breakdown: calculatedBreakdown || null
      });
    }

    // Determinar el precio final a usar (explícito > recalculado > original)
    // Si no hay recálculo automático y no viene un precio explícito, enviamos el precio actual de la reserva.
    // Esto previene que los servidores de Beds24 recalculen e impongan tarifas por defecto.
    const rawSource = String(`${currentBooking?.referer || ''} ${currentBooking?.source || ''} ${currentBooking?.apiSource || ''} ${currentBooking?.apiReference || ''} ${currentBooking?.channel || ''}`).toLowerCase();
    const isOtaChannel = keepsOtaPrice(rawSource);

    if (isOtaChannel && price === undefined) {
      console.log(`[Reservas PUT] Reserva OTA. Omitiendo actualizaciones de tarifas y facturas para proteger el precio del canal.`);
    } else {
      const finalPrice = price !== undefined 
        ? Number(price) 
        : (recalculatedPrice !== undefined 
            ? recalculatedPrice 
            : (currentBooking ? Number(currentBooking.price) : undefined));

      if (finalPrice !== undefined) {
        updatePayload.price = finalPrice;
        // Actualizar la factura de Beds24 con el precio final (explícito o recalculado)
        const currentItems = (currentBooking && Array.isArray(currentBooking.invoiceItems)) 
          ? currentBooking.invoiceItems.filter((item: any) => {
              const itemBookingId = String(item.bookingId || item.bookId || '');
              return !itemBookingId || itemBookingId === String(id);
            })
          : [];
        const charges = currentItems.filter((item: any) => item.type === 'charge');
        const invoiceItemsUpdate: any[] = [];

        // Línea de "Huéspedes adicionales" (la crea el portal de venta): se conserva aparte de la habitación
        const { splitExtraGuestCharge, EXTRA_GUEST_CHARGE_LABEL } = await import('@/lib/beds24');
        const extraGuestLine = charges.find((c: any) => (c.description || '').toLowerCase().includes(EXTRA_GUEST_CHARGE_LABEL.toLowerCase()));
        let roomAmount = finalPrice;
        let extraSplit: ReturnType<typeof splitExtraGuestCharge> = null;
        // Solo las pantallas que ya suman el recargo al total envían splitExtraGuestCharge (no el check-in ni otras llamadas)
        // Las habitaciones de un grupo (masterId) se reparten a nivel de grupo, no aquí por habitación
        if (body.splitExtraGuestCharge === true && price !== undefined && currentBooking && !isOtaSource(currentBooking) && !currentBooking.masterId
            && (!checkIn || checkIn === currentBooking.arrival) && (!checkOut || checkOut === currentBooking.departure)) {
          const capSettings = await loadCapacitySettings();
          const oldGuests = Number(currentBooking.numAdult || 1) + Number(currentBooking.numChild || 0);
          const newGuests = (numAdult !== undefined ? Number(numAdult) : Number(currentBooking.numAdult || 1))
            + (numChild !== undefined ? Number(numChild) : Number(currentBooking.numChild || 0));
          extraSplit = splitExtraGuestCharge({
            price: finalPrice,
            currentPrice: Number(currentBooking.price),
            existingExtraAmount: extraGuestLine ? invoiceLineTotal(extraGuestLine) : 0,
            oldGuests,
            newGuests,
            roomId: currentBooking.roomId,
            nights: nightsBetween(currentBooking.arrival, currentBooking.departure),
            capacitySettings: capSettings || undefined
          });
          if (extraSplit) roomAmount = extraSplit.roomAmount;
        }

        let mainRoomCharge = charges.find((c: any) =>
          (c.description || '').includes('[ROOMNAME1]') ||
          (c.description || '').toLowerCase().includes('room charge')
        );
        const ivaCharge = charges.find((c: any) =>
          (c.description || '').toLowerCase().includes('iva')
        );
        const lodgingTaxCharge = charges.find((c: any) =>
          (c.description || '').toLowerCase().includes('hospedaje') ||
          (c.description || '').toLowerCase().includes('tax')
        );

        if (!mainRoomCharge) {
          mainRoomCharge = charges.find((c: any) => c !== ivaCharge && c !== lodgingTaxCharge && c !== extraGuestLine);
        }

        // 1. Cargo principal de habitación
        if (mainRoomCharge) {
          invoiceItemsUpdate.push({
            id: mainRoomCharge.id,
            description: '[ROOMNAME1] | [FIRSTNIGHT] - [LEAVINGDAY]',
            qty: 1,
            amount: roomAmount,
            vatRate: 19
          });
        } else {
          invoiceItemsUpdate.push({
            description: '[ROOMNAME1] | [FIRSTNIGHT] - [LEAVINGDAY]',
            qty: 1,
            amount: roomAmount,
            vatRate: 19
          });
        }

        // 1b. Cargo de huéspedes adicionales (línea aparte, como en el portal de venta)
        if (extraSplit && extraSplit.extraAmount > 0) {
          invoiceItemsUpdate.push({
            ...(extraGuestLine && extraGuestLine.id ? { id: extraGuestLine.id } : { type: 'charge' }),
            description: `${EXTRA_GUEST_CHARGE_LABEL} | Cargo extra (${extraSplit.extraGuests} pax x $${extraSplit.extraPrice} x ${nightsBetween(currentBooking.arrival, currentBooking.departure)} n.)`,
            qty: 1,
            amount: extraSplit.extraAmount,
            vatRate: 19
          });
        }

        // 2. IVA 16% (Incluido en el precio)
        if (ivaCharge) {
          invoiceItemsUpdate.push({
            id: ivaCharge.id,
            description: 'IVA 16% (Incluido en el precio)',
            qty: 1,
            amount: 0,
            vatRate: 0
          });
        } else {
          invoiceItemsUpdate.push({
            description: 'IVA 16% (Incluido en el precio)',
            qty: 1,
            amount: 0,
            vatRate: 0
          });
        }

        // 3. Tax Hospedaje 3% (Incluido en el precio)
        if (lodgingTaxCharge) {
          invoiceItemsUpdate.push({
            id: lodgingTaxCharge.id,
            description: 'Tax Hospedaje 3% (Incluido en el precio)',
            qty: 1,
            amount: 0,
            vatRate: 0
          });
        } else {
          invoiceItemsUpdate.push({
            description: 'Tax Hospedaje 3% (Incluido en el precio)',
            qty: 1,
            amount: 0,
            vatRate: 0
          });
        }

        // 4. Cancelar / eliminar cualquier otro cargo extra duplicado
        const handledIds = new Set([
          mainRoomCharge?.id,
          ivaCharge?.id,
          lodgingTaxCharge?.id,
          extraSplit && extraSplit.extraAmount > 0 ? extraGuestLine?.id : undefined
        ].filter(Boolean));

        charges.forEach((c: any) => {
          if (!handledIds.has(c.id)) {
            // En la API V2 de Beds24, para eliminar por completo un item de la factura,
            // se debe enviar únicamente un objeto con su ID, sin ningún otro campo.
            invoiceItemsUpdate.push({
              id: c.id
            });
          }
        });

        updatePayload.invoiceItems = invoiceItemsUpdate;
      }
    }
    if (deposit !== undefined) {
      updatePayload.deposit = Number(deposit);
    }
    // Anticipo registrado desde la app: además del depósito se anota como pago en Payments de Beds24
    const paymentItem = anticipoPaymentItem(body.newPayment);
    if (paymentItem) {
      if (body.addPaymentToDeposit === true) {
        // "Registrar anticipo": el depósito se calcula con lo que hay en Beds24. Lectura aparte a propósito:
        // llenar currentBooking haría que se reescribieran los cargos de la reserva.
        const depRes = await beds24FetchTracked('anticipo:verificar', 'reserva-id', `https://api.beds24.com/v2/bookings?id=${id}&includeInvoiceItems=true`, {
          headers: { 'token': BEDS24_TOKEN },
          cache: 'no-store'
        }, { ids: [String(id)] });
        const depBooking = (await depRes.json().catch(() => null))?.data?.[0];
        if (!depRes.ok || !depBooking || String(depBooking.id) !== String(id)) {
          return NextResponse.json({ error: 'No se pudo consultar la reserva en Beds24. No se ha registrado el anticipo; reinténtalo.' }, { status: 502 });
        }
        updatePayload.deposit = depositAfterPayment(depBooking, paymentItem.amount);
      }
      updatePayload.invoiceItems = [...(updatePayload.invoiceItems || []), paymentItem];
    }
    if (notes !== undefined) {
      updatePayload.notes = notes;
    }

    // 1. Modificar en Beds24
    let beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify([updatePayload])
    });

    if (beds24Response.status === 429) {
      console.warn('[Beds24 PUT] Rate limit (429) detectado. Reintentando en 2.5 segundos...');
      await new Promise(res => setTimeout(res, 2500));
      beds24Response = await fetch('https://api.beds24.com/v2/bookings', {
        method: 'POST',
        headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify([updatePayload])
      });
    }

    if (!beds24Response.ok) {
      const errText = await beds24Response.text();
      if (beds24Response.status === 429 || errText.includes('Credit limit exceeded')) {
        return NextResponse.json({ 
          error: '⏳ El servidor de Beds24 está temporalmente en su límite de solicitudes por minuto. Por favor, reintenta en 10 segundos.' 
        }, { status: 429 });
      }
      throw new Error(`Beds24 rechazó la modificación: ${errText}`);
    }

    // 2. Actualizar registro local de checkin en Supabase si existe
    const dbUpdate: any = {};
    if (displayRoomName) {
      dbUpdate.room = displayRoomName;
    }
    if (guestName) {
      dbUpdate.guest_name = guestName;
    }
    if (checkIn) {
      dbUpdate.check_in_date = checkIn;
    }
    if (checkOut) {
      dbUpdate.check_out_date = checkOut;
    }

    if (Object.keys(dbUpdate).length > 0) {
      await supabase
        .from('checkins')
        .update(dbUpdate)
        .eq('reservation_id', id.toString());
    }

    // 3. Actualización directa e inmediata en beds24_reservations (anti-desfase de caché)
    try {
      const b24DirectUpdate: any = { updated_at: new Date().toISOString() };
      if (updatePayload.deposit !== undefined) b24DirectUpdate.deposit = Number(updatePayload.deposit);
      if (updatePayload.price !== undefined) b24DirectUpdate.price = Number(updatePayload.price);
      if (updatePayload.deposit !== undefined || updatePayload.price !== undefined) {
        const p = updatePayload.price !== undefined ? Number(updatePayload.price) : Number(currentBooking?.price || 0);
        const d = updatePayload.deposit !== undefined ? Number(updatePayload.deposit) : Number(currentBooking?.deposit || 0);
        b24DirectUpdate.balance = Math.max(0, p - d);
      }
      if (notes !== undefined) b24DirectUpdate.notes = notes;
      if (guestName) b24DirectUpdate.guest_name = guestName;
      if (cleanPhoneInput !== undefined) b24DirectUpdate.guest_phone = cleanPhoneInput;
      if (checkIn) b24DirectUpdate.check_in = checkIn;
      if (checkOut) b24DirectUpdate.check_out = checkOut;
      if (displayRoomName) b24DirectUpdate.room_name = displayRoomName;

      await supabase.from('beds24_reservations').update(b24DirectUpdate).eq('id', String(id));
    } catch (directUpErr) {
      console.error("[Reservas PUT] Error actualizando directamente beds24_reservations en Supabase:", directUpErr);
    }

    const dataB24 = await beds24Response.json();

    // Validar errores individuales en el array de respuesta de Beds24 v2
    if (dataB24 && Array.isArray(dataB24.data)) {
      const firstResult = dataB24.data[0];
      if (firstResult && firstResult.success === false) {
        const errorMsg = firstResult.errors 
          ? firstResult.errors.map((e: any) => `${e.field}: ${e.message}`).join(', ')
          : firstResult.message || 'Error individual en Beds24';
        return NextResponse.json({ error: `Beds24 rechazó la actualización: ${errorMsg}` }, { status: 400 });
      }
    }

    // Sincronizar de inmediato la reserva modificada en Supabase (Supabase-First)
    try {
      console.log(`[Reservas PUT] Sincronizando reserva modificada B24:${id} en Supabase...`);
      const { getBeds24Token } = await import('@/lib/beds24');
      const BEDS24_TOKEN = await getBeds24Token();
      const b24FetchRes = await fetch(`https://api.beds24.com/v2/bookings?id=${id}&includeInvoiceItems=true`, {
        method: 'GET',
        headers: { 'token': BEDS24_TOKEN, 'Content-Type': 'application/json' },
        cache: 'no-store'
      });
      if (b24FetchRes.ok) {
        const fetchJson = await b24FetchRes.json();
        const freshBooking = fetchJson.data?.[0];
        if (freshBooking) {
          const { syncBeds24BookingLocal } = await import('@/lib/beds24');
          // Igual que en el PUT de grupo: Beds24 puede no reflejar todavía el teléfono que esta misma
          // petición le acaba de enviar, así que no dejamos que esa lectura prematura lo deshaga.
          await syncBeds24BookingLocal(freshBooking, cleanPhoneInput !== undefined ? { phone: cleanPhoneInput } : undefined);
          console.log(`[Reservas PUT] ✅ Reserva ${id} Sincronizada con éxito en Supabase.`);
        }
      }
    } catch (syncErr) {
      console.error(`[Reservas PUT] Error al sincronizar reserva modificada ${id}:`, syncErr);
    }

    // Invalidar caché tras modificación
    clearBeds24Cache();

    return NextResponse.json({ 
      success: true, 
      message: `Reserva actualizada exitosamente.`, 
      room_name: displayRoomName,
      recalculated_price: recalculatedPrice || undefined,
      old_price: currentBooking?.price || undefined,
      data: dataB24 
    });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// PUT: Modificar una reserva. Si la edición cambia el teléfono, al número nuevo se le envía la última plantilla que ya le tocaba
export async function PUT(req: Request) {
  return withPhoneChangeResend(req, updateReservation);
}
