import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getBeds24Bookings } from '@/lib/beds24';
import { sendWhatsAppTemplate, sendWhatsAppTextMessage } from '@/lib/whatsapp';

import { normalizeBookingId } from '@/lib/guest-auth';
import { requireGuestWriteAccess } from '@/lib/guest-access';
import { maskPhone } from '@/lib/log-mask';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { bookingId, type, description } = body;

    if (!bookingId || !description || typeof description !== 'string' || description.length > 2000) {
      return NextResponse.json({ success: false, error: 'Faltan parámetros obligatorios' }, { status: 400 });
    }

    // Crea una tarea de mantenimiento a nombre del huésped: solo para quien verificó su teléfono
    const guestId = normalizeBookingId(bookingId);
    if (!guestId) {
      return NextResponse.json({ success: false, error: 'ID de reserva no válido' }, { status: 400 });
    }
    const denied = await requireGuestWriteAccess(req, guestId);
    if (denied) return denied;

    const id = Number(guestId); // mismo id que valida la guardia
    let roomName = 'General';
    let guestName = 'Huésped';
    let guestPhones: (string | null | undefined)[] = []; // en orden de preferencia

    // 1. Buscar en local_reservas de Supabase
    const { data: localRes } = await supabase
      .from('local_reservas')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (localRes) {
      const UNIT_TO_ROOM: Record<string, string> = {
        '1': '500', '2': '501', '3': '502', '4': '503',
        '5': '504', '6': '505', '7': '506', '8': '507'
      };
      const UNIT_TO_ROOM_600: Record<string, string> = {
        '1': '601', '2': '602', '3': '603', '4': '604',
        '5': '605', '6': '606', '7': '607'
      };
      const is600 = String(localRes.room_id) === '685543';
      const physicalName = localRes.unit_id 
        ? (is600 ? (UNIT_TO_ROOM_600[String(localRes.unit_id)] || localRes.unit_id) : (UNIT_TO_ROOM[String(localRes.unit_id)] || localRes.unit_id))
        : '';
      roomName = physicalName || 'Local';
      guestName = localRes.guest_name || 'Huésped';
      guestPhones = [localRes.phone];
    } else {
      // 2. Buscar en Beds24
      const allBeds24 = await getBeds24Bookings(true);
      const booking = allBeds24.find(r => r.id === id);
      if (booking) {
        const match = (booking.room_name || '').match(/\((\d+)\)/);
        roomName = match ? match[1] : (booking.room_name || `Habitación ${booking.roomId}`);
        guestName = booking.guest_name || 'Huésped';
      }
      // El guardado en la app puede haberlo corregido el personal (o salir del chat de la OTA): va antes que el de Beds24
      const { data: stored } = await supabase.from('beds24_reservations').select('guest_phone').eq('id', guestId).maybeSingle();
      guestPhones = [stored?.guest_phone, booking?.phone];
    }

    // 3. Insertar tarea de mantenimiento en la tabla 'tasks'
    const newTask = {
      type: type || 'Otro', // El lugar seleccionado en el portal (ej: "Alberca", "Mi Habitación (202)")
      room: roomName, // La habitación del huésped que reportó
      description: description,
      status: 'nuevo',
      reported_by: `Huésped: ${guestName} (Reserva: ${guestId})`,
      direction: 'staff_to_admin',
      read_by_admin: false,
      created_at: new Date().toISOString()
    };

    const { data: taskData, error: taskErr } = await supabase
      .from('tasks')
      .insert([newTask])
      .select()
      .single();

    if (taskErr) throw taskErr;

    // 4. Log en la tabla employee_logs para alertas en tiempo real
    const auditDetail = {
      text: `Nueva incidencia de mantenimiento reportada por el huésped ${guestName} en ${roomName}: ${description}`,
      mantenimiento: {
        taskId: taskData.id,
        room: roomName,
        description: description,
        status: 'nuevo',
        type: type,
        reported_by: `Huésped: ${guestName} (Reserva: ${guestId})`
      }
    };

    await supabase.from('employee_logs').insert([{
      employee_num: '000',
      employee_name: `Huésped: ${guestName}`,
      department: 'mantenimiento',
      module: 'mantenimiento',
      action: 'report_maintenance',
      room: roomName,
      details: JSON.stringify(auditDetail),
      created_at: new Date().toISOString()
    }]);

    // 5. Enviar plantilla de WhatsApp al gerente de mantenimiento. El número vive en settings (`maintenance_manager_phone`);
    // si la fila no existe se usa el de siempre (+52 958 119 8448)
    const { data: managerRow } = await supabase.from('settings').select('value').eq('key', 'maintenance_manager_phone').maybeSingle();
    const managerPhone = String(managerRow?.value ?? '').replace(/\D/g, '') || '529581198448';
    // El orden es el de las variables de la plantilla: reserva (nombre), contacto, lugar, habitación y descripción
    // Con lada de país (11 dígitos o más) lleva "+" para que se pueda marcar tocándolo
    const phone = guestPhones.map(p => p?.trim()).find(Boolean) || 'Sin teléfono';
    const contact = /^\d{11,}$/.test(phone) ? `+${phone}` : phone;
    // Meta rechaza la plantilla si un dato lleva saltos de línea o el mensaje es muy largo (el texto completo queda en la app)
    const parameters = [
      guestName || 'Huésped',
      contact,
      type || 'Habitación',
      roomName || 'General',
      description
    ].map(value => {
      // Se corta por caracteres completos: partir un emoji por la mitad también haría que Meta rechazara el mensaje
      const chars = Array.from(String(value).replace(/\s+/g, ' ').trim());
      return chars.length > 500 ? `${chars.slice(0, 499).join('')}…` : chars.join('');
    });

    console.log(`[Report Maintenance] Sending WA template notification to manager: ${maskPhone(managerPhone)}`);
    let waRes = await sendWhatsAppTemplate(
      managerPhone,
      'incidencia_mantenimiento_v2',
      parameters,
      undefined,
      undefined, // bookingId (evitar silenciar por preferencias del huésped)
      undefined,
      true // bypassPause
    );
    // Si Meta no acepta la plantilla (p. ej. mientras la aprueba), va como texto normal. WhatsApp solo lo entrega si el gerente
    // ha escrito al número del hotel en las últimas 24 horas.
    if (!waRes.success) {
      const [name, phone, place, room] = parameters;
      waRes = await sendWhatsAppTextMessage(managerPhone,
        `🛠️ *Nueva incidencia de un huésped*\n\nReserva: ${name}\nContacto: ${phone}\nLugar: ${place}\nHabitación: ${room}\n\n` +
        `Descripción: ${description}\n\nPor favor, revísala en la app, en la sección de Mantenimiento.`);
    }
    if (!waRes.success) {
      console.warn("[Report Maintenance] WhatsApp manager template notification warning:", waRes.error);
    }

    return NextResponse.json({ success: true, taskId: taskData.id });

  } catch (err: any) {
    console.error("Error en report-maintenance API:", err);
    return NextResponse.json({ success: false, error: err.message || 'Error interno' }, { status: 500 });
  }
}
