/**
 * Clave de la API de reportes (Excel). Es larga y al azar; en la base solo se guarda su huella (SHA-256), así que ni quien lea
 * la tabla `settings` puede usarla. La fila no está en las listas de la pasarela /api/db: el navegador no la lee ni la escribe.
 */
import 'server-only';
import { createHash, randomBytes } from 'crypto';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { safeEqual } from '@/lib/server-pins';

export const REPORTES_KEY = 'reportes_api_key';
export const REPORTES_USER = 'excel';
const USE_EVERY_MS = 10 * 60_000;

interface Stored { hash: string; creada: string; ultimo_uso: string | null }

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

async function read(): Promise<{ raw: string; value: Stored } | null> {
  const { data, error } = await supabase.from('settings').select('value').eq('key', REPORTES_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.value) return null;
  const value = JSON.parse(data.value) as Stored;
  return value?.hash ? { raw: data.value, value } : null;
}

export async function estadoClave(): Promise<{ activa: boolean; creada: string | null; ultimoUso: string | null }> {
  const stored = await read();
  return { activa: Boolean(stored), creada: stored?.value.creada ?? null, ultimoUso: stored?.value.ultimo_uso ?? null };
}

/** Crea una clave nueva (anula la anterior) y la devuelve: es la única vez que se puede ver */
export async function crearClave(): Promise<string> {
  const clave = randomBytes(32).toString('base64url');
  const value: Stored = { hash: sha256(clave), creada: new Date().toISOString(), ultimo_uso: null };
  const { error } = await supabase.from('settings').upsert({ key: REPORTES_KEY, value: JSON.stringify(value) }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
  return clave;
}

export async function revocarClave(): Promise<void> {
  const { error } = await supabase.from('settings').delete().eq('key', REPORTES_KEY);
  if (error) throw new Error(error.message);
}

/** ¿La cabecera `Authorization: Basic` trae el usuario y la clave vigentes? Sin clave creada, nadie entra. */
export async function claveValida(header: string): Promise<boolean> {
  const match = /^Basic\s+([A-Za-z0-9+/=_-]+)$/i.exec(header.trim());
  if (!match) return false;
  const [user, ...rest] = Buffer.from(match[1], 'base64').toString('utf8').split(':');
  const clave = rest.join(':');
  if (user.trim().toLowerCase() !== REPORTES_USER || !clave) return false;

  const stored = await read();
  if (!stored || !safeEqual(sha256(clave.trim()), stored.value.hash)) return false;

  // Último uso, como mucho cada 10 minutos. Solo si la fila no cambió entretanto: así nunca revive una clave recién revocada
  const last = stored.value.ultimo_uso ? Date.parse(stored.value.ultimo_uso) : 0;
  if (Date.now() - last > USE_EVERY_MS) {
    await supabase
      .from('settings')
      .update({ value: JSON.stringify({ ...stored.value, ultimo_uso: new Date().toISOString() }) })
      .eq('key', REPORTES_KEY)
      .eq('value', stored.raw);
  }
  return true;
}
