import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { maskPhone } from '@/lib/log-mask';
import { hotelToday } from '@/lib/hotel-date';

export const dynamic = 'force-dynamic';

// GET — obtener estado de todas las habitaciones
export async function GET() {
  const { data, error } = await supabase
    .from('room_status')
    .select('*')
    .order('room_number');

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, data: data ?? [] });
}

// POST — actualizar estado de una habitación
// body: { room_number, status, updated_by, checkout_reservation_id?, guest_name? }
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { room_number, status, updated_by, checkout_reservation_id, guest_name } = body;

    if (!room_number || !status) {
      return NextResponse.json({ error: 'Faltan room_number y status' }, { status: 400 });
    }

    const validStatuses = ['disponible', 'en_limpieza', 'limpia', 'sucio_checkout', 'limpieza_programada', 'ocupada', 'limpieza_profunda'];
    if (!validStatuses.includes(status)) {
      return NextResponse.json({ error: `Estado inválido. Usa: ${validStatuses.join(', ')}` }, { status: 400 });
    }

    const { error } = await supabase
      .from('room_status')
      .upsert({
        room_number,
        status,
        updated_at: new Date().toISOString(),
        updated_by: updated_by || 'sistema',
        ...(checkout_reservation_id ? { checkout_reservation_id } : {}),
        ...(guest_name ? { guest_name } : {}),
      }, { onConflict: 'room_number' });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    // Habitación limpia o disponible: se cierran sus tareas de limpieza abiertas (la de "Check-out completado" y similares).
    // Antes quedaban pendientes para siempre porque el tablero solo cambiaba el estado de la habitación.
    // Las limpiezas programadas para días futuros se respetan.
    if (status === 'limpia' || status === 'disponible') {
      await closeOpenCleaningTasks(String(room_number));
    }

    // Si se marca como limpia, verificar si hay un huésped llegando hoy para esta habitación y notificarle
    if (status === 'limpia') {
      try {
        const todayStr = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        
        // 1. Obtener todas las reservas de Beds24 activas directamente de Supabase (Supabase-First)
        const { data: dbB24Data } = await supabase
          .from('beds24_reservations')
          .select('*')
          .neq('status', 'cancelled')
          .neq('status', 'cancelado')
          .neq('room_id', '685542')
          .neq('room_id', '685543');

        const b24Bookings = (dbB24Data || []).map((b: any) => ({
          ...b,
          roomId: b.room_id,
          unitId: b.unit_id,
          check_in: b.check_in,
          check_out: b.check_out,
          guest_name: b.guest_name,
          phone: b.guest_phone || '',
          deposit: b.deposit || 0,
          channel: b.channel || 'Directo'
        }));

        // 2. Obtener reservas locales
        const { data: localData } = await supabase
          .from('local_reservas')
          .select('*')
          .neq('status', 'cancelled')
          .neq('status', 'cancelado');

        const reservas: any[] = [
          ...b24Bookings,
          ...(localData || []).map((b: any) => ({
            ...b,
            roomId: b.room_id,
            unitId: b.unit_id,
            check_in: b.check_in,
            check_out: b.check_out,
            guest_name: b.guest_name,
            phone: b.phone || '',
            isLocal: true,
            checked_in: Boolean(b.checked_in),
            checked_out: Boolean(b.checked_out)
          }))
        ];

        // 3. Obtener estados de check-in
        const { data: dbCheckins } = await supabase
          .from('checkins')
          .select('reservation_id, status')
          .order('created_at', { ascending: false });
        
        const checkinMap = new Map(dbCheckins?.map(c => [String(c.reservation_id), c.status]) || []);

        // 4. Mapeo de habitaciones para Beds24 y local
        const BEDS24_ROOM_MAP: Record<string, string> = {
          '685321': '101', '685322': '102', '685323': '103', '685324': '104', '685325': '105', '685326': '106', '685327': '107',
          '685312': '201', '685318': '202', '685314': '203', '685315': '204', '685316': '205', '685317': '206',
          '685531': '301', '685532': '302', '685533': '303', '685534': '304', '685535': '305', '685536': '306',
          '679093': '401', '679008': '401', '679087': '402',
        };

        const BEDS24_UNIT_MAP: Record<string, Record<string, string>> = {
          '679077': { '1': '301', '2': '302', '3': '303', '4': '304', '5': '305', '6': '306' },
          '679087': { '1': '402' },
          '679091': { '1': '201', '2': '202', '3': '203', '4': '204', '5': '205', '6': '206' },
          '679092': { '1': '101', '2': '102', '3': '103', '4': '104', '5': '105', '6': '106', '7': '107' },
          '679093': { '1': '401' },
        };

        const LOCAL_UNIT_MAP: Record<string, string> = {
          '1': '500', '2': '501', '3': '502', '4': '503',
          '5': '504', '6': '505', '7': '506', '8': '507',
        };

        const LOCAL_UNIT_MAP_600: Record<string, string> = {
          '1': '601', '2': '602', '3': '603', '4': '604',
          '5': '605', '6': '606', '7': '607',
        };

        const matchesRoom = (r: any, roomNum: string): boolean => {
          if (!r || !roomNum) return false;
          const roomIdStr = String(r.roomId || r.room_id || '');
          const unitIdStr = String(r.unitId || r.unit_id || '');

          if (roomIdStr && BEDS24_ROOM_MAP[roomIdStr]) {
            return BEDS24_ROOM_MAP[roomIdStr] === roomNum;
          }
          if (roomIdStr && unitIdStr && BEDS24_UNIT_MAP[roomIdStr]?.[unitIdStr]) {
            return BEDS24_UNIT_MAP[roomIdStr][unitIdStr] === roomNum;
          }
          if (roomIdStr === '685543' && unitIdStr && LOCAL_UNIT_MAP_600[unitIdStr]) {
            if (LOCAL_UNIT_MAP_600[unitIdStr] === roomNum) return true;
          }
          if ((roomIdStr === '685542' || !roomIdStr) && unitIdStr && LOCAL_UNIT_MAP[unitIdStr]) {
            if (LOCAL_UNIT_MAP[unitIdStr] === roomNum) return true;
          }
          if (unitIdStr && unitIdStr === roomNum) return true;

          const roomStr = String(r.room || '').replace(/\(\d{3}-\d{3}\)/g, '');
          const roomNameStr = String(r.room_name || '').replace(/\(\d{3}-\d{3}\)/g, '');
          const regex = new RegExp(`\\b${roomNum}\\b`);
          if (regex.test(roomStr)) return true;
          if (regex.test(roomNameStr)) return true;
          return false;
        };

        const matchedRes = reservas.find(r => {
          const cIn = (r.check_in || '').split('T')[0].split(' ')[0];
          if (cIn !== todayStr) return false;

          const isCheckedIn = r.isLocal ? r.checked_in : (checkinMap.get(String(r.id)) === 'checked_in');
          const isCheckedOut = r.isLocal ? r.checked_out : (checkinMap.get(String(r.id)) === 'checked_out');

          if (isCheckedIn || isCheckedOut) return false;

          return matchesRoom(r, room_number);
        });

        if (matchedRes) {
          const channelLower = (matchedRes.channel || '').toLowerCase();
          const isOta = ['airbnb', 'booking', 'expedia'].some(ota => channelLower.includes(ota)) && !channelLower.includes('engine');
          const hasDeposit = Number(matchedRes.deposit || 0) > 0;
          
          // Verificar si ya fue revisada/confirmada (is_acknowledged o estado en checkinMap)
          const isAcknowledged = matchedRes.is_acknowledged === true || (checkinMap.get(String(matchedRes.id)) === 'acknowledged');

          const isConfirmed = isOta || hasDeposit || isAcknowledged;

          if (isConfirmed && matchedRes.status !== 'request' && matchedRes.status !== '0') {
            const phone: string = matchedRes.phone || matchedRes.mobile || matchedRes.guest_phone || '';
            // Las de OTA lo reciben además en su mensajería, con o sin teléfono. Sale a la vez que el WhatsApp para no hacer
            // esperar a quien marca la habitación. Las locales no existen en Beds24.
            const otaSend = isOta && !matchedRes.isLocal ? notifyOtaRoomReady(matchedRes, phone) : null;
            try {
              if (phone) {
                console.log(`[Room Status -> Limpia] Sending 'alojamiento_listo' WhatsApp to ${maskPhone(phone)} for room ${room_number}`);
                const { sendTemplate_AlojamientoListo } = await import('@/lib/whatsapp');
                const waRes = await sendTemplate_AlojamientoListo({
                  id: String(matchedRes.id),
                  guest_name: matchedRes.guest_name,
                  phone: phone
                }, false);
                if (waRes.success) {
                  // sendWhatsAppTemplate ya registra la plantilla en whatsapp_logs (sin insertar duplicado aquí)
                  console.log(`[Room Status -> Limpia] WhatsApp notification sent and logged successfully to ${maskPhone(phone)}`);
                } else {
                  console.warn(`[Room Status -> Limpia] WhatsApp notification failed:`, waRes.error);
                }
              }
            } finally {
              await otaSend;
            }
          } else {
            console.log(`[Room Status -> Limpia] Omitiendo notificación de alojamiento_listo para B24:${matchedRes.id} (Reserva directa/Google sin depósito ni confirmación del hotel, o estado request)`);
          }
        }
      } catch (errRes) {
        console.error("[Room Status -> Limpia] Error matching booking for cleaned room notification:", errRes);
      }
    }

    return NextResponse.json({ success: true, message: `Habitación ${room_number} → ${status}` });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * "Alojamiento listo" en la mensajería de la OTA: el envío automático de mediodía solo cubre las habitaciones libres desde la
 * víspera. No se repite si ya salió, respeta la pausa y nunca lanza (un fallo aquí no debe afectar al cambio de estado).
 */
