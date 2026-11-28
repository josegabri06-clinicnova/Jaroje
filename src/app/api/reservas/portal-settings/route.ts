import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getSessionFromRequest } from '@/lib/session';

export const dynamic = 'force-dynamic';

// PATCH /api/reservas/portal-settings
// Body: { bookingId: string, showCardPayment?: boolean, transferAccount?: string, language?: string, muteNotifications?: boolean }
export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const { bookingId, showCardPayment, transferAccount, language, muteNotifications } = body;

    if (!bookingId) {
      return NextResponse.json({ error: 'Falta bookingId' }, { status: 400 });
    }

    const upsertData: Record<string, unknown> = {
      booking_id: String(bookingId)
    };

    // A qué cuenta paga el huésped solo lo cambia el administrador. A los demás perfiles se les ignoran estos dos campos
    // (la pantalla los envía siempre) para que sigan pudiendo cambiar idioma y silenciado.
    const isAdmin = (await getSessionFromRequest(req))?.role === 'admin';
    if (isAdmin && showCardPayment !== undefined) upsertData.show_card_payment = showCardPayment;
    if (isAdmin && transferAccount !== undefined) upsertData.transfer_account = transferAccount;
    if (language !== undefined) upsertData.language = language;
    if (muteNotifications !== undefined) upsertData.mute_notifications = muteNotifications;

    const { error } = await supabase
      .from('booking_portal_settings')
      .upsert(upsertData, { onConflict: 'booking_id' });

    if (error) {
      console.error('[portal-settings PATCH] Supabase error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Verificar lo que quedó guardado
    const { data: saved } = await supabase
      .from('booking_portal_settings')
      .select('booking_id, show_card_payment, transfer_account, language, mute_notifications')
      .eq('booking_id', String(bookingId))
      .maybeSingle();

    return NextResponse.json({ success: true, saved });
  } catch (e: any) {
    console.error('[portal-settings PATCH] Error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
