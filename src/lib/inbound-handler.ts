import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { sendWhatsAppTextMessage, sendWhatsAppTemplate, normalizePhone, cleanPhoneForMeta, findConversationsByPhone, upsertConversationMessage } from '@/lib/whatsapp';
import { maskPhone, describeText } from '@/lib/log-mask';
import { isTesterPhone } from '@/lib/test-phones';
import { hotelToday } from '@/lib/hotel-date';
import { claimTemplateSend, releaseTemplateClaim } from '@/lib/send-claim';

const requestCache = new Map<string, number>();
const welcomeSentMemoryCache = new Map<string, number>();
const wifiSentMemoryCache = new Map<string, number>();
const portalSentMemoryCache = new Map<string, number>();

const PORTAL_LINK_WINDOW_MS = 24 * 60 * 60 * 1000;

/** true si a ese teléfono ya se le envió la plantilla del Portal del Huésped hace menos de 24 h (memoria + whatsapp_logs) */
async function wasPortalLinkSentRecently(phone: string): Promise<boolean> {
  let lastSentAt = portalSentMemoryCache.get(phone) || 0;
  try {
    const { data } = await supabase
      .from('whatsapp_logs')
      .select('sent_at')
      .eq('phone', phone)
      .eq('template_name', 'portal_huesped_link')
      .or('status.is.null,status.neq.failed')
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const logTime = data?.sent_at ? new Date(data.sent_at).getTime() : 0;
    if (!isNaN(logTime) && logTime > lastSentAt) lastSentAt = logTime;
  } catch (err) {
    console.warn('[Inbound Handler] Error verificando whatsapp_logs para portal_huesped_link:', err);
  }
  return Date.now() - lastSentAt < PORTAL_LINK_WINDOW_MS;
}

function markPortalLinkSent(phone: string) {
  portalSentMemoryCache.set(phone, Date.now());
  if (portalSentMemoryCache.size > 100) {
    Array.from(portalSentMemoryCache.keys()).slice(0, 20).forEach(k => portalSentMemoryCache.delete(k));
  }
}