async function notifyOtaRoomReady(booking: { id: unknown; channel: string; guest_name?: string }, phone: string) {
  try {
    const { sendOfficialOtaTemplate, isDummyOrInvalidPhone } = await import('@/lib/beds24-messages');
    const { detectLanguageFromPhone } = await import('@/lib/phone');
    const res = await sendOfficialOtaTemplate(String(booking.id), 'alojamiento_listo', {
      guestName: booking.guest_name,
      channel: booking.channel,
      lang: isDummyOrInvalidPhone(phone) ? 'es' : detectLanguageFromPhone(phone)
    });
    if (!res.success) console.warn(`[Room Status -> Limpia] No se envió por la mensajería de ${booking.channel} (B24:${booking.id}):`, res.error);
  } catch (e) {
    console.error(`[Room Status -> Limpia] Error enviando por la mensajería de ${booking.channel} (B24:${booking.id}):`, e);
  }
}

/** Cierra las tareas de limpieza abiertas de una habitación (sin tocar las programadas para días futuros). No interrumpe el guardado del estado si falla. */
async function closeOpenCleaningTasks(roomNumber: string) {
  if (!/^\d+$/.test(roomNumber)) return;
  try {
    const today = hotelToday();
    const { data: open, error } = await supabase
      .from('tasks')
      .select('id, room, scheduled_date')
      .eq('type', 'limpieza')
      .in('status', ['pendiente', 'en_proceso']);
    if (error || !open?.length) return;
    // El campo room guarda textos como "Habitación Doble (302)", "Habitación 302" o "302": se busca el número como palabra completa
    const sameRoom = new RegExp(`(^|\\D)${roomNumber}(\\D|$)`);
    const ids = open
      .filter(t => sameRoom.test(String(t.room || '')) && !(t.scheduled_date && t.scheduled_date > today))
      .map(t => t.id);
    if (!ids.length) return;
    const { error: updErr } = await supabase
      .from('tasks')
      .update({ status: 'resuelta', resolved_at: new Date().toISOString() })
      .in('id', ids);
    if (updErr) console.error('[Room Status] No se pudieron cerrar las tareas de limpieza:', updErr.message);
  } catch (e) {
    console.error('[Room Status] Error cerrando tareas de limpieza:', e);
  }
}
