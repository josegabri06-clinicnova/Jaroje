import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { throttleHit, throttleClear } from '@/lib/guest-throttle';
import { clientIp as getClientIp } from '@/lib/server-pins';

export const dynamic = 'force-dynamic';

// Límite de intentos compartido entre copias del servidor: por IP, 5 en 15 minutos y bloqueo de 15 minutos. Se cuenta ANTES de
// comprobar la llave. No hay tope global a propósito: cualquiera podría gastarlo y dejar sin acceso de recuperación al administrador.
const RECOVERY_BY_IP = { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);

    if (!(await throttleHit(`recovery:ip:${clientIp}`, RECOVERY_BY_IP))) {
      return NextResponse.json(
        { success: false, error: 'Demasiados intentos fallidos. Por seguridad, intente nuevamente en 15 minutos.' },
        { status: 429 }
      );
    }

    const { recoveryKey } = await request.json();

    if (!recoveryKey || typeof recoveryKey !== 'string' || !recoveryKey.trim()) {
      return NextResponse.json({ success: false, error: 'Por favor, ingresa la Llave de Recuperación Maestra.' }, { status: 400 });
    }

    // 1. Obtener la llave maestra registrada: primero variable de entorno de servidor, luego settings
    const envKey = process.env.ADMIN_RECOVERY_KEY?.trim();
    let expectedKey = envKey;

    if (!expectedKey) {
      const { data: dbKeyRow, error: dbKeyError } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'admin_recovery_key')
        .maybeSingle();

      if (dbKeyError) {
        return NextResponse.json({ success: false, error: `Error en base de datos: ${dbKeyError.message}` }, { status: 500 });
      }

      expectedKey = dbKeyRow?.value?.trim();
    }

    // Si no hay llave configurada ni en env ni en base de datos, fallar de forma cerrada (Fail-Closed)
    if (!expectedKey) {
      console.error('[verify-recovery-key] Llave de recuperación maestra no configurada en env ni en DB.');
      return NextResponse.json(
        { success: false, error: 'La llave de recuperación no ha sido configurada en el servidor. Contacte al administrador del sistema.' },
        { status: 500 }
      );
    }

    // 2. Comparación en tiempo constante para mitigar ataques de temporización (timing attacks)
    const inputHash = crypto.createHash('sha256').update(recoveryKey.trim()).digest();
    const expectedHash = crypto.createHash('sha256').update(expectedKey).digest();

    if (!crypto.timingSafeEqual(inputHash, expectedHash)) {
      return NextResponse.json({ success: false, error: 'La Llave de Recuperación Maestra es incorrecta.' }, { status: 401 });
    }

    // Clave correcta -> limpiar intentos fallidos
    await throttleClear(`recovery:ip:${clientIp}`);

    // 3. Emitir la sesión de administrador (el PIN nunca se devuelve al navegador)
    const { createSessionToken, SESSION_COOKIE_NAME, SESSION_DURATION_SECONDS } = await import('@/lib/session');
    const sessionToken = await createSessionToken('admin');

    const res = NextResponse.json({
      success: true,
      role: 'admin',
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

    return res;
  } catch (error: any) {
    console.error('Error verifying master recovery key:', error);
    return NextResponse.json({ success: false, error: error.message || 'Error interno del servidor' }, { status: 500 });
  }
}
