import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { addBeds24Payment, addBeds24GroupPayment, getBeds24Token, isOtaBeds24Booking } from '@/lib/beds24';
import { findWiseAccount, isWiseMxnNote } from '@/lib/wise-accounts';
import { sendTemplate11_PagoAnticipoRecibido, sendTemplate3_ReservacionConfirmada, sendTemplate2_UltimoAviso, sendTemplate_ComprobanteRechazado, getFirstName, sendWhatsAppTextMessage, sendTemplate_AnticipoAprobado, buildAnticipoAprobadoFallbackText, buildFullPaymentApprovedText, sendTemplate_PagoTotalAprobado } from '@/lib/whatsapp';
import { maskPhone } from '@/lib/log-mask';
import { hotelToday } from '@/lib/hotel-date';
import { addToAccountBalance } from '@/lib/ota-accounts';

export const dynamic = 'force-dynamic';

/** Aprobar suma dinero a la reserva y a la cuenta: un comprobante ya aprobado no se puede volver a aprobar ni rechazar */
const alreadyProcessed = () => NextResponse.json({ error: 'Este comprobante ya se había procesado. Actualiza la pantalla para ver su estado.' }, { status: 409 });

export async function POST(req: Request) {
  // Deja el comprobante como estaba si el pago no llega a registrarse, para poder reintentarlo
  let releaseReceipt: (() => Promise<void>) | null = null;
  try {
    const { receiptId, bookingId, amount, action, notes, accountId: explicitAccountId } = await req.json();

    if (!receiptId || !bookingId || !action) {
      return NextResponse.json({ error: 'Faltan datos obligatorios (receiptId, bookingId, action)' }, { status: 400 });
    }

    if (action === 'approve' && !(Number.isFinite(Number(amount)) && Number(amount) >= 0)) {
      return NextResponse.json({ error: 'El monto no es válido.' }, { status: 400 });
    }

    const bookingIdNum = Number(bookingId);

    // 0. Buscar si es una reserva local en Supabase
    const { data: localRes } = await supabase
      .from('local_reservas')
      .select('*')
      .eq('id', bookingIdNum)
      .maybeSingle();

    if (action === 'approve') {
      console.log(`[Approve Transfer] Approving receipt ${receiptId} for booking ${bookingId}`);

      // 0. Obtener el recibo original de transferencia para verificar la plataforma
      const { data: receipt } = await supabase
        .from('transfer_receipts')
        .select('notes, status')
        .eq('id', receiptId)
        .maybeSingle();
      if (!receipt) return NextResponse.json({ error: 'No se encontró el comprobante.' }, { status: 404 });
      if (receipt.status === 'approved') return alreadyProcessed();

      // Se marca ANTES de sumar el dinero y solo si nadie lo ha cambiado: con dos aprobaciones a la vez, solo una sigue adelante
      const { data: claimed, error: claimErr } = await supabase
        .from('transfer_receipts')
        .update({ status: 'approved' })
        .eq('id', receiptId)
        .eq('status', receipt.status)
        .select('id');
      if (claimErr) return NextResponse.json({ error: 'No se pudo actualizar el comprobante. Inténtalo de nuevo.' }, { status: 500 });
      if (!claimed?.length) return alreadyProcessed();
      releaseReceipt = async () => {
        const { error } = await supabase.from('transfer_receipts').update({ status: receipt.status }).eq('id', receiptId);
        if (error) console.error('[Approve Transfer] No se pudo devolver el comprobante a su estado:', error);
      };

      let newDeposit = 0;
      let guestName = 'Huésped';
      let phone = '';
      let price = 0;
      let guestsCount = '1';
      let checkIn = '';
      let checkOut = '';
      let numAdult = 1;
      let numChild = 0;

      // Variables para consolidación de grupo en mensajes
      let isGroupBooking = false;
      let groupTotalCount = 1;
      let groupTotalPrice = 0;
      let groupTotalDeposit = 0;
      let groupMemberIds: string[] = [];

      // Venta directa (no OTA): cualquier comprobante aprobado, sea del % que sea, confirma la reserva y envía "reservación confirmada".
      // Si no se puede determinar el canal se queda en false y se aplica la regla de siempre (50 %).
      let isDirectBooking = false;

      if (localRes) {
        // Reserva local: Actualizar depósito y status en local_reservas
        newDeposit = Number(localRes.deposit || 0) + Number(amount);
        const isMet50 = (Number(localRes.price || 0) > 0)
          ? (newDeposit >= (Number(localRes.price) * 0.5 - 0.01))
          : (newDeposit > 0);
        isDirectBooking = !isOtaBeds24Booking({ channel: localRes.channel });
        const nextStatus = (isMet50 || isDirectBooking) ? 'confirmed' : (localRes.status === 'confirmed' ? 'confirmed' : 'request');
        const { error: dbError } = await supabase
          .from('local_reservas')
          .update({ 
            deposit: newDeposit,
            status: nextStatus
          })
          .eq('id', bookingIdNum);

        if (dbError) {
          console.error("[Approve Transfer] Local DB update error:", dbError);
          await releaseReceipt();
          return NextResponse.json({ error: 'Fallo al actualizar el depósito en la reserva local.' }, { status: 500 });
        }

        releaseReceipt = null; // el dinero ya está sumado
        guestName = localRes.guest_name || 'Huésped';
        phone = localRes.phone || '';
        price = Number(localRes.price || 0);
        guestsCount = String(Number(localRes.num_adult || 1) + Number(localRes.num_child || 0));
        checkIn = localRes.check_in || '';
        checkOut = localRes.check_out || '';
        numAdult = Number(localRes.num_adult || 1);
        numChild = Number(localRes.num_child || 0);

        groupTotalPrice = price;
        groupTotalDeposit = newDeposit;

        // Detectar si pertenece a un grupo en local_reservas
        try {
          if (localRes.check_in && localRes.check_out) {
            const { data: localSiblings } = await supabase
              .from('local_reservas')
              .select('id, price, deposit, status, guest_name, phone')
              .eq('check_in', localRes.check_in)
              .eq('check_out', localRes.check_out);

            if (localSiblings && localSiblings.length > 1) {
              const targetName = String(localRes.guest_name || '').trim().toLowerCase();
              const targetPhone = String(localRes.phone || '').trim();
              const grp = localSiblings.filter(s => {
                if (s.status === 'cancelled') return false;
                const sName = String(s.guest_name || '').trim().toLowerCase();
                const sPhone = String(s.phone || '').trim();
                return (sName && targetName && (sName.includes(targetName) || targetName.includes(sName))) ||
                       (sPhone && targetPhone && (sPhone.includes(targetPhone) || targetPhone.includes(sPhone)));
              });
              if (grp.length > 1) {
                isGroupBooking = true;
                groupTotalCount = grp.length;
                groupTotalPrice = grp.reduce((sum, item) => sum + Number(item.price || 0), 0);
                groupTotalDeposit = grp.reduce((sum, item) => sum + Number(item.deposit || 0), 0);
                groupMemberIds = grp.map(item => String(item.id));
              }
            }
          }
        } catch (lGrpErr) {
          console.warn("[Approve Transfer] Error detecting local group:", lGrpErr);
        }
      } else {
        // Reserva de Beds24: Registrar pago en Beds24 con soporte para distribución de grupo
        const desc = `Abono por transferencia bancaria (Ref: ${receiptId.substring(0, 8)})`;
        const beds24Success = await addBeds24GroupPayment(bookingId, amount, desc);

        if (!beds24Success) {
          await releaseReceipt();
          return NextResponse.json({ error: 'Fallo al registrar el pago en Beds24. Revisa las credenciales de la API.' }, { status: 500 });
        }

        releaseReceipt = null; // el dinero ya está sumado

        // Obtener datos actualizados de Beds24
        try {
          const beds24Token = await getBeds24Token();
          const b24Res = await fetch(`https://api.beds24.com/v2/bookings?id=${bookingId}&includeInvoice=true`, {
            headers: { 'token': beds24Token },
            cache: 'no-store'
          });
          if (b24Res.ok) {
            const rawBookingData = await b24Res.json();
            const rawB = Array.isArray(rawBookingData?.data)
              ? rawBookingData.data[0]
              : (Array.isArray(rawBookingData) ? rawBookingData[0] : (rawBookingData?.data || rawBookingData));

            if (rawB && (rawB.id || rawB.firstName || rawB.phone || rawB.mobile || rawB.guestPhone)) {
              guestName = `${rawB.firstName || ''} ${rawB.lastName || ''}`.trim() || 'Huésped';
              isDirectBooking = !isOtaBeds24Booking(rawB);
              const { normalizePhone } = await import('@/lib/whatsapp');
              phone = normalizePhone(rawB.phone || rawB.mobile || rawB.guestPhone || rawB.guestMobile || '', rawB.country2 || rawB.country || rawB.guestCountry2 || rawB.guestCountry);
              price = Number(rawB.price || 0);
              newDeposit = Number(rawB.deposit || 0);
              guestsCount = String(Number(rawB.numAdult || 1) + Number(rawB.numChild || 0));
              checkIn = rawB.arrival || '';
              checkOut = rawB.departure || '';
              numAdult = Number(rawB.numAdult || 1);
              numChild = Number(rawB.numChild || 0);

              groupTotalPrice = price;
              groupTotalDeposit = newDeposit;

              // ¡Sincronizar de inmediato en Supabase local!
              try {
                const { syncBeds24BookingLocal } = await import('@/lib/beds24');
                await syncBeds24BookingLocal(rawB);
                console.log(`[Approve Transfer] ✅ Reserva principal B24:${bookingId} sincronizada síncronamente con depósito $${newDeposit}`);

                // Sincronizar también de inmediato las reservas hermanas del grupo
                try {
                  const targetName = `${rawB.firstName || ''} ${rawB.lastName || ''}`.trim().toLowerCase();
                  const targetPhone = (rawB.phone || rawB.mobile || rawB.guestPhone || '').trim();
                  
                  const resSiblings = await fetch(`https://api.beds24.com/v2/bookings?arrivalFrom=${rawB.arrival}&arrivalTo=${rawB.arrival}&includeInvoice=true`, {
                    headers: { 'token': beds24Token },
                    cache: 'no-store'
                  });
                  if (resSiblings.ok) {
                    const jsonSiblings = await resSiblings.json();
                    const allArrival = Array.isArray(jsonSiblings?.data) ? jsonSiblings.data : (Array.isArray(jsonSiblings) ? jsonSiblings : []);
                    
                    const isOTA = (bookingObj: any) => {
                      const channel = String(`${bookingObj.referer || ''} ${bookingObj.source || ''} ${bookingObj.apiSource || ''}`).toLowerCase();
                      return ['booking.com', 'airbnb', 'expedia'].some(c => channel.includes(c));
                    };
                    const targetIsOta = isOTA(rawB);

                    const groupMembers = allArrival.filter((b: any) => {
                      if (b.departure !== rawB.departure) return false;
                      if (String(b.status) === '0' || b.status === 'cancelled') return false;
                      if (String(b.id) === String(rawB.id)) return false;

                      const bIsOta = isOTA(b);
                      if (targetIsOta !== bIsOta) return false;

                      const bName = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
                      const bPhone = (b.phone || b.mobile || b.guestPhone || '').trim();
                      const sameName = bName && targetName && (bName.includes(targetName) || targetName.includes(bName));
                      const samePhone = bPhone && targetPhone && (bPhone.includes(targetPhone) || targetPhone.includes(bPhone));

                      return (targetIsOta || bIsOta) ? !!sameName : !!samePhone;
                    });

                    if (groupMembers.length > 0) {
                      isGroupBooking = true;
                      groupTotalCount = groupMembers.length + 1;
                      groupTotalPrice = Number(rawB.price || 0);
                      groupTotalDeposit = Number(rawB.deposit || 0);
                      groupMemberIds = [String(bookingId), ...groupMembers.map((m: any) => String(m.id))];
                      console.log(`[Approve Transfer] Detectados ${groupMembers.length} hermanos en Beds24 para sincronizar y consolidar.`);
                      for (const member of groupMembers) {
                        groupTotalPrice += Number(member.price || 0);
                        groupTotalDeposit += Number(member.deposit || 0);
                        await syncBeds24BookingLocal(member);
                        console.log(`[Approve Transfer] ✅ Reserva hermana B24:${member.id} sincronizada síncronamente.`);
                      }
                      console.log(`[Approve Transfer] Grupo consolidado (${groupTotalCount} habs) -> Precio Total: $${groupTotalPrice}, Depósito Total: $${groupTotalDeposit}`);
                    }
                  }
                } catch (siblingsErr) {
                  console.error("[Approve Transfer] Error al sincronizar reservas hermanas:", siblingsErr);
                }
              } catch (syncErr) {
                console.error("[Approve Transfer] Error al sincronizar reserva tras aprobar transferencia:", syncErr);
              }
            }
          }
        } catch (errB24) {
          console.error("[Approve Transfer] Error fetching Beds24 details:", errB24);
        }

        // Búsqueda de fallback en Supabase si phone o datos clave no se obtuvieron
        if (!phone) {
          try {
            const { data: dbRes } = await supabase
              .from('beds24_reservations')
              .select('*')
              .eq('id', String(bookingId))
              .maybeSingle();
            if (dbRes) {
              const { normalizePhone } = await import('@/lib/whatsapp');
              phone = normalizePhone(dbRes.guest_phone || '', '');
              if (guestName === 'Huésped' && dbRes.guest_name) guestName = dbRes.guest_name;
              if (!price && dbRes.price) price = Number(dbRes.price);
              if (!newDeposit && dbRes.deposit) newDeposit = Number(dbRes.deposit);
              if (!checkIn && dbRes.check_in) checkIn = dbRes.check_in;
              if (!checkOut && dbRes.check_out) checkOut = dbRes.check_out;
              if (numAdult === 1 && dbRes.num_adult) numAdult = Number(dbRes.num_adult);
              if (numChild === 0 && dbRes.num_child) numChild = Number(dbRes.num_child);
            }
          } catch (eDb) {
            console.warn("[Approve Transfer] Error buscando en beds24_reservations:", eDb);
          }
        }

        // Si todavía no hay teléfono, buscar en transfer_receipts
        if (!phone && receiptId) {
          try {
            const { data: rcptRow } = await supabase
              .from('transfer_receipts')
              .select('guest_phone, guest_name')
              .eq('id', receiptId)
              .maybeSingle();
            if (rcptRow) {
              const { normalizePhone } = await import('@/lib/whatsapp');
              if (rcptRow.guest_phone) phone = normalizePhone(rcptRow.guest_phone, '');
              if (guestName === 'Huésped' && rcptRow.guest_name) guestName = rcptRow.guest_name;
            }
          } catch (eRcpt) {
            console.warn("[Approve Transfer] Error buscando teléfono en transfer_receipts:", eRcpt);
          }
        }
      }

      // 2. Actualizar estado en Supabase transfer_receipts (guardando también el monto aprobado/revisado)
      const { error: dbError } = await supabase
        .from('transfer_receipts')
        .update({ status: 'approved', amount: Number(amount), notes })
        .eq('id', receiptId);

      if (dbError) {
        console.error("[Approve Transfer] DB update error:", dbError);
      }

      // 2.5 Registrar en Finanzas locales de Supabase
      try {
        const { data: accounts } = await supabase.from('accounts').select('*');
        
        const receiptNotes = String(receipt?.notes || '').toUpperCase();
        const isMercadoPago = receiptNotes.includes('MERCADO PAGO') || receiptNotes.includes('TARJETA') || receiptNotes.includes('MERPAGO');
        const isWise = receiptNotes.includes('WISE');
        const isPaypal = receiptNotes.includes('PAYPAL');
        const isBanamex = receiptNotes.includes('BANAMEX');
        const isHsbc = receiptNotes.includes('HSBC');
        const isSantander = receiptNotes.includes('SANTANDER');

        let accountId: string | null = explicitAccountId || null;

        if (!accountId && accounts && accounts.length > 0) {
          // 1. PRIORIDAD MÁXIMA: Detección por el tipo exacto del comprobante subido
          if (isMercadoPago) {
            const mpAcc = accounts.find(a => (a.name || '').toUpperCase().includes('MERCADO PAGO') || (a.name || '').toUpperCase().includes('STRIPE'));
            if (mpAcc) accountId = mpAcc.id;
          } else if (isWise) {
            const wiseAcc = findWiseAccount(accounts, isWiseMxnNote(receiptNotes));
            if (wiseAcc) accountId = wiseAcc.id;
          } else if (isPaypal) {
            const ppAcc = accounts.find(a => (a.name || '').toUpperCase().includes('PAYPAL'));
            if (ppAcc) accountId = ppAcc.id;
          } else if (isBanamex) {
            const banamexAcc = accounts.find(a => (a.name || '').toUpperCase().includes('BANAMEX'));
            if (banamexAcc) accountId = banamexAcc.id;
          } else if (isSantander) {
            const santanderAcc = accounts.find(a => (a.name || '').toUpperCase().includes('SANTANDER'));
            if (santanderAcc) accountId = santanderAcc.id;
          } else if (isHsbc) {
            const hsbcAcc = accounts.find(a => (a.name || '').toUpperCase().includes('HSBC'));
            if (hsbcAcc) accountId = hsbcAcc.id;
          }

          // 2. SEGUNDA PRIORIDAD: Si el comprobante no especificó método, consultar configuración asignada al portal
          if (!accountId) {
            let portalTransferAcc = '';
            try {
              const { data: portalSettings } = await supabase
                .from('booking_portal_settings')
                .select('transfer_account')
                .eq('booking_id', String(bookingId))
                .maybeSingle();
              if (portalSettings?.transfer_account) {
                portalTransferAcc = String(portalSettings.transfer_account).toUpperCase();
              }
            } catch (pErr) {
              console.error("[Approve Transfer] Error leyendo booking_portal_settings:", pErr);
            }

            if (portalTransferAcc.includes('MERCADOPAGO') || portalTransferAcc.includes('TARJETA')) {
              const mpAcc = accounts.find(a => (a.name || '').toUpperCase().includes('MERCADO PAGO') || (a.name || '').toUpperCase().includes('STRIPE'));
              if (mpAcc) accountId = mpAcc.id;
            } else if (portalTransferAcc.includes('WISE')) {
              const wiseAcc = findWiseAccount(accounts, portalTransferAcc.includes('WISE_MXN'));
              if (wiseAcc) accountId = wiseAcc.id;
            } else if (portalTransferAcc.includes('PAYPAL')) {
              const ppAcc = accounts.find(a => (a.name || '').toUpperCase().includes('PAYPAL'));
              if (ppAcc) accountId = ppAcc.id;
            } else if (portalTransferAcc.includes('BANAMEX')) {
              const banamexAcc = accounts.find(a => (a.name || '').toUpperCase().includes('BANAMEX'));
              if (banamexAcc) accountId = banamexAcc.id;
            } else if (portalTransferAcc.includes('SANTANDER')) {
              const santanderAcc = accounts.find(a => (a.name || '').toUpperCase().includes('SANTANDER'));
              if (santanderAcc) accountId = santanderAcc.id;
            } else if (portalTransferAcc.includes('HSBC')) {
              const hsbcAcc = accounts.find(a => (a.name || '').toUpperCase().includes('HSBC'));
              if (hsbcAcc) accountId = hsbcAcc.id;
            }
          }

          // 3. FALLBACK: Primera cuenta en BANCOS o primera cuenta disponible
          if (!accountId) {
            const bancoAcc = accounts.find(a => a.group_type === 'BANCOS');
            if (bancoAcc) {
              accountId = bancoAcc.id;
            } else {
              accountId = accounts[0].id;
            }
          }
        }

        if (accountId) {
          const matchedAcc = accounts?.find(a => a.id === accountId);
          const accountName = matchedAcc?.name || 'BANCOS';
          const todayStr = hotelToday();
          
          let paymentMethodType = 'transferencia';
          let desc = `${guestName} (ID: ${bookingId}) - Abono por transferencia ${accountName} (Ref: ${receiptId.substring(0, 8)})`;

          if (isMercadoPago || accountName.toUpperCase().includes('MERCADO PAGO') || accountName.toUpperCase().includes('STRIPE')) {
            paymentMethodType = 'tarjeta';
            desc = `${guestName} (ID: ${bookingId}) - Abono con Tarjeta / Mercado Pago (Ref: ${receiptId.substring(0, 8)})`;
          } else if (isWise || accountName.toUpperCase().includes('WISE')) {
            paymentMethodType = 'transferencia';
            desc = `${guestName} (ID: ${bookingId}) - Abono vía ${accountName.toUpperCase().includes('MXN') ? 'Wise MXN' : 'Wise USD'} (Ref: ${receiptId.substring(0, 8)})`;
          } else if (isPaypal || accountName.toUpperCase().includes('PAYPAL')) {
            paymentMethodType = 'tarjeta';
            desc = `${guestName} (ID: ${bookingId}) - Abono vía PayPal (Ref: ${receiptId.substring(0, 8)})`;
          }

          const isPayPalDetected = isPaypal || accountName.toUpperCase().includes('PAYPAL');
          const paypalFee = isPayPalDetected ? Math.round(Number(amount) * 0.05 * 100) / 100 : 0;

          // 1. Registrar el abono neto a la reserva en Finanzas
          const { error: finErr } = await supabase.from('finances').insert({
            type: 'ingreso',
            amount: Number(amount),
            category: 'Alojamiento',
            description: desc,
            payment_method: paymentMethodType,
            account_id: accountId,
            date: todayStr
          });
          if (finErr) console.error("[Approve Transfer] Error inserting finance log:", finErr);

          // 2. Si es PayPal, registrar por separado el cargo de procesamiento del 5% en la misma cuenta de PayPal
          if (isPayPalDetected && paypalFee > 0) {
            const feeDesc = `${guestName} (ID: ${bookingId}) - Cargo por procesamiento PayPal 5% (Ref: ${receiptId.substring(0, 8)})`;
            const { error: feeFinErr } = await supabase.from('finances').insert({
              type: 'ingreso',
              amount: paypalFee,
              category: 'Comisión de Procesamiento',
              description: feeDesc,
              payment_method: 'tarjeta',
              account_id: accountId,
              date: todayStr
            });
            if (feeFinErr) console.error("[Approve Transfer] Error inserting PayPal fee finance log:", feeFinErr);
          }

          if (matchedAcc) {
            const totalToAccount = Number(amount) + paypalFee;
            await addToAccountBalance(supabase, accountId, totalToAccount);
          }
        }
      } catch (errFin) {
        console.error("[Approve Transfer] Error logging finances:", errFin);
      }

      // 3. Notificar vía WhatsApp
      if (phone) {
        const effectivePrice = isGroupBooking ? groupTotalPrice : price;
        const effectiveDeposit = isGroupBooking ? groupTotalDeposit : newDeposit;
        const balance = Math.max(0, effectivePrice - effectiveDeposit);

        const bookingForWA = {
          id: String(bookingId),
          guest_name: guestName,
          phone: phone,
          price: effectivePrice,
          deposit: effectiveDeposit,
          last_payment_amount: Number(amount),
          check_in: checkIn,
          check_out: checkOut,
          num_adult: numAdult,
          num_child: numChild,
          nights: checkIn && checkOut
            ? Math.max(1, Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / (1000 * 60 * 60 * 24)))
            : 1
        };

        let waRes: { success: boolean; error?: string; data?: any } | null = null;
        let templateLogged = '';

        const isMin50Met = effectivePrice > 0
          ? (effectiveDeposit >= (effectivePrice * 0.5 - 0.01))
          : true;

        // Calcular el depósito previo a este pago para detectar si el 50% ya estaba cubierto
        const prevEffectiveDeposit = Math.max(0, effectiveDeposit - Number(amount));
        const wasAlreadyCovered50 = effectivePrice > 0 && (prevEffectiveDeposit >= (effectivePrice * 0.5 - 0.01));

        // Verificar si 'reservacion_confirmada' ya fue enviada a esta reserva o a algún miembro de su grupo
        let wasAlreadyConfirmed = false;
        try {
          const checkIds = isGroupBooking && groupMemberIds.length > 0
            ? [String(bookingId), ...groupMemberIds]
            : [String(bookingId)];

          const { data: existingConfirmLogs } = await supabase
            .from('whatsapp_logs')
            .select('id')
            .in('reservation_id', checkIds)
            .eq('template_name', 'reservacion_confirmada')
            .neq('status', 'failed')
            .limit(1);

          if (existingConfirmLogs && existingConfirmLogs.length > 0) {
            wasAlreadyConfirmed = true;
          }
        } catch (chkLogErr) {
          console.warn("[Approve Transfer] Error verificando logs de reservacion_confirmada previa:", chkLogErr);
        }

        const isAlreadyConfirmed = wasAlreadyConfirmed || wasAlreadyCovered50;

        if (!isAlreadyConfirmed) {
          if (isMin50Met || isDirectBooking) {
            console.log(`[Approve Transfer] ${isMin50Met ? 'Mínimo 50% cubierto por primera vez' : 'Venta directa: comprobante aprobado (cualquier %), reserva confirmada'} ($${effectiveDeposit}/$${effectivePrice}). Enviando reservacion_confirmada (Mensaje 3) a ${maskPhone(phone)} (grupo: ${isGroupBooking ? groupTotalCount : 'no'})`);
            waRes = await sendTemplate3_ReservacionConfirmada(bookingForWA, true);
            templateLogged = 'reservacion_confirmada';
          } else {
            console.log(`[Approve Transfer] Anticipo parcial inferior al 50% ($${effectiveDeposit}/$${effectivePrice}). Enviando pago_anticipo_recibido (Mensaje 11) a ${maskPhone(phone)}`);
            waRes = await sendTemplate11_PagoAnticipoRecibido(bookingForWA, true);
            templateLogged = 'pago_anticipo_recibido';
          }

          if (waRes?.success) {
            // sendWhatsAppTemplate ya registró el envío en whatsapp_logs; aquí solo logueamos confirmación
            console.log(`[Approve Transfer] WhatsApp ${templateLogged} enviado y registrado en logs (reserva ${bookingId})`);
          } else if (waRes) {
            console.warn('[Approve Transfer] WhatsApp send template failed:', waRes.error);
          }
        } else {
          console.log(`[Approve Transfer] Reserva #${bookingId} ya confirmada previamente (depósito previo: $${prevEffectiveDeposit}, logs: ${wasAlreadyConfirmed}). Omitiendo plantilla reservacion_confirmada en este 2do/subsecuente pago de liquidación.`);
        }

        // Enviar mensaje personalizado confirmando estado de pago (100% liquidado o anticipo aprobado)
        try {
          const firstName = getFirstName(guestName);
          const currLabel = String(guestName).toUpperCase().includes('(US DOLLARS)') ? 'USD' : 'MXN';

          if (balance <= 0 || effectiveDeposit >= effectivePrice) {
            // Pago 100% Completado y Liquidado: por PLANTILLA de Meta (pago_total_aprobado, es/en), en un solo intento
            console.log(`[Approve Transfer] Sending 100% full payment approval template (pago_total_aprobado) to ${maskPhone(phone)}`);
            const paidRes = await sendTemplate_PagoTotalAprobado({
              phone,
              bookingId,
              guestName,
              amount: Number(amount),
              currency: currLabel === 'USD' ? 'USD' : 'MXN',
              groupCount: isGroupBooking ? groupTotalCount : 1,
              checkIn,
              bypassPause: true,
            });
            // Respaldo: el texto de antes (español o inglés), solo si la plantilla falla y no fue un bloqueo intencionado
            const paidBlocked = paidRes.error === 'excluded_person' || paidRes.error === 'paused' || paidRes.error === 'muted';
            if (!paidRes.success && !paidBlocked) {
              console.warn(`[Approve Transfer] Plantilla pago_total_aprobado no disponible (${paidRes.error}); se envía el texto de respaldo.`);
              await sendWhatsAppTextMessage(phone, buildFullPaymentApprovedText({
                lang: paidRes.lang,
                firstName,
                amount: Number(amount),
                currency: currLabel === 'USD' ? 'USD' : 'MXN',
                groupCount: isGroupBooking ? groupTotalCount : 1,
                bookingId,
                checkIn,
              }));
            }
          } else {
            // Anticipo Aprobado (50% u otro abono)
            // Por PLANTILLA de Meta (anticipo_aprobado, es/en): un texto libre solo llega si el huésped escribió en las últimas 24 h.
            console.log(`[Approve Transfer] Sending partial payment approval template (anticipo_aprobado) to ${maskPhone(phone)}`);
            const approvedRes = await sendTemplate_AnticipoAprobado({
              phone,
              bookingId,
              guestName,
              amount: Number(amount),
              balance,
              currency: currLabel === 'USD' ? 'USD' : 'MXN',
              groupCount: isGroupBooking ? groupTotalCount : 1,
              bypassPause: true,
            });
            // Respaldo: el texto de antes, solo si la plantilla falla y no fue un bloqueo intencionado (persona excluida, pausa o silencio)
            const blockedByRule = approvedRes.error === 'excluded_person' || approvedRes.error === 'paused' || approvedRes.error === 'muted';
            if (!approvedRes.success && !blockedByRule) {
              console.warn(`[Approve Transfer] Plantilla anticipo_aprobado no disponible (${approvedRes.error}); se envía el texto de respaldo.`);
              await sendWhatsAppTextMessage(phone, buildAnticipoAprobadoFallbackText({
                lang: approvedRes.lang,
                firstName,
                amount: Number(amount),
                balance,
                currency: currLabel === 'USD' ? 'USD' : 'MXN',
                groupCount: isGroupBooking ? groupTotalCount : 1,
                bookingId,
              }));
            }
          }
        } catch (msgErr) {
          console.error("[Approve Transfer] Error enviando mensaje de estado de pago:", msgErr);
        }
      }

      return NextResponse.json({ success: true });

    } else if (action === 'reject') {
      console.log(`[Reject Transfer] Rejecting receipt ${receiptId} for booking ${bookingId}`);

      // Actualizar estado en Supabase a 'rejected'
      const { data: rejected, error: dbError } = await supabase
        .from('transfer_receipts')
        .update({ status: 'rejected', notes })
        .eq('id', receiptId)
        .neq('status', 'approved')
        .select('id');

      if (dbError) {
        console.error("[Reject Transfer] DB update error:", dbError);
        return NextResponse.json({ error: 'Error al actualizar registro en base de datos.' }, { status: 500 });
      }
      if (!rejected?.length) return alreadyProcessed();

      let phone = '';
      let guestName = 'Huésped';

      if (localRes) {
        phone = localRes.phone || '';
        guestName = localRes.guest_name || 'Huésped';
      } else {
        try {
          const beds24Token = await getBeds24Token();
          const b24Res = await fetch(`https://api.beds24.com/v2/bookings?id=${bookingId}&includeInvoice=true`, {
            headers: { 'token': beds24Token },
            cache: 'no-store'
          });
          if (b24Res.ok) {
            const rawBookingData = await b24Res.json();
            const rawB = Array.isArray(rawBookingData?.data)
              ? rawBookingData.data[0]
              : (Array.isArray(rawBookingData) ? rawBookingData[0] : (rawBookingData?.data || rawBookingData));
            if (rawB && (rawB.id || rawB.firstName || rawB.phone || rawB.mobile || rawB.guestPhone)) {
              const { normalizePhone } = await import('@/lib/whatsapp');
              phone = normalizePhone(rawB.phone || rawB.mobile || rawB.guestPhone || rawB.guestMobile || '', rawB.country2 || rawB.country || rawB.guestCountry2 || rawB.guestCountry);
              guestName = `${rawB.firstName || ''} ${rawB.lastName || ''}`.trim() || 'Huésped';
            }
          }
        } catch (errWa) {
          console.error("[Reject Transfer] Error fetching booking for rejection notification:", errWa);
        }

        if (!phone) {
          try {
            const { data: dbRes } = await supabase
              .from('beds24_reservations')
              .select('guest_phone, guest_name')
              .eq('id', String(bookingId))
              .maybeSingle();
            if (dbRes) {
              const { normalizePhone } = await import('@/lib/whatsapp');
              phone = normalizePhone(dbRes.guest_phone || '', '');
              if (guestName === 'Huésped' && dbRes.guest_name) guestName = dbRes.guest_name;
            }
          } catch (eDb) {
            console.warn("[Reject Transfer] Error buscando en beds24_reservations:", eDb);
          }
        }

        if (!phone && receiptId) {
          try {
            const { data: rcptRow } = await supabase
              .from('transfer_receipts')
              .select('guest_phone, guest_name')
              .eq('id', receiptId)
              .maybeSingle();
            if (rcptRow) {
              const { normalizePhone } = await import('@/lib/whatsapp');
              if (rcptRow.guest_phone) phone = normalizePhone(rcptRow.guest_phone, '');
              if (guestName === 'Huésped' && rcptRow.guest_name) guestName = rcptRow.guest_name;
            }
          } catch (eRcpt) {
            console.warn("[Reject Transfer] Error buscando teléfono en transfer_receipts:", eRcpt);
          }
        }
      }

      // Notificar rechazo vía WhatsApp con los motivos personalizados escritos por el Administrador y los botones interactivos
      if (phone) {
        console.log(`[Reject Transfer] Sending WhatsApp rejection notification to ${maskPhone(phone)} with notes: ${notes}`);
        const waRes = await sendTemplate_ComprobanteRechazado(
          { id: String(bookingId), guest_name: guestName, phone: phone, deposit: 0 },
          notes,
          true
        );
        if (!waRes.success) console.warn('[Reject Transfer] WhatsApp send template failed:', waRes.error);
      }

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });

  } catch (err: any) {
    console.error("[Approve Transfer] Exception:", err);
    await releaseReceipt?.().catch(() => {});
    return NextResponse.json({ error: err.message || 'Error interno del servidor' }, { status: 500 });
  }
}
