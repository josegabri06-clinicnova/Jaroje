import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { tryPinAttempt, pinAttemptSucceeded } from '@/lib/login-throttle';
import { readKnownDevice, rememberDevice } from '@/lib/known-device';
import { clientIp } from '@/lib/server-pins';
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_DURATION_SECONDS, SessionPayload } from '@/lib/session';

export const dynamic = 'force-dynamic';

const DB_KEY_MAP: Record<string, string> = {
  admin: 'pin_admin',
  staff_limpieza: 'pin_limpieza',
  staff_mantenimiento: 'pin_mantenimiento',
  recepcion: 'pin_recepcion',
  staff_inventario: 'pin_inventario',
};

export async function POST(req: Request) {
  try {
    const ip = clientIp(req);

    const body = await req.json().catch(() => ({}));
    const { pin, role } = body;

    if (!pin || !role || typeof pin !== 'string') {
      return NextResponse.json({ success: false, error: 'PIN y rol son requeridos.' }, { status: 400 });
    }

    const cleanPin = pin.trim();
    const cleanRole = String(role).trim() as SessionPayload['role'];

    if (!Object.prototype.hasOwnProperty.call(DB_KEY_MAP, cleanRole)) {
      return NextResponse.json({ success: false, error: 'Rol inválido especificado.' }, { status: 400 });
    }

    // Cada intento se cuenta antes de comprobar el PIN (así una ráfaga simultánea no se cuela)
    const device = readKnownDevice(req, cleanRole);
    if (!(await tryPinAttempt(cleanRole, ip, device))) {
      return NextResponse.json({
        success: false,
        error: 'Demasiados intentos fallidos. Acceso bloqueado temporalmente.'
      }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '900' } });
    }

    // 1. Obtener el PIN activo estrictamente desde Supabase settings o variable de entorno (Fail-Closed)
    const dbKey = DB_KEY_MAP[cleanRole];
    let expectedPin = '';

    const { data: row } = await supabaseAdmin
      .from('settings')
      .select('value')
      .eq('key', dbKey)
      .maybeSingle();

    if (row?.value && String(row.value).trim()) {
      expectedPin = String(row.value).trim();
    } else {
      // Si la fila no existe aún en settings, consultar variable de entorno correspondiente
      const envPin = cleanRole === 'admin' 
        ? process.env.ADMIN_PIN 
        : cleanRole === 'recepcion' 
        ? process.env.RECEPCION_PIN 
        : cleanRole === 'staff_limpieza' 
        ? process.env.STAFF_LIMPIEZA_PIN 
        : cleanRole === 'staff_inventario'
        ? process.env.STAFF_INVENTARIO_PIN
        : process.env.STAFF_MANTENIMIENTO_PIN;

      if (envPin && envPin.trim()) {
        expectedPin = envPin.trim();
      }
    }

    if (!expectedPin) {
      console.error(`[API Auth Login] ❌ El PIN para el rol '${cleanRole}' no está configurado en settings (${dbKey}) ni en variables de entorno.`);
      return NextResponse.json({
        success: false,
        error: 'Credenciales del sistema no configuradas en el servidor.'
      }, { status: 500 });
    }

    // 2. Comparación en tiempo constante para mitigar ataques de temporización
    const expectedHash = crypto.createHash('sha256').update(expectedPin).digest();
    const providedHash = crypto.createHash('sha256').update(cleanPin).digest();

    if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
      return NextResponse.json({ success: false, error: 'PIN incorrecto.' }, { status: 401 });
    }

    // Acierto: se limpian los contadores que correspondan (ver login-throttle)
    await pinAttemptSucceeded(cleanRole, ip, device);

    // 3. Generar token de sesión firmado criptográficamente
    const sessionToken = await createSessionToken(cleanRole);

    // 4. Crear respuesta con Cookie HttpOnly segura (NUNCA devolviendo el PIN en el JSON)
    const res = NextResponse.json({
      success: true,
      role: cleanRole,
    });

    res.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: sessionToken,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_DURATION_SECONDS,
    });
    rememberDevice(res, cleanRole, device);

    return res;
  } catch (err: any) {
    console.error('[API Auth Login] Error procesando inicio de sesión:', err);
    return NextResponse.json({ success: false, error: 'Error interno en el servidor.' }, { status: 500 });
  }
}
