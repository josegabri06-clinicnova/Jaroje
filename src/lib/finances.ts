import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { isTestGuest, refundsOnCancel } from '@/lib/cancellation-policy';
import { extractBookingIdsFromDescription, replaceBookingId, stripNonBookingNumbers } from '@/lib/finance-ids';
import { addToAccountBalance, balanceEffect } from '@/lib/ota-accounts';

export { extractBookingIdsFromDescription };

/** Canal, nombre y llegada de una reserva (Beds24 o local). Lanza si la base no responde. */
async function findReservation(id: string): Promise<{ channel: string | null; guest_name: string | null; check_in: string | null } | null> {
  const b24 = await supabase.from('beds24_reservations').select('channel, guest_name, check_in').eq('id', id).maybeSingle();
  if (b24.error) throw b24.error;
  if (b24.data || !/^\d{1,9}$/.test(id)) return b24.data;
  const local = await supabase.from('local_reservas').select('channel, guest_name, check_in').eq('id', Number(id)).maybeSingle();
  if (local.error) throw local.error;
  return local.data;
}

/** IDs de las reservas de prueba (Beds24 y locales), por páginas */
export async function getTestReservationIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const table of ['beds24_reservations', 'local_reservas']) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select('id').ilike('guest_name', '%prueba%').order('id').range(from, from + 999);
      if (error) throw error;
      (data || []).forEach((r: { id: string | number }) => ids.add(String(r.id)));
      if (!data || data.length < 1000) break;
    }
  }
  return ids;
}

/**
 * Normaliza y escapa un string para su uso seguro en expresiones regulares.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Comprueba de manera estricta si una descripción de movimiento financiero
 * corresponde al ID de una reserva específica para evitar falsos positivos
 * (colisiones con número de empleado, habitación o sobre).
 */
export function matchesBookingFinance(description: string, bookingId: string | number): boolean {
  if (!description || !bookingId) return false;
  const strId = String(bookingId).trim();
  if (!strId) return false;

  const cleaned = stripNonBookingNumbers(description);
  const escaped = escapeRegex(strId);

  // 1. Formatos explícitos de reserva:
  // - [Reservas B24: ..., 12345, ...] o [Reserva B24: 12345] o [Beds24: 12345]
  // - (ID: 12345) o (IDs: 12345, 12346) o (ID Local: 12345)
  // - [Reserva Local: 12345]
  const explicitBookingRegex = new RegExp(
    `(?:\\[(?:Reservas? B24|Beds24|Reserva Local):[^\\]]*\\b${escaped}\\b[^\\]]*\\]|\\(IDs?:[^\\)]*\\b${escaped}\\b[^\\)]*\\)|\\(ID Local:\\s*${escaped}\\))`,
    'i'
  );
  if (explicitBookingRegex.test(cleaned)) {
    return true;
  }

  // 2. Si el ID de reserva tiene 6 o más dígitos (típico de Beds24 como 88222928, 95676021),
  // permitir búsqueda con prefijo estricto de reserva:
  if (strId.length >= 6) {
    const generalPrefixRegex = new RegExp(`(?:\\bID:\\s*|\\bB24:\\s*|\\bReserva\\s*#?\\s*)${escaped}\\b`, 'i');
    return generalPrefixRegex.test(cleaned);
  }

  return false;
}

const MOVED_NOTE = '[Traspasado de una habitación cancelada]';

/**
 * Cuando se cancela una habitación de un grupo y su anticipo pasa a otra, ese dinero no se devuelve: sus movimientos pasan a nombre
 * de la habitación que sigue, con el mismo importe y la misma cuenta. Así ni la cancelación ni las sincronizaciones con Beds24
 * los encuentran bajo la reserva cancelada y los borran.
 */
export async function moveBookingFinances(fromId: string | number, toId: string | number): Promise<void> {
  const from = String(fromId).trim();
  const to = String(toId).trim();
  const { data, error } = await supabase.from('finances').select('id, description').ilike('description', `%${from}%`);
  if (error) {
    console.error(`[moveBookingFinances] No se pudieron leer los movimientos de ${from}:`, error.message);
    return;
  }

  for (const record of data || []) {
    const description = String(record.description || '');
    if (!matchesBookingFinance(description, from)) continue;
    const moved = replaceBookingId(description, from, to);
    const { error: updErr } = await supabase
      .from('finances')
      .update({ description: moved.includes(MOVED_NOTE) ? moved : `${moved} ${MOVED_NOTE}` })
      .eq('id', record.id);
    if (updErr) console.error(`[moveBookingFinances] No se pudo pasar el movimiento ${record.id} de ${from} a ${to}:`, updErr.message);
  }
}

export interface RevertedFinanceResult {
  success: boolean;
  bookingId: string;
  deletedCount: number;
  totalIngresosRevertidos: number;
  totalGastosRevertidos: number;
  revertedRecords: any[];
  error?: string;
}

