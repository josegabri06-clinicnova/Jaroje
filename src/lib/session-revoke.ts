/**
 * Cierra las sesiones de uno o varios roles subiendo su versión (ver session.ts). Las cookies ya emitidas dejan de valer
 * en cuanto cada servidor refresca su copia (máximo 15 s); quien vuelva a entrar con el PIN recibe una sesión nueva.
 * La versión es la hora en milisegundos, así dos cierres seguidos nunca repiten número.
 */
import { supabaseAdmin } from '@/lib/supabase-admin';
import { forgetSessionVersions, sessionVersionKey, type SessionPayload } from '@/lib/session';

export const ALL_ROLES: SessionPayload['role'][] = ['admin', 'recepcion', 'staff_limpieza', 'staff_mantenimiento', 'staff_inventario'];

/** Devuelve cuántos roles se anularon (0 si no había nada que anular o la base falló). */
export async function revokeSessions(roles: string[]): Promise<number> {
  if (roles.length === 0) return 0;
  const version = String(Date.now());
  const { error } = await supabaseAdmin
    .from('settings')
    .upsert(roles.map(role => ({ key: sessionVersionKey(role), value: version })), { onConflict: 'key' });
  forgetSessionVersions();
  if (error) {
    console.error('[session-revoke] No se pudo anular sesiones:', error.message);
    return 0;
  }
  return roles.length;
}
