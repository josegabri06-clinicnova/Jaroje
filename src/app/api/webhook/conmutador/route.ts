import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { sendTemplate_BienvenidoConmutador, normalizePhone, isSpanishOrLatamPhone, findConversationsByPhone, upsertConversationMessage } from '@/lib/whatsapp';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { maskPhone } from '@/lib/log-mask';
import { throttleHit } from '@/lib/guest-throttle';

export const dynamic = 'force-dynamic';

// Tope de envíos automáticos pedidos SIN contraseña (las llamadas reales rondan las 10 al día como mucho)
const UNAUTHENTICATED_SENDS = { max: 40, windowMs: 24 * 60 * 60_000, lockMs: 24 * 60 * 60_000 };

/**
 * Webhook del Conmutador / PBX Telefónico.
 * Cuando un cliente llama a las líneas del hotel, este endpoint recibe la llamada entrante y
 * dispara automáticamente la plantilla de WhatsApp:
 * - 'bienvenido_cliente_final_v2' en Español ('es') para números de Latinoamérica o España.
 * - 'bienvenido_cliente_final_v2' en Inglés ('en') para números del resto del mundo.
 */
async function processConmutadorCall(req: Request) {
  try {
    const url = new URL(req.url);
    const expectedSecret = process.env.CONMUTADOR_WEBHOOK_SECRET?.trim();
    const incomingSecret = (url.searchParams.get('token') || req.headers.get('x-webhook-secret') || '').trim();

    // La contraseña va en la dirección (?token=...), que cualquier centralita admite. Con CONMUTADOR_TOKEN_ENFORCE=true se
    // rechaza todo lo que no la traiga. Sin esa variable (modo observación, mientras se configura la centralita) la llamada se
    // registra igual, pero la respuesta no devuelve datos y los envíos automáticos tienen un tope diario.
    let authenticated = false;
    if (expectedSecret && incomingSecret) {
      const expectedHash = crypto.createHash('sha256').update(expectedSecret).digest();
      const incomingHash = crypto.createHash('sha256').update(incomingSecret).digest();
      if (!crypto.timingSafeEqual(expectedHash, incomingHash)) {
        return NextResponse.json({ error: 'Unauthorized conmutador webhook' }, { status: 401 });
      }
      authenticated = true;
    }
    if (!authenticated) {
      if (process.env.CONMUTADOR_TOKEN_ENFORCE === 'true') {
        console.warn('[Webhook Conmutador] Rechazado: llega sin contraseña.');
        return NextResponse.json({ error: 'Unauthorized conmutador webhook' }, { status: 401 });
      }
      console.warn('[Webhook Conmutador] Llega sin contraseña (modo observación).');
    }
    // La contraseña nunca se guarda con la llamada
    const query = Object.fromEntries(url.searchParams);
    delete query.token;

    let rawPhone = '';
    let callerName = '';
    const qPhone = url.searchParams.get('phone') || 
                   url.searchParams.get('from') || 
                   url.searchParams.get('caller') || 
                   url.searchParams.get('Caller') || 
                   url.searchParams.get('From') || 
                   url.searchParams.get('ani') || 
                   url.searchParams.get('numero') || 
                   url.searchParams.get('telefono');
    const qName = url.searchParams.get('name') || 
                  url.searchParams.get('caller_name') || 
                  url.searchParams.get('CallerName');

    if (qPhone) {
      rawPhone = qPhone;
      callerName = qName || '';
    }

    if (!rawPhone && req.method === 'POST') {
      const contentType = req.headers.get('content-type') || '';
      if (contentType.includes('application/json') || contentType.includes('text/plain')) {
        try {
          const body = await req.json();
          
          // Grandstream UCM envía un array de objetos CDR: [ { "src": "...", "dst": "...", "clid": "..." } ]
          // o un objeto con propiedad cdr: { "cdr": [ { ... } ] }
          // o si n8n envía el webhook con la propiedad body: { "body": [ { "src": ... } ] }
          let item = body;
          if (body && body.body) {
            item = body.body;
          }
          if (Array.isArray(item) && item.length > 0) {
            item = item[0];
          } else if (item && Array.isArray(item.cdr) && item.cdr.length > 0) {
            item = item.cdr[0];
          } else if (item && typeof item.cdr === 'object' && item.cdr !== null) {
            item = item.cdr;
          }

          if (item && typeof item === 'object') {
            // Teléfono: Grandstream usa 'ani', 'src' o 'caller_id_number' o 'clid'
            rawPhone = item.ani || item.src || item.caller_id_number || item.cid_num || 
                       item.phone || item.from || item.caller || item.caller_id || 
                       item.Caller || item.From || item.numero || item.telefono || 
                       item.contact || item.data?.ani || item.data?.phone || item.data?.caller || '';

            // Nombre: Grandstream usa 'caller_name', 'caller_id_name', o viene dentro de 'clid'
            callerName = item.caller_name || item.caller_id_name || item.name || 
                         item.CallerName || item.nombre || item.data?.caller_name || '';

            // Si viene el campo 'clid' (Caller ID) con formato: "Nombre Huésped" <9581168698>
            if (item.clid && typeof item.clid === 'string') {
              const clidMatch = item.clid.match(/"?([^"<]*)"?\s*<([^>]+)>/);
              if (clidMatch) {
                if (!callerName && clidMatch[1]?.trim()) {
                  callerName = clidMatch[1].trim();
                }
                if (!rawPhone && clidMatch[2]?.trim()) {
                  rawPhone = clidMatch[2].trim();
                }
              } else if (!rawPhone) {
                const digits = item.clid.replace(/[^\d+]/g, '');
                if (digits.length >= 7) rawPhone = digits;
              }
            }

            // Metadatos de Grandstream
            if (item.disposition) (url as any)._disposition = item.disposition;
            if (item.duration) (url as any)._duration = item.duration;
            if (item.dst) (url as any)._dst = item.dst;
          }
        } catch (jsonErr) {
          console.warn("[Webhook Conmutador] No se pudo parsear JSON:", jsonErr);
        }
      } else if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
        try {
          const formData = await req.formData();
          rawPhone = (formData.get('ani') || formData.get('src') || formData.get('caller_id_number') ||
                      formData.get('phone') || formData.get('from') || formData.get('caller') || 
                      formData.get('Caller') || formData.get('From') || formData.get('numero') || 
                      formData.get('telefono')) as string || '';
          callerName = (formData.get('caller_name') || formData.get('caller_id_name') ||
                        formData.get('name') || formData.get('CallerName') || formData.get('nombre')) as string || '';
        } catch (formErr) {
          console.warn("[Webhook Conmutador] No se pudo parsear FormData:", formErr);
        }
      }
    }

    // Filtrar llamadas internas entre extensiones del conmutador (ej. Ext 101 llamando a 102)
    const rawDigits = (rawPhone || '').replace(/\D/g, '');
    if (rawDigits.length > 0 && rawDigits.length < 7) {
      console.log(`[Webhook Conmutador] Llamada interna entre extensiones (${maskPhone(rawPhone)}). Ignorada para plantillas de clientes.`);
      return NextResponse.json({
        success: true,
        message: 'Llamada interna entre extensiones del conmutador ignorada.',
        internal: true,
        src: rawPhone
      }, { status: 200 });
    }

    const cleanPhone = normalizePhone(rawPhone);
    if (!cleanPhone) {
      // Si es un test de conectividad del conmutador Grandstream, ping o verificación HTTP
      return NextResponse.json({
        success: true,
        message: 'Endpoint de Conmutador Jaroje activo y listo para recibir llamadas.',
        status: 'ready'
      }, { status: 200 });
    }

    // Resolver nombre del llamante si ya es huésped en el sistema
    let resolvedCallerName = callerName ? callerName.trim() : '';
    if (!resolvedCallerName) {
      try {
        const { data: localGuest } = await supabase
          .from('local_reservas')
          .select('guest_name')
          .or(`phone.ilike.%${cleanPhone}%,phone.ilike.%${cleanPhone.slice(-10)}%`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (localGuest?.guest_name) {
          resolvedCallerName = localGuest.guest_name;
        } else {
          const { primary: convGuest } = await findConversationsByPhone(cleanPhone);
          if (convGuest?.guest_name && convGuest.guest_name !== cleanPhone) {
            resolvedCallerName = convGuest.guest_name;
          }
        }
      } catch (lookupErr) {
        console.warn("[Webhook Conmutador] Error buscando nombre de huésped:", lookupErr);
      }
    }

    // Detectar idioma según prefijo telefónico
    const isLatamOrSpain = isSpanishOrLatamPhone(cleanPhone);
    const lang = isLatamOrSpain ? 'es' : 'en';

    console.log(`[Webhook Conmutador] 📞 Llamada entrante de ${maskPhone(cleanPhone)} (Lang: ${lang}). Registrando en conmutador_calls...`);

    // 1. Guardar llamada en la tabla conmutador_calls para el nuevo módulo /llamadas
    let callRecord: any = null;
    try {
      const { data: inserted, error: insertErr } = await supabase
        .from('conmutador_calls')
        .insert([{
          phone: cleanPhone,
          caller_name: resolvedCallerName || null,
          status: 'nueva',
          raw_data: {
            rawPhone,
            originalCallerName: callerName,
            resolvedName: resolvedCallerName,
            disposition: (url as any)._disposition || 'COMPLETED',
            duration: (url as any)._duration || 0,
            extension: (url as any)._dst || null,
            ip: req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || 'unknown',
            userAgent: req.headers.get('user-agent') || 'unknown',
            method: req.method,
            query,
            authenticated,
            timestamp: new Date().toISOString()
          },
          created_at: new Date().toISOString()
        }])
        .select()
        .single();

      if (insertErr) {
        console.error("[Webhook Conmutador] Error insertando en conmutador_calls:", insertErr);
      } else {
        callRecord = inserted;
      }
    } catch (cErr) {
      console.error("[Webhook Conmutador] Excepción insertando en conmutador_calls:", cErr);
    }

    // 2. Registrar en employee_logs para notificaciones en vivo
    try {
      await supabase.from('employee_logs').insert([{
        employee_num: 'conmutador',
        employee_name: resolvedCallerName || cleanPhone,
        department: 'recepcion',
        module: 'llamadas',
        action: 'conmutador_call_received',
        room: 'Conmutador',
        details: JSON.stringify({
          text: `📞 Nueva llamada recibida de ${resolvedCallerName ? `${resolvedCallerName} (${cleanPhone})` : cleanPhone}. Registrada en módulo de Llamadas.`,
          callId: callRecord?.id,
          phone: cleanPhone,
          callerName: resolvedCallerName
        }),
        created_at: new Date().toISOString()
      }]);
    } catch (logErr) {
      console.error("[Webhook Conmutador] Error guardando log en employee_logs:", logErr);
    }

    // 3. Intento de envío automático de plantilla por API (con protección anti-spam de 15 min)
    let sendResult: any = { success: false, note: 'Pendiente de envío manual desde /llamadas' };

    // Cooldown anti-spam: Si ya se envió plantilla a este número en los últimos 15 min,
    // registramos la llamada en el dashboard pero no duplicamos WhatsApp ni cobros de Meta.
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data: recentSent } = await supabase
      .from('conmutador_calls')
      .select('id, template_sent_at')
      .eq('phone', cleanPhone)
      .eq('status', 'plantilla_enviada')
      .gte('template_sent_at', fifteenMinutesAgo)
      .limit(1);

    if (recentSent && recentSent.length > 0) {
      console.log(`[Webhook Conmutador] ⏳ Cooldown activo para ${maskPhone(cleanPhone)}: Plantilla ya enviada hace < 15 min. No se reenvía.`);
      sendResult = { success: true, cooldown: true, note: 'Llamada registrada. Plantilla no duplicada por cooldown de 15 min.' };
      if (callRecord?.id) {
        await supabase
          .from('conmutador_calls')
          .update({
            status: 'cooldown_activo',
            notes: 'Plantilla no duplicada: el huésped ya recibió bienvenida hace menos de 15 minutos.'
          })
          .eq('id', callRecord.id);
      }
    } else if (!authenticated && !(await throttleHit('conmutador:sin-token', UNAUTHENTICATED_SENDS))) {
      console.warn('[Webhook Conmutador] Tope de envíos sin contraseña alcanzado: la llamada queda para envío manual.');
    } else {
      try {
        sendResult = await sendTemplate_BienvenidoConmutador(cleanPhone, resolvedCallerName, lang);
        if (sendResult?.success && callRecord?.id) {
          await supabase
            .from('conmutador_calls')
            .update({
              status: 'plantilla_enviada',
              template_sent: 'bienvenido_cliente_final_v2',
              template_sent_at: new Date().toISOString()
            })
            .eq('id', callRecord.id);
        }
      } catch (waErr: any) {
        console.warn("[Webhook Conmutador] Envío automático no disponible o cuenta Meta pausada:", waErr?.message);
      }
    }

    // 4. Asegurar registro inicial consolidado en conversations
    try {
      const nowCallIso = new Date().toISOString();
      const welcomeMsg = {
        role_guest: null,
        role_bot: `[Llamada recibida en conmutador telefónico]`,
        role_manager: null,
        timestamp: nowCallIso
      };

      await upsertConversationMessage({
        phone: cleanPhone,
        guestName: resolvedCallerName || cleanPhone,
        message: welcomeMsg,
        defaultHumanMode: false,
        updateFields: { timestamp: nowCallIso }
      });
    } catch (convErr) {
      console.error("[Webhook Conmutador] Error actualizando conversations:", convErr);
    }

    // Sin contraseña no se devuelve nada de la llamada (el nombre sale de nuestras reservas)
    if (!authenticated) return NextResponse.json({ success: true, message: 'Llamada registrada.' });

    return NextResponse.json({
      success: true,
      callId: callRecord?.id,
      phone: cleanPhone,
      callerName: resolvedCallerName,
      language: lang,
      template: 'bienvenido_cliente_final_v2',
      sendResult
    });
  } catch (err: any) {
    console.error("[Webhook Conmutador] Excepción no controlada:", err);
    return NextResponse.json({ success: false, error: 'Error interno' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  return processConmutadorCall(req);
}

export async function GET(req: Request) {
  return processConmutadorCall(req);
}
