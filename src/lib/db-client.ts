import { PostgrestClient } from '@supabase/postgrest-js';

/**
 * Cliente de base de datos para el NAVEGADOR que pasa por la pasarela del servidor (/api/db) en vez de hablar con
 * Supabase directamente con la clave pública. Se usa igual que el cliente de siempre (`.from('tabla').select()...`),
 * así que las páginas casi no cambian: solo cambia cómo se crea el cliente.
 *
 * Usa solo la parte de consultas de Supabase (postgrest-js). La librería completa (supabase-js) añade inicio de sesión,
 * tiempo real y almacenamiento, que aquí no se usan y pesaban unos 47 KB comprimidos en cada pantalla.
 *
 * - La petición lleva la cookie de sesión (misma web) y una cabecera propia que la pasarela exige.
 * - No sirve para tiempo real (`.channel()`): el de room_status (Staff y Recepción) usa su propio cliente con la clave pública.
 * - Storage: la pasarela solo acepta /rest/v1/<tabla> y lo rechazaba, así que `storage` devuelve ese mismo error sin salir a la red
 *   (Equipo lo usa para adjuntar un documento a un pago y ya lo trata como error: guarda el pago sin adjunto).
 */
const STORAGE_NOT_ALLOWED = { message: 'Storage no está disponible desde el navegador (la pasarela solo acepta tablas).' };

/* eslint-disable @typescript-eslint/no-unused-vars */
const storage = {
  from: (_bucket: string) => ({
    upload: async (_path: string, _file: unknown) => ({ data: null, error: STORAGE_NOT_ALLOWED }),
    getPublicUrl: (_path: string) => ({ data: { publicUrl: '' } }),
  }),
};
/* eslint-enable @typescript-eslint/no-unused-vars */

export function createDbClient() {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const client = new PostgrestClient(`${origin}/api/db/rest/v1`, {
    schema: 'public',
    headers: { 'x-jaroje-db': '1' },
    fetch: (input, init) => fetch(input, { ...init, credentials: 'same-origin', cache: 'no-store' }),
  });
  return Object.assign(client, { storage });
}