/**
 * REGLA DE NEGOCIO ESTRICTA:
 * Cuando una reserva se cancela, y al huésped se le devuelve el dinero (ver cancellation-policy), se deben eliminar sus transacciones 
 * de la sección finanzas y revertir el saldo de las cuentas bancarias/efectivo asociadas
 * para que no haya descuadre contable. ÚNICAMENTE DE RESERVAS CANCELADAS.
 * 
 * Si una transacción financiera contiene múltiples reservas (grupo consolidado) y solo se
 * cancela 1 habitación del grupo, se revierte únicamente la parte proporcional correspondiente
 * a esa habitación y se ajusta el saldo restante de la transacción, conservando intactas las
 * habitaciones que continúan activas.
 *
 * @param bookingId ID de la reserva cancelada (Beds24 o Local)
 * @param reason Motivo o contexto de la cancelación para la bitácora de auditoría
 */
export async function deleteCancelledReservationFinances(
  bookingId: string | number,
  reason: string = 'Cancelación de reserva',
  cancelledAt?: string | null
): Promise<RevertedFinanceResult> {
  const strId = String(bookingId || '').trim();
  if (!strId) {
    return {
      success: false,
      bookingId: '',
      deletedCount: 0,
      totalIngresosRevertidos: 0,
      totalGastosRevertidos: 0,
      revertedRecords: [],
      error: 'ID de reserva vacío o inválido'
    };
  }

  try {
    // 1. Buscar transacciones en 'finances' que contengan el ID de la reserva en su descripción
    const { data: candidates, error: searchErr } = await supabase
      .from('finances')
      .select('*')
      .ilike('description', `%${strId}%`);

    if (searchErr) {
      console.error(`[deleteCancelledReservationFinances] Error buscando finanzas para ID ${strId}:`, searchErr);
      return {
        success: false,
        bookingId: strId,
        deletedCount: 0,
        totalIngresosRevertidos: 0,
        totalGastosRevertidos: 0,
        revertedRecords: [],
        error: searchErr.message
      };
    }

    if (!candidates || candidates.length === 0) {
      console.log(`[deleteCancelledReservationFinances] No existen movimientos financieros para la reserva ${strId}.`);
      return {
        success: true,
        bookingId: strId,
        deletedCount: 0,
        totalIngresosRevertidos: 0,
        totalGastosRevertidos: 0,
        revertedRecords: []
      };
    }

    // 2. Filtrado estricto con regex para asegurar correspondencia exacta del ID
    const matchingRecords = candidates.filter(rec => matchesBookingFinance(rec.description || '', strId));

    if (matchingRecords.length === 0) {
      console.log(`[deleteCancelledReservationFinances] Se encontraron candidatos para ${strId} pero ninguno coincidió con la regla exacta de ID.`);
      return {
        success: true,
        bookingId: strId,
        deletedCount: 0,
        totalIngresosRevertidos: 0,
        totalGastosRevertidos: 0,
        revertedRecords: []
      };
    }

    // Fuera de plazo la plataforma no devuelve nada: el dinero sigue siendo del hotel y sus movimientos se quedan.
    // Las reservas de prueba se borran siempre.
    const reservation = await findReservation(strId);
    if (reservation && !isTestGuest(reservation.guest_name)
      && !refundsOnCancel({ channel: reservation.channel, checkIn: reservation.check_in, cancelledAt })) {
      console.log(`[deleteCancelledReservationFinances] Reserva ${strId} (${reservation.channel}) cancelada fuera de plazo: se conservan ${matchingRecords.length} movimiento(s).`);
      return {
        success: true,
        bookingId: strId,
        deletedCount: 0,
        totalIngresosRevertidos: 0,
        totalGastosRevertidos: 0,
        revertedRecords: []
      };
    }

    console.log(`[deleteCancelledReservationFinances] 🗑️ Procesando ${matchingRecords.length} transacción(es) de finanzas para la reserva cancelada ${strId}...`);

    let totalIngresos = 0;
    let totalGastos = 0;
    const revertedRecords: any[] = [];

    // El grupo de la cuenta dice si el cargo sumó o restó. Se lee antes de tocar nada: si falla, no se cambia nada
    const { data: accounts, error: accountsErr } = await supabase.from('accounts').select('id, group_type');
    if (accountsErr) throw accountsErr;

    // 3. Revertir saldo de cuentas y eliminar o ajustar cada registro
    for (const record of matchingRecords) {
      const amount = Number(record.amount || 0);
      const allIdsInRecord = extractBookingIdsFromDescription(record.description || '');

      let isPartialGroupReversal = false;
      let cancelShare = amount;

      if (allIdsInRecord.length > 1) {
        const otherIds = allIdsInRecord.filter(id => id !== strId);

        const { data: b24Active } = await supabase
          .from('beds24_reservations')
          .select('id, status')
          .in('id', otherIds);

        const { data: localActive } = await supabase
          .from('local_reservas')
          .select('id, status')
          .in('id', otherIds);

        const activeOtherIds = new Set<string>();
        (b24Active || []).forEach((b: any) => {
          if (String(b.status) !== '0' && b.status !== 'cancelled') activeOtherIds.add(String(b.id));
        });
        (localActive || []).forEach((l: any) => {
          if (l.status !== 'cancelled') activeOtherIds.add(String(l.id));
        });

        if (activeOtherIds.size > 0) {
          isPartialGroupReversal = true;
          cancelShare = Math.round(amount / allIdsInRecord.length);
          console.log(`[deleteCancelledReservationFinances] ℹ️ Transacción grupal detectada (${allIdsInRecord.join(', ')}). Cancelando únicamente la cuota de la Hab ${strId} ($${cancelShare} de $${amount}). Habitaciones activas restantes: ${Array.from(activeOtherIds).join(', ')}.`);
        }
      }

      const amountToRevert = isPartialGroupReversal ? cancelShare : amount;

      let balanceChange = 0; // lo que de verdad cambió el saldo: al reactivar se aplica lo contrario
      if (record.account_id && amountToRevert > 0) {
        const account = accounts?.find((a) => a.id === record.account_id);
        const revertChange = -balanceEffect({ type: record.type, amount: amountToRevert, description: record.description }, account);
        const newBalance = await addToAccountBalance(supabase, record.account_id, revertChange);
        if (newBalance !== null) {
          balanceChange = revertChange;
          console.log(`[deleteCancelledReservationFinances] Saldo de cuenta ${record.account_id} revertido: ${revertChange >= 0 ? '+' : ''}${revertChange} -> $${newBalance}`);
        }
      }

      if (record.type === 'ingreso') {
        totalIngresos += amountToRevert;
      } else if (record.type === 'gasto') {
        totalGastos += amountToRevert;
      }

      if (isPartialGroupReversal) {
        // 4A. Actualizar registro grupal conservando las demás habitaciones
        const remainingAmount = Math.max(0, amount - cancelShare);
        const cleanDesc = (record.description || '')
          .replace(new RegExp(`\\b${escapeRegex(strId)}\\b[,\\s]*`, 'g'), '')
          .replace(/,\s*\]/, ']')
          .trim();
        const updatedDesc = `${cleanDesc} [Ajuste Cancelación Hab ID ${strId}: -$${cancelShare}]`;

        const { error: updErr } = await supabase
          .from('finances')
          .update({
            amount: remainingAmount,
            description: updatedDesc
          })
          .eq('id', record.id);

        if (updErr) {
          console.error(`[deleteCancelledReservationFinances] Error ajustando registro financiero grupal ${record.id}:`, updErr);
        } else {
          revertedRecords.push({
            ...record,
            balance_change: balanceChange,
            amount_reverted: cancelShare,
            remaining_amount: remainingAmount
          });
        }
      } else {
        // 4B. Eliminar el registro individual de 'finances'
        const { error: delErr } = await supabase
          .from('finances')
          .delete()
          .eq('id', record.id);

        if (delErr) {
          console.error(`[deleteCancelledReservationFinances] Error eliminando registro financiero ${record.id}:`, delErr);
        } else {
          revertedRecords.push({ ...record, balance_change: balanceChange });
        }
      }
    }

    // 5. Registrar log de auditoría
    if (revertedRecords.length > 0) {
      try {
        await supabase.from('employee_logs').insert([{
          employee_num: '000',
          employee_name: 'Sistema / Finanzas',
          department: 'finanzas',
          module: 'finanzas',
          action: 'finanzas_revertidas_cancelacion',
          room: `Reserva ${strId}`,
          details: JSON.stringify({
            text: `Cancelación Reserva (ID: ${strId}) - Se eliminaron ${revertedRecords.length} movimiento(s) de Finanzas y se ajustaron los saldos de cuentas (Ingresos eliminados: $${totalIngresos}, Gastos revertidos: $${totalGastos}). Motivo: ${reason}`,
            bookingId: strId,
            deletedCount: revertedRecords.length,
            totalIngresosEliminados: totalIngresos,
            totalGastosRevertidos: totalGastos,
            records: revertedRecords.map(r => ({
              id: r.id,
              type: r.type,
              amount: r.amount,
              category: r.category,
              description: r.description,
              account_id: r.account_id,
              date: r.date,
              payment_method: r.payment_method,
              balance_change: r.balance_change,
              // Solo en movimientos de grupo: la parte que se quitó (el resto sigue registrado)
              amount_reverted: r.amount_reverted
            }))
          }),
          created_at: new Date().toISOString()
        }]);
      } catch (logErr) {
        console.error("[deleteCancelledReservationFinances] Error guardando log en employee_logs:", logErr);
      }
    }

    return {
      success: true,
      bookingId: strId,
      deletedCount: revertedRecords.length,
      totalIngresosRevertidos: totalIngresos,
      totalGastosRevertidos: totalGastos,
      revertedRecords
    };
  } catch (err: any) {
    console.error(`[deleteCancelledReservationFinances] Error inesperado para reserva ${strId}:`, err);
    return {
      success: false,
      bookingId: strId,
      deletedCount: 0,
      totalIngresosRevertidos: 0,
      totalGastosRevertidos: 0,
      revertedRecords: [],
      error: err.message || 'Error desconocido'
    };
  }
}
