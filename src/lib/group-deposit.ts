// "Registrar anticipo" de un grupo de habitaciones (solo servidor). Antes de escribir se verifica contra Beds24 con UNA consulta
// para todas las habitaciones, se guarda en un solo envío y se informa de cuáles quedaron registradas y cuáles no.
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getBeds24Token, syncBeds24BookingLocal, clearBeds24Cache, anticipoPaymentItem, depositsInGroupTotal, depositAfterPayment } from '@/lib/beds24';
import { beds24FetchTracked } from '@/lib/beds24-credits';

/** Campos que se usan de una reserva de Beds24 */
type Beds24Booking = { id?: unknown; price?: unknown; deposit?: unknown };
type WriteResult = { success?: boolean; message?: string; errors?: { message?: string }[] };

export type GroupDeposit = { method: string; rooms: { id: string; amount: number }[] };

type Saved = { id: string; deposit: number };
type Failed = { id: string; error: string };

const MAX_ROOMS = 30;
const cents = (n: number) => Math.round(n * 100) / 100;

/** Valida lo que manda la pantalla. null si no es un anticipo grupal correcto. */
export function parseGroupDeposit(input: unknown): GroupDeposit | null {
  const { method, rooms } = (input || {}) as { method?: unknown; rooms?: unknown };
  if (!Array.isArray(rooms) || rooms.length === 0 || rooms.length > MAX_ROOMS) return null;
  const parsed = rooms.map(r => ({ id: String(r?.id ?? ''), amount: cents(Number(r?.amount)) }));
  if (parsed.some(r => !/^\d+$/.test(r.id) || !Number.isFinite(r.amount) || r.amount < 0)) return null;
  if (new Set(parsed.map(r => r.id)).size !== parsed.length) return null;
  if (!parsed.some(r => r.amount > 0) || !anticipoPaymentItem({ amount: 1, method })) return null;
  return { method: String(method).toLowerCase(), rooms: parsed };
}

const fail = (status: number, error: string) => ({ status, body: { success: false, error, saved: [] as Saved[], failed: [] as Failed[] } });

export async function registerGroupDeposit({ method, rooms }: GroupDeposit) {
  // 1. Separar las habitaciones locales (no están en Beds24)
  const { data: localRows, error: localReadError } = await supabase
    .from('local_reservas').select('id, deposit').in('id', rooms.map(r => Number(r.id)));
  if (localReadError) return fail(500, 'No se pudieron consultar las reservas. No se ha registrado el anticipo.');
  const localDeposits = new Map((localRows || []).map(r => [String(r.id), Number(r.deposit || 0)]));
  const remote = rooms.filter(r => !localDeposits.has(r.id));

  const saved: Saved[] = [];
  const failed: Failed[] = [];

  if (remote.some(r => r.amount > 0)) {
    // 2. Verificación con Beds24: una sola consulta para todas
    const token = await getBeds24Token();
    const idsQuery = remote.map(r => `id=${r.id}`).join('&');
    const url = `https://api.beds24.com/v2/bookings?${idsQuery}&includeInvoiceItems=true`;
    const init: RequestInit = { headers: { token }, cache: 'no-store' };
    const detail = { ids: remote.map(r => r.id) };
    const readRes = await beds24FetchTracked('anticipo:verificar', 'reserva-grupo', url, init, detail);
    const current: Beds24Booking[] = (await readRes.json().catch(() => null))?.data || [];
    const byId = new Map(current.map(b => [String(b.id), b]));
    if (!readRes.ok || remote.some(r => !byId.has(r.id))) {
      return fail(502, 'No se pudieron verificar todas las habitaciones en Beds24. No se ha registrado el anticipo; reinténtalo.');
    }

    // 3. Solo se suma lo cobrado a cada habitación. Las que no reciben importe no se envían y no se redistribuye nada.
    const members = remote.map(r => byId.get(r.id) as Beds24Booking);
    const deposits = members.map(b => Number(b.deposit || 0));
    const totalPrice = members.reduce((sum, b) => sum + Number(b.price || 0), 0);
    if (depositsInGroupTotal(deposits, totalPrice) !== deposits.reduce((sum, d) => sum + d, 0)) {
      // Beds24 repite el anticipo total en cada habitación: sumar encima mostraría más dinero del cobrado
      return fail(409, 'En Beds24 este grupo tiene el mismo anticipo repetido en cada habitación. No se ha registrado nada: corregid los depósitos en Beds24 o registrad el cobro habitación por habitación.');
    }
    const payload = remote.flatMap((r, i) => r.amount > 0 ? [{
      id: Number(r.id),
      deposit: depositAfterPayment({ ...members[i], invoiceItems: [] }, r.amount),
      invoiceItems: [anticipoPaymentItem({ amount: r.amount, method })]
    }] : []);

    // 4. Guardar todo en un envío
    const post = () => fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: { token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    let writeRes: Response;
    try {
      writeRes = await post();
      if (writeRes.status === 429) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        writeRes = await post();
      }
    } catch {
      return fail(502, 'Se cortó la conexión con Beds24 al guardar. Revisa en Beds24 si el pago quedó anotado antes de repetirlo.');
    }
    if (!writeRes.ok) return fail(502, 'Beds24 rechazó el anticipo. No se ha registrado.');

    // Beds24 responde 200 aunque rechace habitaciones concretas: la respuesta viene en el mismo orden que el envío
    const body = await writeRes.json().catch(() => null);
    const results: WriteResult[] = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []);
    payload.forEach((item, i) => {
      if (results[i]?.success === false) {
        failed.push({ id: String(item.id), error: results[i].errors?.map(e => e.message).join(', ') || results[i].message || 'Rechazada por Beds24' });
      } else {
        saved.push({ id: String(item.id), deposit: item.deposit });
      }
    });

    // 5. Reflejarlo en Supabase: primero el depósito y después una relectura única de las guardadas
    if (saved.length > 0) {
      try {
        await Promise.all(saved.map(s => supabase.from('beds24_reservations')
          .update({ deposit: s.deposit, updated_at: new Date().toISOString() }).eq('id', s.id)));
        const savedQuery = saved.map(s => `id=${s.id}`).join('&');
        const syncRes = await beds24FetchTracked('anticipo:sincronizar', 'reserva-grupo',
          `https://api.beds24.com/v2/bookings?${savedQuery}&includeInvoiceItems=true`, init, { ids: saved.map(s => s.id) });
        if (syncRes.ok) {
          for (const booking of (await syncRes.json())?.data || []) await syncBeds24BookingLocal(booking);
        }
      } catch (syncErr) {
        console.error('[Anticipo grupal] Guardado en Beds24, pero falló la sincronización:', syncErr);
      }
      clearBeds24Cache();
    }
  }

  // 6. Habitaciones locales
  for (const r of rooms) {
    const before = localDeposits.get(r.id);
    if (before === undefined || r.amount <= 0) continue;
    const deposit = cents(before + r.amount);
    const { error } = await supabase.from('local_reservas').update({ deposit }).eq('id', Number(r.id));
    if (error) failed.push({ id: r.id, error: error.message });
    else saved.push({ id: r.id, deposit });
  }

  if (saved.length === 0) return fail(400, `No se registró el anticipo: ${failed.map(f => f.error).join(' | ')}`);
  return { status: 200, body: { success: true, saved, failed } };
}
