import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { hotelToday } from '@/lib/hotel-date';
import { WELCOME_TEMPLATES, manualWelcome, staysWithoutWelcome, type WelcomeLog } from '@/lib/welcome-status';

export const dynamic = 'force-dynamic';

const COLUMNS = 'reservation_id, template_name, phone, sent_at, status';

/**
 * Solo lectura. Devuelve los identificadores de las reservas alojadas sin bienvenida confirmada: ni teléfonos ni
 * mensajes. La sesión la exige el middleware.
 */
export async function GET() {
  try {
    const { data: stays, error } = await supabase
      .from('checkins')
      .select('reservation_id, check_in_date')
      .eq('status', 'checked_in')
      // Hay estancias antiguas sin salida registrada: esas ya no tienen a quién avisar
      .gte('check_out_date', hotelToday())
      .order('check_in_date', { ascending: false })
      .limit(200);
    if (error) throw error;

    const ids = (stays || []).map(s => String(s.reservation_id || '').trim()).filter(Boolean);
    if (ids.length === 0) return NextResponse.json({ success: true, pendientes: [] });

    const dates = (stays || []).map(s => String(s.check_in_date || '')).filter(Boolean).sort();
    const since = new Date(Date.parse(`${dates[0] || new Date().toISOString().slice(0, 10)}T00:00:00Z`) - 24 * 60 * 60 * 1000).toISOString();

    const [own, others, any, manual] = await Promise.all([
      // Las bienvenidas de estas reservas
      supabase.from('whatsapp_logs').select(COLUMNS).in('reservation_id', ids).in('template_name', WELCOME_TEMPLATES)
        .order('sent_at', { ascending: false }).limit(1000),
      // Bienvenidas que llegaron a otras reservas (varias habitaciones con un mismo teléfono)
      supabase.from('whatsapp_logs').select(COLUMNS).in('template_name', WELCOME_TEMPLATES).gte('sent_at', since)
        .in('status', ['delivered', 'read']).order('sent_at', { ascending: false }).limit(1000),
      // Cualquier envío de estas reservas, para saber su teléfono
      supabase.from('whatsapp_logs').select(COLUMNS).in('reservation_id', ids).neq('status', 'failed')
        .order('sent_at', { ascending: false }).limit(1000),
      // Bienvenidas enviadas a mano desde la ficha de la reserva (botón «Copiar y Enviar Manual»)
      supabase.from('employee_logs').select('details, created_at').eq('action', 'plantilla_copiada_manual')
        .like('details', 'Copiada para %bienvenida_checkin%').order('created_at', { ascending: false }).limit(500),
    ]);
    const failed = own.error || others.error || any.error || manual.error;
    if (failed) throw failed;

    const logs = [
      ...(own.data || []), ...(others.data || []), ...(any.data || []),
      ...(manual.data || []).map(manualWelcome).filter(Boolean),
    ] as WelcomeLog[];
    return NextResponse.json({ success: true, pendientes: staysWithoutWelcome(stays || [], logs) });
  } catch (err) {
    console.error('[Bienvenida pendiente] Error:', err);
    return NextResponse.json({ success: false, error: 'No se pudo consultar el estado de las bienvenidas.' }, { status: 500 });
  }
}
