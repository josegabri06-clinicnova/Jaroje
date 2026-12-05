/**
 * Guardado de conversaciones sin pisarse. Todos los mensajes de un huésped viven en una fila: si dos eventos de WhatsApp
 * llegan a la vez, el segundo guardado borraría lo del primero. La columna `version` (la sube un trigger en cada cambio,
 * ver conversaciones-version.sql) permite guardar solo si la fila sigue como se leyó; si cambió, se vuelve a leer y se repite.
 * Mientras la columna no exista, se guarda como antes (sin comprobar).
 */
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';

export class ConversationConflictError extends Error {
  constructor() {
    super('La conversación cambió mientras se guardaba');
    this.name = 'ConversationConflictError';
  }
}

type VersionedRow = { id: string; version?: number | null };

/** Actualiza la fila solo si nadie la cambió desde que se leyó. Si cambió, lanza ConversationConflictError. */
export async function updateConversationIfUnchanged(row: VersionedRow, payload: Record<string, unknown>): Promise<void> {
  let query = supabase.from('conversations').update(payload).eq('id', row.id);
  if (typeof row.version === 'number') query = query.eq('version', row.version);
  const { data, error } = await query.select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new ConversationConflictError();
}

/** Borra filas duplicadas ya fusionadas, salvo las que hayan cambiado entretanto (se fusionarán la próxima vez). */
export async function deleteMergedConversations(rows: VersionedRow[]): Promise<void> {
  for (const row of rows) {
    if (!row.id) continue;
    let query = supabase.from('conversations').delete().eq('id', row.id);
    if (typeof row.version === 'number') query = query.eq('version', row.version);
    await query;
  }
}

const MAX_ATTEMPTS = 10;

/** Repite `work` (que debe volver a LEER las filas) mientras otro guardado se le adelante. */
export async function retryOnConflict<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (!(err instanceof ConversationConflictError) || attempt >= MAX_ATTEMPTS) throw err;
      // Espera corta y aleatoria para que los que chocaron no vuelvan a la vez
      await new Promise(resolve => setTimeout(resolve, Math.random() * 100 * attempt));
    }
  }
}