function phonesMatch(phoneA: string, phoneB: string): boolean {
  const normA = normalizePhone(phoneA);
  const normB = normalizePhone(phoneB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const lastA = normA.slice(-10);
  const lastB = normB.slice(-10);
  return lastA.length === 10 && lastA === lastB;
}

export async function findGuestBooking(phone: string): Promise<{
  id: string;
  guest_name: string;
  status?: string;
  check_in?: string;
  check_out?: string;
  source: 'beds24' | 'local';
} | null> {
  if (!phone) return null;
  const rawSuffix = phone.length >= 10 ? phone.slice(-10) : phone;
  const todayStr = hotelToday();

  try {
    // 1. Beds24 reservations activas (check_out hoy o futuro)
    const { data: b24List } = await supabase
      .from('beds24_reservations')
      .select('id, guest_name, guest_phone, status, check_in, check_out')
      .ilike('guest_phone', `%${rawSuffix}%`)
      .neq('status', 'cancelled')
      .gte('check_out', todayStr);

    if (b24List && b24List.length > 0) {
      const matched = b24List.filter(b => phonesMatch(b.guest_phone, phone));
      if (matched.length > 0) {
        matched.sort((a, b) => new Date(b.check_in || 0).getTime() - new Date(a.check_in || 0).getTime());
        return {
          id: String(matched[0].id),
          guest_name: matched[0].guest_name || 'Huésped',
          status: matched[0].status,
          check_in: matched[0].check_in,
          check_out: matched[0].check_out,
          source: 'beds24'
        };
      }
    }
  } catch (err) {
    console.error('[Inbound Handler] Error buscando en beds24_reservations:', err);
  }

  try {
    // 2. Local reservations activas (check_out hoy o futuro)
    const { data: locList } = await supabase
      .from('local_reservas')
      .select('id, guest_name, phone, status, check_in, check_out')
      .ilike('phone', `%${rawSuffix}%`)
      .neq('status', 'cancelled')
      .gte('check_out', todayStr);

    if (locList && locList.length > 0) {
      const matched = locList.filter(b => phonesMatch(b.phone, phone));
      if (matched.length > 0) {
        matched.sort((a, b) => new Date(b.check_in || 0).getTime() - new Date(a.check_in || 0).getTime());
        return {
          id: String(matched[0].id),
          guest_name: matched[0].guest_name || 'Huésped',
          status: matched[0].status,
          check_in: matched[0].check_in,
          check_out: matched[0].check_out,
          source: 'local'
        };
      }
    }
  } catch (err) {
    console.error('[Inbound Handler] Error buscando en local_reservas:', err);
  }

  return null;
}

/** Días tras la salida durante los que un huésped que escribe NO recibe plantillas automáticas (salvo palabras clave): lo atiende recepción */
const RECENT_GUEST_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fecha de salida (aaaa-mm-dd) de la última estancia no cancelada de ese número, o null si nunca se hospedó */
async function lastStayCheckOut(phone: string): Promise<string | null> {
  const suffix = phone.length >= 10 ? phone.slice(-10) : phone;
  let last: string | null = null;
  const keep = (date: unknown) => {
    const d = String(date || '').slice(0, 10);
    if (d && (!last || d > last)) last = d;
  };
  try {
    const { data: b24 } = await supabase
      .from('beds24_reservations')
      .select('guest_phone, check_out')
      .ilike('guest_phone', `%${suffix}%`)
      .neq('status', 'cancelled')
      .order('check_out', { ascending: false })
      .limit(10);
    (b24 || []).filter(b => phonesMatch(b.guest_phone, phone)).forEach(b => keep(b.check_out));

    const { data: loc } = await supabase
      .from('local_reservas')
      .select('phone, check_out')
      .ilike('phone', `%${suffix}%`)
      .neq('status', 'cancelled')
      .order('check_out', { ascending: false })
      .limit(10);
    (loc || []).filter(b => phonesMatch(b.phone, phone)).forEach(b => keep(b.check_out));
  } catch (err) {
    console.warn('[Inbound Handler] Error buscando la última estancia del número:', err);
  }
  return last;
}

/** true si la última estancia terminada de ese número acabó hace menos de RECENT_GUEST_DAYS días */
async function leftRecently(phone: string): Promise<boolean> {
  const checkOut = await lastStayCheckOut(phone);
  const checkOutMs = checkOut ? new Date(checkOut + 'T23:59:59Z').getTime() : 0;
  return checkOutMs > 0 && Date.now() - checkOutMs < RECENT_GUEST_DAYS * DAY_MS;
}

export interface InboundMessageParams {
  guest_phone: string;
  guest_name?: string;
  message_from_guest?: string;
  button_payload?: string;
  timestamp?: string;
  bot_response?: string;
  booking_created?: boolean;
  resolved?: boolean;
}

/**
 * Procesa un mensaje entrante de WhatsApp recibido vía Meta Webhooks.
 * Responde automáticamente a comandos rápidos como "WiFi y Claves", "Ver mi reserva" o "Administrador".
 */
export async function handleInboundMessage(params: InboundMessageParams) {
  const phone = normalizePhone(params.guest_phone || 'desconocido');
  const timestamp = params.timestamp || new Date().toISOString();
  const guestMsgText = String(params.message_from_guest || '').trim();

  if (phone === 'desconocido' || !phone) {
    return { success: false, error: 'Teléfono no válido' };
  }

  // Deduplicación concurrente en memoria (evita carreras de retries de webhooks)
  if (guestMsgText) {
    const cacheKey = `${phone}_${guestMsgText}`;
    const now = Date.now();
    if (requestCache.has(cacheKey)) {
      const lastTime = requestCache.get(cacheKey)!;
      if (now - lastTime < 6000) {
        console.log(`[Inbound Handler] Ignorando duplicado concurrente: ${cacheKey} (${now - lastTime}ms)`);
        return { success: true, message: 'Duplicate message ignored.' };
      }
    }
    requestCache.set(cacheKey, now);

    if (requestCache.size > 50) {
      const oldestKeys = Array.from(requestCache.keys()).slice(0, 10);
      oldestKeys.forEach(k => requestCache.delete(k));
    }
  }

  // 1. Buscar la conversación consolidada de este teléfono
  const { primary: existing } = await findConversationsByPhone(phone);

  // Deduplicación basada en historial reciente
  if (existing && Array.isArray(existing.messages) && existing.messages.length > 0) {
    const lastMsg = existing.messages[existing.messages.length - 1];
    const lastGuestMsg = String(lastMsg.role_guest || '').trim();
    if (guestMsgText && lastGuestMsg === guestMsgText && lastMsg.timestamp) {
      const lastTime = new Date(lastMsg.timestamp).getTime();
      const currentTime = new Date(timestamp).getTime();
      const diffSeconds = Math.abs(currentTime - lastTime) / 1000;
      if (diffSeconds < 6) {
        console.log(`[Inbound Handler] Ignorando duplicado de base de datos para ${maskPhone(phone)} (diff: ${diffSeconds}s)`);
        return { success: true, message: 'Duplicate database message ignored.' };
      }
    }
  }

  const rawPayload = String(params.button_payload || '').toLowerCase();
  const guestMsgClean = guestMsgText.toLowerCase();

  // Detección de intenciones explícitas de cotización, disponibilidad y reserva
  const isExplicitBookingIntent = 
    guestMsgClean.includes('disponibili') || 
    guestMsgClean.includes('cotización') || 
    guestMsgClean.includes('cotizacion') || 
    guestMsgClean.includes('cotizar') || 
    guestMsgClean.includes('cotiz') || 
    guestMsgClean.includes('tarifa') || 
    guestMsgClean.includes('tarifas') || 
    guestMsgClean.includes('precio') || 
    guestMsgClean.includes('precios') || 
    guestMsgClean.includes('costo') || 
    guestMsgClean.includes('costos') || 
    guestMsgClean.includes('presupuesto') || 
    guestMsgClean.includes('habitacion') || 
    guestMsgClean.includes('habitación') || 
    guestMsgClean.includes('habitaciones') || 
    guestMsgClean.includes('cuartos') || 
    guestMsgClean.includes('cuarto') || 
    guestMsgClean.includes('hospedaje') || 
    guestMsgClean.includes('alojamiento') || 
    guestMsgClean.includes('reserva ya') || 
    guestMsgClean.includes('¡reserva ya!') || 
    guestMsgClean.includes('reservar') || 
    (guestMsgClean.includes('reserva') && !guestMsgClean.includes('mi reserva') && !guestMsgClean.includes('mi reservacion') && !guestMsgClean.includes('mi reservación')) || 
    guestMsgClean.includes('quote & availability') || 
    guestMsgClean.includes('book now') || 
    guestMsgClean.includes('booking') || 
    rawPayload.includes('cotizar') || 
    rawPayload.includes('disponibilidad') || 
    rawPayload.includes('book_now');

  // Detección de saludos iniciales de prospectos
  const isGreeting = 
    guestMsgClean === 'hola' ||
    guestMsgClean.startsWith('hola ') ||
    guestMsgClean.startsWith('hola,') ||
    guestMsgClean.startsWith('hola!') ||
    guestMsgClean.startsWith('hola.') ||
    guestMsgClean.startsWith('hola qué tal') ||
    guestMsgClean.startsWith('hola que tal') ||
    guestMsgClean === 'buenas' ||
    guestMsgClean.startsWith('buenas ') ||
    guestMsgClean.startsWith('buen dia') ||
    guestMsgClean.startsWith('buen día') ||
    guestMsgClean.startsWith('buenos dias') ||
    guestMsgClean.startsWith('buenos días') ||
    guestMsgClean.startsWith('buenas tardes') ||
    guestMsgClean.startsWith('buenas noches') ||
    guestMsgClean === 'info' ||
    guestMsgClean.startsWith('info ') ||
    guestMsgClean === 'informacion' ||
    guestMsgClean === 'información' ||
    guestMsgClean === 'hi' ||
    guestMsgClean === 'hello';

  // ── REGLA ESTRICTA DE EXCLUSIÓN: LISTA "excluded_person" / CONTACTOS PERSONALES / STAFF ──
  // Si el remitente está dentro de la lista "excluded_person" (contactos personales de Rolando o staff):
  // Aunque escriba palabras clave (cotizar, tarifas, disponibilidad, precios, habitaciones, wifi, claves,
  // comprobante, portal del huésped, etc.), NUNCA se le debe enviar ninguna plantilla relacionada con esas palabras clave.
  // La conversación se registra en modo humano para que recepción / Rolando atiendan manualmente sin interferencias del bot.
  const { isExcludedPersonalContact } = await import('@/lib/personal-contacts');
  const personalCheck = await isExcludedPersonalContact(phone);
  // Números de prueba del equipo (variable WHATSAPP_TEST_PHONES): el bot les responde como a cualquier huésped
  if (personalCheck.isExcluded && !isTesterPhone(phone)) {
    const contactName = personalCheck.contact?.name || 'Contacto Personal';
    console.log(`[Inbound Handler] 🛑 Contacto en lista 'excluded_person' (${maskPhone(phone)}) ${describeText(guestMsgText)}. Se cancela el envío de cualquier plantilla relacionada con palabras clave.`);

    // Guardar el mensaje en el historial para visibilidad en el Inbox en modo humano
    if (guestMsgText || params.button_payload) {
      try {
        const msgTs = timestamp || new Date().toISOString();
        const newMsgItem = {
          role_guest: guestMsgText || `[${params.button_payload}]`,
          role_manager: null,
          role_bot: null,
          timestamp: msgTs
        };

        await upsertConversationMessage({
          phone,
          guestName: contactName || params.guest_name || 'Contacto Personal',
          message: newMsgItem,
          defaultHumanMode: true,
          preferProvidedName: Boolean(personalCheck.contact?.name),
          updateFields: {
            timestamp: msgTs,
            human_mode: true,
            archived: false,
            resolved: false
          }
        });
      } catch (saveErr) {
        console.warn("[Inbound Handler] Error guardando mensaje de contacto excluido:", saveErr);
      }
    }

    return {
      success: true,
      isPersonalContact: true,
      isExcludedPerson: true,
      message: 'Excluded person message recorded in human mode. Template delivery and bot response skipped.'
    };
  }

  let forceHuman = existing ? existing.human_mode : false;
  let finalBotResponse = params.bot_response || null;
  let isAutoReplyTriggered = false;

  // ── BUSCAR SI EL CLIENTE YA TIENE RESERVACIÓN EN EL HOTEL ──
  const guestBooking = await findGuestBooking(phone);
  if (guestBooking) {
    console.log(`[Inbound Handler] 🏨 Huésped identificado con reserva #${guestBooking.id} (${guestBooking.guest_name})`);
  }

  // ── AUTO-VINCULACIÓN INTELIGENTE DE RESERVAS SIN TELÉFONO (Booking.com / Expedia) ──
  try {
    const { data: unlinkedBookings } = await supabase
      .from('beds24_reservations')
      .select('id, guest_name, check_in, check_out, guest_phone, status')
      .or('guest_phone.is.null,guest_phone.eq.')
      .neq('status', 'cancelled')
      .gte('check_out', hotelToday())
      .order('check_in', { ascending: true })
      .limit(20);

    if (unlinkedBookings && unlinkedBookings.length > 0) {
      let matchedBooking: any = null;

      // Match A: Por ID de reserva presente en el texto del mensaje (ej: "94232573")
      for (const ub of unlinkedBookings) {
        const bIdStr = String(ub.id);
        if (guestMsgText.includes(bIdStr) || rawPayload.includes(bIdStr)) {
          matchedBooking = ub;
          break;
        }
      }

      // Match B: Por coincidencia de nombre completo si el senderName o el mensaje contiene el nombre del huésped
      if (!matchedBooking) {
        const candidateName = String(params.guest_name || '').toLowerCase().trim();
        for (const ub of unlinkedBookings) {
          const bName = String(ub.guest_name || '').toLowerCase().trim();
          if (bName && bName.length > 3 && (candidateName.includes(bName) || guestMsgClean.includes(bName))) {
            matchedBooking = ub;
            break;
          }
        }
      }

      if (matchedBooking) {
        console.log(`[Inbound Handler] 🔗 Vinculando teléfono ${maskPhone(phone)} con la reserva ${matchedBooking.id}`);
        await supabase
          .from('beds24_reservations')
          .update({ guest_phone: phone })
          .eq('id', matchedBooking.id);

        const { updateBeds24BookingPhone } = await import('@/lib/beds24');
        updateBeds24BookingPhone(matchedBooking.id, phone).catch(console.error);
      }
    }
  } catch (linkErr) {
    console.warn("[Inbound Handler] Error en auto-vinculación de reserva:", linkErr);
  }

  // ── DETECCIÓN DE COMPROBANTES DE PAGO / TRANSFERENCIAS / IMÁGENES ──
  const isImageOrReceipt = 
    guestMsgClean.includes('[imagen recibida]') || 
    guestMsgClean.includes('comprobante') || 
    guestMsgClean.includes('transferencia') || 
    guestMsgClean.includes('deposito') || 
    guestMsgClean.includes('depósito') || 
    guestMsgClean.includes('ficha') || 
    guestMsgClean.includes('voucher') ||
    guestMsgClean.includes('pago');

  if (isImageOrReceipt && guestBooking) {
    forceHuman = true;
    const { isSpanishOrLatamPhone, sendTemplate_PortalHuespedLink } = await import('@/lib/whatsapp');
    const isEnglish = !isSpanishOrLatamPhone(phone);
    const lang = isEnglish ? 'en' : 'es';
    console.log(`[Inbound Handler] 📸 Comprobante/imagen recibida de ${guestBooking.guest_name} (Reserva #${guestBooking.id}).`);

    welcomeSentMemoryCache.set(phone, Date.now());
    // La plantilla del portal se envía como máximo una vez cada 24 h por teléfono
    const portalAlreadySent = (await wasPortalLinkSentRecently(phone)) || !(await claimTemplateSend(phone, 'portal_huesped_link'));
    if (!portalAlreadySent) markPortalLinkSent(phone);
    const portalRes = portalAlreadySent
      ? { success: true }
      : await sendTemplate_PortalHuespedLink(phone, guestBooking.id, guestBooking.guest_name, lang);
    if (!portalRes.success) {
      portalSentMemoryCache.delete(phone);
      await releaseTemplateClaim(phone, 'portal_huesped_link');
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://jaroje-app.vercel.app';
      finalBotResponse = lang === 'en'
        ? `📸 *Payment receipt received!*\n\nThank you, ${guestBooking.guest_name}. Our reception desk is verifying your payment.\n\nYou can track your updated reservation and balance anytime in your Guest Portal:\n👉 ${siteUrl}/public/reserva/${guestBooking.id}?lang=en`
        : `📸 *¡Comprobante de pago recibido!*\n\nMuchas gracias, ${guestBooking.guest_name}. Nuestro equipo de recepción está validando tu depósito.\n\nPuedes consultar tu saldo actualizado y los detalles de tu estancia en tu Portal del Huésped:\n👉 ${siteUrl}/public/reserva/${guestBooking.id}?lang=es`;
      isAutoReplyTriggered = true;
    } else {
      isAutoReplyTriggered = false;
      finalBotResponse = null;
    }

    const newMessage = {
      role_guest: guestMsgText || '[Comprobante]',
      role_bot: finalBotResponse,
      role_manager: null,
      timestamp,
    };
    await upsertConversationMessage({
      phone,
      guestName: guestBooking.guest_name || params.guest_name || phone,
      message: newMessage,
      defaultHumanMode: true,
      updateFields: {
        timestamp,
        human_mode: true,
        archived: false,
        resolved: false
      }
    });
    return { success: true, isAutoReplyTriggered, finalBotResponse };
  }

  // ── DETECCIÓN DE INTENCIONES AUTOMÁTICAS ────────────────────────────────────

  // A. Contactar con administrador / humano
  if (
    guestMsgClean.includes('administrador') || 
    guestMsgClean.includes('administracion') || 
    guestMsgClean.includes('administración') ||
    guestMsgClean.includes('recepcion') ||
    guestMsgClean.includes('recepción') ||
    guestMsgClean.includes('hablar con alguien')
  ) {
    forceHuman = true;
    finalBotResponse = "Entendido. He pausado el asistente virtual. En un momento, un agente de nuestra recepción continuará la conversación contigo por este medio.";
    isAutoReplyTriggered = true;
  } 
  // B. Botón de WiFi, Claves y Reglas (por payload del botón; el texto libre "wifi"/"claves" se atiende más abajo, con su propio periodo de 24 h)
  else if (
    rawPayload.includes('wifi') ||
    rawPayload.includes('claves')
  ) {
    const { isSpanishOrLatamPhone, sendTemplate_WiFiInformacion } = await import('@/lib/whatsapp');
    const isEnglish = rawPayload.includes('wifi_en') || !isSpanishOrLatamPhone(phone);
    const lang = isEnglish ? 'en' : 'es';
    try {
      const wifiRes = await sendTemplate_WiFiInformacion(phone, lang);
      if (wifiRes.success) {
        finalBotResponse = null;
        isAutoReplyTriggered = false;
      } else {
        finalBotResponse = lang === 'en'
          ? "📶 *WiFi, Access Codes & Important Info - Condominios Jaroje*\n\n• *WiFi Network:* JAROJE\n• *Password:* HUXX2025\n• *Gate Code:* 3456\n• *Pool Hours:* 9:00 AM – 10:00 PM\n\nIf you need anything else, feel free to reply directly here! 😊"
          : "📶 *WiFi, Claves e Información Importante - Condominios Jaroje*\n\n• *Red WiFi:* JAROJE\n• *Contraseña:* HUXX2025\n• *Portón:* 3456\n• *Horario alberca:* 9:00 a 22:00 hrs.\n\n¿Necesitas algo más? Con gusto estamos para servirte. 😊";
        isAutoReplyTriggered = true;
      }
    } catch (wifiErr) {
      finalBotResponse = "📶 *WiFi:* JAROJE | *Password:* HUXX2025 | *Portón:* 3456";
      isAutoReplyTriggered = true;
    }
  }
  // C. Ver mi reserva / Portal del Huésped
  else if (
    guestMsgClean.includes('ver mi reserva') || 
    guestMsgClean.includes('ver mi reservacion') || 
    guestMsgClean.includes('ver mi reservación') || 
    guestMsgClean.includes('mi reserva') || 
    guestMsgClean.includes('mi estancia') || 
    guestMsgClean.includes('portal del huesped') || 
    guestMsgClean.includes('portal del huésped') || 
    guestMsgClean.includes('view my reservation') || 
    guestMsgClean.includes('view booking ') ||
    rawPayload.includes('view_booking_') ||
    rawPayload.includes('portal')
  ) {
    forceHuman = true;
    isAutoReplyTriggered = true;

    let bookingId = '';
    let guestNameFromSearch = '';

    const payloadMatch = guestMsgClean.match(/view_booking_(\d+)/) || 
                         rawPayload.match(/view_booking_(\d+)/);
    
    if (payloadMatch) {
      bookingId = payloadMatch[1];
    }

    if (!bookingId && guestBooking) {
      bookingId = guestBooking.id;
      guestNameFromSearch = guestBooking.guest_name;
    }

    if (bookingId) {
      const isEnglish = guestMsgClean.includes('view my reservation') || guestMsgClean.includes('view_booking_');
      const lang = isEnglish ? 'en' : 'es';
      // Como máximo una vez cada 24 h por teléfono; dentro de ese periodo no se envía nada
      const portalAlreadySent = (await wasPortalLinkSentRecently(phone)) || !(await claimTemplateSend(phone, 'portal_huesped_link'));
      if (portalAlreadySent) {
        console.log(`[Inbound Handler] 🔑 ${maskPhone(phone)} pidió el portal pero ya recibió 'portal_huesped_link' hace menos de 24 h. No se reenvía.`);
        isAutoReplyTriggered = false;
        finalBotResponse = null;
      } else {
        try {
          markPortalLinkSent(phone);
          const { sendTemplate_PortalHuespedLink } = await import('@/lib/whatsapp');
          const templateResult = await sendTemplate_PortalHuespedLink(phone, bookingId, guestNameFromSearch, lang);
          if (!templateResult.success) {
            portalSentMemoryCache.delete(phone);
            await releaseTemplateClaim(phone, 'portal_huesped_link');
            const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://jaroje-app.vercel.app';
            finalBotResponse = `🔑 *Aquí tienes el enlace a tu reservación:*\n\n👉 ${siteUrl}/public/reserva/${bookingId}?lang=${lang}`;
          } else {
            finalBotResponse = null;
          }
        } catch (templateErr) {
          portalSentMemoryCache.delete(phone);
          await releaseTemplateClaim(phone, 'portal_huesped_link');
          const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://jaroje-app.vercel.app';
          finalBotResponse = `🔑 *Aquí tienes el enlace a tu reservación:*\n\n👉 ${siteUrl}/public/reserva/${bookingId}?lang=${lang}`;
        }
      }
    } else {
      finalBotResponse = `Hola. No logramos encontrar una reservación activa vinculada a tu número en nuestro sistema.\n\nPor favor, indícanos tu nombre completo o tu código de reservación para que nuestro equipo de recepción te asista de inmediato. 🌴`;
    }
  }
  // ── WIFI / CLAVES POR PALABRA CLAVE (excepción exclusiva de esta plantilla) ──
  // Cualquier persona que escriba "wifi" o "claves" recibe 'wifi_informacion', con o sin reservación activa
  // (quien pide la contraseña suele ser un familiar cuyo número no está registrado). Los números de la lista
  // 'excluded_person' ya se descartaron más arriba y la pausa global de envíos automáticos se respeta al enviar.
  // Periodo propio: como máximo una vez cada 24 h por persona; no depende de la bienvenida ni la bloquea.
  // (El botón "Ver WiFi y claves" se sigue atendiendo en el bloque B, sin cambios.)
  const isWifiKeywordText =
    guestMsgClean.includes('wifi') ||
    guestMsgClean.includes('wi-fi') ||
    guestMsgClean.includes('claves');
  const isWifiButton = rawPayload.includes('wifi') || rawPayload.includes('claves');

  if (isWifiKeywordText && !isWifiButton) {
    const WIFI_WINDOW_MS = 24 * 60 * 60 * 1000;
    let lastWifiSentAt = wifiSentMemoryCache.get(phone) || 0;

    try {
      const { data: lastWifiLog } = await supabase
        .from('whatsapp_logs')
        .select('sent_at')
        .eq('phone', phone)
        .eq('template_name', 'wifi_informacion')
        .or('status.is.null,status.neq.failed')
        .order('sent_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (lastWifiLog?.sent_at) {
        const logTime = new Date(lastWifiLog.sent_at).getTime();
        if (!isNaN(logTime) && logTime > lastWifiSentAt) {
          lastWifiSentAt = logTime;
        }
      }
    } catch (wifiLogErr) {
      console.warn("[Inbound Handler] Error verificando whatsapp_logs para wifi_informacion:", wifiLogErr);
    }

    if (Date.now() - lastWifiSentAt < WIFI_WINDOW_MS || !(await claimTemplateSend(phone, 'wifi_informacion'))) {
      console.log(`[Inbound Handler] 📶 ${maskPhone(phone)} pidió WiFi/claves pero ya recibió 'wifi_informacion' hace menos de 24 h. No se reenvía.`);
    } else {
      wifiSentMemoryCache.set(phone, Date.now());
      if (wifiSentMemoryCache.size > 100) {
        const oldest = Array.from(wifiSentMemoryCache.keys()).slice(0, 20);
        oldest.forEach(k => wifiSentMemoryCache.delete(k));
      }

      try {
        const { isSpanishOrLatamPhone, sendTemplate_WiFiInformacion } = await import('@/lib/whatsapp');
        const wifiLang = isSpanishOrLatamPhone(phone) ? 'es' : 'en';
        console.log(`[Inbound Handler] 📶 Palabra clave wifi/claves de ${maskPhone(phone)}. Enviando 'wifi_informacion'...`);
        const wifiRes = await sendTemplate_WiFiInformacion(phone, wifiLang);
        if (!wifiRes.success) {
          wifiSentMemoryCache.delete(phone);
          await releaseTemplateClaim(phone, 'wifi_informacion');
          // Si el envío se omitió a propósito (pausa global o lista excluded_person) no se manda el texto de respaldo
          const skippedOnPurpose = wifiRes.error === 'paused' || wifiRes.error === 'excluded_person';
          if (!skippedOnPurpose && !finalBotResponse) {
            finalBotResponse = wifiLang === 'en'
              ? "📶 *WiFi, Access Codes & Important Info - Condominios Jaroje*\n\n• *WiFi Network:* JAROJE\n• *Password:* HUXX2025\n• *Gate Code:* 3456\n• *Pool Hours:* 9:00 AM – 10:00 PM\n\nIf you need anything else, feel free to reply directly here! 😊"
              : "📶 *WiFi, Claves e Información Importante - Condominios Jaroje*\n\n• *Red WiFi:* JAROJE\n• *Contraseña:* HUXX2025\n• *Portón:* 3456\n• *Horario alberca:* 9:00 a 22:00 hrs.\n\n¿Necesitas algo más? Con gusto estamos para servirte. 😊";
            isAutoReplyTriggered = true;
          }
        }
      } catch (wifiErr) {
        wifiSentMemoryCache.delete(phone);
        await releaseTemplateClaim(phone, 'wifi_informacion');
        console.error("[Inbound Handler] Excepción enviando wifi_informacion:", wifiErr);
      }
    }
  }

  // ── VERIFICACIÓN DE ÚLTIMO ENVÍO DE PLANTILLA DE BIENVENIDA ──
  const now = Date.now();
  let lastWelcomeSentAt = 0;

  // A. Revisar en memoria para evitar colisiones rápidas
  const memSentTime = welcomeSentMemoryCache.get(phone);
  if (memSentTime) {
    lastWelcomeSentAt = Math.max(lastWelcomeSentAt, memSentTime);
  }

  // B. Revisar en whatsapp_logs si se le envió alguna vez la plantilla de bienvenida
  try {
    const { data: lastWelcomeLog } = await supabase
      .from('whatsapp_logs')
      .select('sent_at, template_name')
      .eq('phone', phone)
      .ilike('template_name', '%bienvenido%')
      .or('status.is.null,status.neq.failed')
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastWelcomeLog?.sent_at) {
      const logTime = new Date(lastWelcomeLog.sent_at).getTime();
      if (!isNaN(logTime) && logTime > lastWelcomeSentAt) {
        lastWelcomeSentAt = logTime;
      }
    }
  } catch (logChkErr) {
    console.warn("[Inbound Handler] Error verificando whatsapp_logs para welcome template:", logChkErr);
  }

  // C. Revisar en historial de conversaciones si hay registro de una bienvenida previa
  if (existing && Array.isArray(existing.messages)) {
    for (let i = existing.messages.length - 1; i >= 0; i--) {
      const msg = existing.messages[i];
      const botText = String(msg.role_bot || msg.role_manager || '');
      const tplName = String(msg.template_name || '');
      if (botText.includes('bienvenido_cliente') || tplName.includes('bienvenido_cliente')) {
        const msgTime = new Date(msg.timestamp || 0).getTime();
        if (!isNaN(msgTime) && msgTime > lastWelcomeSentAt) {
          lastWelcomeSentAt = msgTime;
        }
        break;
      }
    }
  }

  // D. Intenciones de Cotización, Disponibilidad y Reserva explícitas ("cotizar", "disponibilidad", "reservar", etc.)
  if (isExplicitBookingIntent) {
    // Tras enviar la plantilla de bienvenida, no se reenvía hasta pasadas 24h.
    // Pasadas las 24h, solo se reenvía si el cliente vuelve a escribir con palabras clave (este bloque).
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    const isWithin24h = lastWelcomeSentAt > 0 && (now - lastWelcomeSentAt < ONE_DAY_MS);
    // Con reservación activa nunca se envía la plantilla.
    if (!guestBooking && !isWithin24h && await claimTemplateSend(phone, 'bienvenido_cliente')) {
      const { sendTemplate_BienvenidoWhatsApp } = await import('@/lib/whatsapp');
      try {
        console.log(`[Inbound Handler] 🌟 Intención de cotización/reserva detectada para ${maskPhone(phone)}. Despachando plantilla oficial 'bienvenido_cliente_whatsaap_v4'...`);
        const welcomeResult = await sendTemplate_BienvenidoWhatsApp(phone);
        if (welcomeResult.success) {
          welcomeSentMemoryCache.set(phone, Date.now());
          isAutoReplyTriggered = false;
          finalBotResponse = null;
        } else {
          await releaseTemplateClaim(phone, 'bienvenido_cliente');
          console.error('[Inbound Handler] Error enviando plantilla oficial bienvenido_cliente_whatsaap_v4:', welcomeResult.error);
        }
      } catch (err) {
        await releaseTemplateClaim(phone, 'bienvenido_cliente');
        console.error('[Inbound Handler] Excepción enviando plantilla oficial:', err);
      }
    }
  }

  // E. Botón / Consulta de Ubicación (Botón "Ubicación" de bienvenido_cliente_whatsaap_v4)
  else if (
    guestMsgClean.includes('ubicacion') || 
    guestMsgClean.includes('ubicación') || 
    guestMsgClean.includes('como llegar') || 
    guestMsgClean.includes('cómo llegar') || 
    guestMsgClean.includes('location') || 
    guestMsgClean.includes('maps') || 
    rawPayload.includes('ubicacion') || 
    rawPayload.includes('ubicación')
  ) {
    const isEnglish = guestMsgClean.includes('location') || guestMsgClean.includes('maps');
    const mapsUrl = 'https://maps.app.goo.gl/ZEYCWntV2rdT48kK8';
    isAutoReplyTriggered = true;
    finalBotResponse = isEnglish
      ? `📍 *Location - Condominios Jaroje*\n\nWe are located in Santa María Huatulco, Oaxaca.\n\n👉 Google Maps directions: ${mapsUrl}`
      : `📍 *Ubicación - Condominios Jaroje*\n\nEstamos ubicados en Santa María Huatulco, Oaxaca.\n\n👉 Cómo llegar en Google Maps: ${mapsUrl}`;
  }

  // ── REGLA DE BIENVENIDA A WHATSAPP (PRIMER CONTACTO) ──
  // Aplica a prospectos nuevos SIN reservación activa previa que inician conversación
  // Huéspedes con reservación activa NUNCA reciben plantillas automáticas al hablar (se atienden por recepción o comandos específicos)
  // Una vez enviada la bienvenida, NO se reenvía nunca más por mensajes normales.
  // Solo se reenvía pasadas 24h y con palabras clave (bloque D).
  // Excepción: un mensaje que solo pide WiFi/claves (texto o botón) NO dispara la bienvenida de primer contacto
  // (suele ser un familiar del huésped). Si además trae palabras clave de reserva, la bienvenida la envía el bloque D.
  const isWifiRequest = isWifiKeywordText || isWifiButton;
  // Quien salió hace menos de una semana (por ejemplo, responde a "¿Cómo estuvo tu experiencia?") no recibe la bienvenida ni otra plantilla:
  // la conversación pasa a modo manual para que recepción le conteste en persona. Si escribe palabras clave (cotizar, wifi, portal…)
  // se atiende como siempre. Pasados 7 días desde su salida se trata como siempre.
  const isRecentGuestPlainMessage = !guestBooking && !isExplicitBookingIntent && !isWifiRequest && !isAutoReplyTriggered && await leftRecently(phone);
  if (isRecentGuestPlainMessage) forceHuman = true;
  const shouldSendWelcome = !guestBooking && lastWelcomeSentAt === 0 && !isExplicitBookingIntent && !isWifiRequest && !isRecentGuestPlainMessage;

  if (shouldSendWelcome && await claimTemplateSend(phone, 'bienvenido_cliente')) {
    try {
      welcomeSentMemoryCache.set(phone, now);
      if (welcomeSentMemoryCache.size > 100) {
        const oldest = Array.from(welcomeSentMemoryCache.keys()).slice(0, 20);
        oldest.forEach(k => welcomeSentMemoryCache.delete(k));
      }

      console.log(`[Inbound Handler] 🌟 Primer contacto sin bienvenida previa. Enviando 'bienvenido_cliente_whatsaap_v4' a ${maskPhone(phone)}...`);
      const { sendTemplate_BienvenidoWhatsApp } = await import('@/lib/whatsapp');
      const welcomeResult = await sendTemplate_BienvenidoWhatsApp(phone);
      console.log(`[Inbound Handler] Resultado envío bienvenida WhatsApp:`, welcomeResult);
      if (welcomeResult.success) {
        isAutoReplyTriggered = false;
        finalBotResponse = null;
      } else {
        await releaseTemplateClaim(phone, 'bienvenido_cliente');
      }
    } catch (welcomeErr) {
      await releaseTemplateClaim(phone, 'bienvenido_cliente');
      console.error("[Inbound Handler] Error enviando bienvenida WhatsApp:", welcomeErr);
    }
  }

  // 2. Enviar respuesta automática por WhatsApp si aplica
  let replyWamid: string | null = null;
  if (isAutoReplyTriggered && finalBotResponse) {
    try {
      console.log(`[Inbound Handler] Enviando respuesta automática a ${maskPhone(phone)} ${describeText(finalBotResponse)}`);
      const waSendRes = await sendWhatsAppTextMessage(phone, finalBotResponse);
      if (waSendRes.success) {
        replyWamid = waSendRes.data?.messages?.[0]?.id || null;
      } else {
        console.error(`[Inbound Handler] Error enviando mensaje a ${maskPhone(phone)}:`, waSendRes.error);
      }
    } catch (sendErr) {
      console.error("[Inbound Handler] Excepción enviando WhatsApp automático:", sendErr);
    }
  }

  // 3. Guardar mensaje en Supabase conversations (consolidado por teléfono)
  const newMessage: Record<string, any> = {
    role_guest:   guestMsgText || null,
    role_bot:     finalBotResponse,
    role_manager: null,
    timestamp,
    ...(replyWamid ? { wamid: replyWamid, delivery_status: 'sent' } : {})
  };

  await upsertConversationMessage({
    phone,
    guestName: params.guest_name || guestBooking?.guest_name || phone,
    message: (guestMsgText || finalBotResponse) ? newMessage : null,
    defaultHumanMode: forceHuman,
    updateFields: {
      timestamp,
      booking_created: params.booking_created ?? existing?.booking_created ?? false,
      resolved:        params.resolved ?? false,
      archived:        false,
      human_mode:      forceHuman,
    }
  });

  return { success: true, isAutoReplyTriggered, finalBotResponse };
}
