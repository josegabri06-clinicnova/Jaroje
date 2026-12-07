// Solo servidor: lee de la base los precios mínimos y las fechas de temporada para aplicar las reglas de price-floors.ts
import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { PRICE_FLOORS_KEY, parsePriceFloors, type PriceFloors, type SeasonRange } from '@/lib/price-floors';

export type PriceFloorContext = { floors: PriceFloors; ranges: SeasonRange[] };

const parseJson = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

/**
 * Mínimos y temporadas en una sola consulta. Si la base no responde se lanza un error: guardar o enviar precios sin poder
 * comprobar el mínimo es justo lo que esta barrera debe evitar.
 */
export async function loadPriceFloorContext(): Promise<PriceFloorContext> {
  const { data, error } = await supabase.from('settings').select('key, value').in('key', [PRICE_FLOORS_KEY, 'season_ranges']);
  if (error) throw new Error(`No se pudieron comprobar los precios mínimos: ${error.message}`);
  const floorsRow = data?.find(r => r.key === PRICE_FLOORS_KEY);
  const rangesRow = data?.find(r => r.key === 'season_ranges');
  let ranges: SeasonRange[] = [];
  try {
    const parsed = rangesRow?.value ? parseJson(rangesRow.value) : [];
    if (Array.isArray(parsed)) ranges = parsed;
  } catch {
    ranges = [];
  }
  return { floors: parsePriceFloors(floorsRow?.value), ranges };
}
