import { normalizeText } from '@/lib/format';

/** Lectura del registro de actividad: la comparten Historial y la campana de avisos */

export type EventType = 'checkin' | 'checkout' | 'booking' | 'block' | 'finanzas' | 'tarea' | 'inventario' | 'limpieza' | 'sistema';

export interface HistoryEvent {
  id: string;
  type: EventType;
  title: string;
  desc: string;
  time: string;
  date: string;
  rawDate: string; // YYYY-MM-DD, el mismo día que muestra `date`
  module: string;
  employee_name: string;
  details: string;
  room?: string;
  /** Registro tal cual, para saber a qué pantalla lleva */
  rawLog: any;
  /** Detalles, si se guardaron como datos */
  parsed?: any;
}

/** Módulos de donde salen movimientos de dinero */
export const FINANCE_MODULES: ReadonlySet<string> = new Set(['finanzas', 'caja', 'pagos']);

export interface EventFilterValues {
  search: string;
  /** 'todos' o el área elegida */
  area: string;
  date: string;
  /** Primer y último día (YYYY-MM-DD) si `date` es 'personalizado'; vacío = sin límite */
  from: string;
  to: string;
}
export const NO_FILTERS: EventFilterValues = { search: '', area: 'todos', date: 'todos', from: '', to: '' };

const RECEPTION_TYPES = new Set<EventType>(['checkin', 'checkout', 'booking', 'limpieza']);

/** Registros que cumplen los filtros. La búsqueda no distingue mayúsculas ni acentos. */
export function filterHistoryEvents(events: HistoryEvent[], { search, area, date, from, to }: EventFilterValues): HistoryEvent[] {
  const text = normalizeText(search).trim();
  const first = date === 'hoy' ? DATE_KEY.format() : date === 'personalizado' ? from : '';
  const last = date === 'hoy' ? first : date === 'personalizado' ? to : '';
  return events.filter(ev => {
    if (first && ev.rawDate < first) return false;
    if (last && ev.rawDate > last) return false;
    if (area !== 'todos' && ev.module.toLowerCase() !== area && ev.type !== area
      && !(area === 'mantenimiento' && ev.type === 'tarea')
      // Los comprobantes y abonos que llegan desde Reservas son de finanzas, pero también trabajo de Recepción
      && !(area === 'recepcion' && (RECEPTION_TYPES.has(ev.type) || ev.module === 'reservas'))) return false;
    return !text || [ev.title, ev.desc, ev.employee_name, ev.details, ev.room, ev.type].some(field => field && normalizeText(field).includes(text));
  });
}

/** Detalles de un registro: los nuevos se guardan como datos; de los antiguos se saca lo que se puede del texto */
function parseLogDetails(detailsStr: string | null | undefined): { text: string; parsed: any } {
  if (!detailsStr) return { text: '', parsed: null };
  const trimmed = detailsStr.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      return {
        text: obj.text || detailsStr,
        parsed: obj
      };
    } catch {
      // No es JSON: se lee como texto
    }
  }

  // Heurística de fallback con expresiones regulares para registros antiguos
  const lowerDetails = detailsStr.toLowerCase();
  if (lowerDetails.includes('movimiento contable') || lowerDetails.includes('traspaso') || lowerDetails.includes('pago')) {
    const isIngreso = lowerDetails.includes('ingreso') || lowerDetails.includes('recibió pago') || lowerDetails.includes('recibido');
    const isGasto = lowerDetails.includes('gasto') || lowerDetails.includes('enviado');
    const isTraspaso = lowerDetails.includes('traspaso');

    const type = isIngreso ? 'ingreso' : isGasto ? 'gasto' : isTraspaso ? 'traspaso' : 'gasto';

    // Extraer monto
    const amountMatch = detailsStr.match(/\$(\d+(?:\.\d+)?)/);
    const amount = amountMatch ? parseFloat(amountMatch[1]) : 0;

    // Extraer cuenta
    let account = 'General';
    const accMatch = detailsStr.match(/(?:cuenta|desde|sobre)\s+([A-Za-záéíóúüñ0-9\s]+?)(?:\s+\(|,|\.|\s+a\s+|$)/i);
    if (accMatch) account = accMatch[1].trim();

    let category = 'Ajuste';
    if (lowerDetails.includes('check-in') || lowerDetails.includes('checkin')) {
      category = 'Check In';
    } else if (lowerDetails.includes('walk-in') || lowerDetails.includes('walkin')) {
      category = 'Walk In';
    } else if (lowerDetails.includes('check-out') || lowerDetails.includes('checkout')) {
      category = 'Check Out';
    } else {
      const catMatch = detailsStr.match(/\(([A-Za-záéíóúüñ\s]+)\)/);
      if (catMatch) category = catMatch[1].trim();
    }

    return {
      text: detailsStr,
      parsed: {
        finance: {
          type,
          amount,
          account,
          category,
          description: detailsStr
        }
      }
    };
  }

  if (lowerDetails.includes('tarea') || lowerDetails.includes('incidencia') || lowerDetails.includes('daño técnico')) {
    const isResuelta = lowerDetails.includes('resuelta') || lowerDetails.includes('resolución') || lowerDetails.includes('resuel');
    const isEnProceso = lowerDetails.includes('proceso') || lowerDetails.includes('inició');
    const isPendiente = lowerDetails.includes('pendiente');

    const status = isResuelta ? 'resuelta' : isEnProceso ? 'en_proceso' : isPendiente ? 'pendiente' : 'nuevo';

    // Comentario de cierre: va aparte en la tarjeta
    const [description, comments = ''] = detailsStr.split(/\s*[-–]?\s*(?:comentarios de )?cierre:\s*/i);

    return {
      text: detailsStr,
      parsed: {
        mantenimiento: {
          status,
          resolutionComments: comments.trim(),
          description
        }
      }
    };
  }

  if (lowerDetails.includes('walk-in') || lowerDetails.includes('check-in') || lowerDetails.includes('check-out') || lowerDetails.includes('reserva')) {
    const isCheckIn = lowerDetails.includes('check-in') || lowerDetails.includes('checkin');
    const isCheckOut = lowerDetails.includes('check-out') || lowerDetails.includes('checkout');
    const isWalkIn = lowerDetails.includes('walk-in');

    return {
      text: detailsStr,
      parsed: {
        reserva: {
          guestName: detailsStr.replace(/Registró (?:Walk-In|Check-In|Check-Out) de\s*/i, '').trim(),
          isCheckIn,
          isCheckOut,
          isWalkIn,
          channel: isWalkIn ? 'Walk-in' : 'Directo'
        }
      }
    };
  }

  return { text: detailsStr, parsed: null };
}

const TITLES: Record<string, string> = {
  // Recepción
  check_in: 'Check-In 🔑',
  check_in_procesado: 'Check-In 🔑',
  check_in_completado: 'Check-In 🔑',
  revert_checkin: 'Check-In Revertido ↩️',
  walk_in: 'Walk-In 🚶',
  check_out: 'Check-Out 🚪',
  check_out_forzado: 'Check-Out Forzado 🚪',
  reserva_modificada: 'Reserva Modificada ✏️',
  reserva_modificada_admin: 'Reserva Modificada (Admin) ✏️',
  reserva_cancelada: 'Reserva Cancelada ✕',
  reserva_reactivada: 'Reserva Reactivada ↩️',
  reserva_reactivada_server: 'Reserva Reactivada ↩️',
  reserva_enterado: 'Reserva Enterada ✅',
  reserva_revisada: 'Reserva Revisada ✅',
  huespedes_modificados: 'Huéspedes Modificados 👥',
  reasignacion_habitacion: 'Reasignación de Habitación 🔁',
  bloqueo_habitacion: 'Bloqueo de Habitación 🔒',
  bloqueo_eliminado: 'Bloqueo Eliminado 🔓',
  estancia_extendida: 'Extensión de Estancia ⏳',
  estancia_extendida_admin: 'Extensión de Estancia (Admin) ⏳',
  precio_bajo_minimo_autorizado: 'Precio Bajo el Mínimo Autorizado 🔐',
  conmutador_call_received: 'Llamada Recibida 📞',
  // Mantenimiento
  incidencia_mantenimiento: 'Nuevo Reporte de Mantenimiento 🛠',
  report_maintenance: 'Nuevo Reporte de Mantenimiento 🛠',
  report_maintenance_scheduled: 'Mantenimiento Programado 🛠',
  report_maintenance_scheduled_forced: 'Mantenimiento Programado 🛠',
  reprogram_task: 'Mantenimiento Reprogramado 📅',
  reprogramar_tarea: 'Mantenimiento Reprogramado 📅',
  edit_maintenance: 'Incidencia Modificada ✏️',
  actualizacion_tarea: 'Incidencia Modificada ✏️',
  cambio_estado_tarea: 'Incidencia Actualizada ⚙️',
  start_task: 'Reparación Iniciada ⚡',
  resolve_task: 'Mantenimiento Completado ✅',
  resolucion_mantenimiento: 'Mantenimiento Completado ✅',
  eliminacion_tarea: 'Tarea Eliminada ✕',
  // Finanzas
  movimiento_financiero: 'Movimiento de Caja 💵',
  payment_received: 'Pago Registrado 💰',
  abono_registrado: 'Abono Registrado 💰',
  abono_grupal_registrado: 'Abono Grupal Registrado 💰',
  transfer_receipt_submitted: 'Comprobante de Transferencia 🧾',
  payment_reconciled: 'Pago Conciliado ✅',
  cobro_conciliado: 'Cobro Conciliado 🏦',
  finanzas_revertidas_cancelacion: 'Cobros Quitados por Cancelación ↩️',
  traspaso_fondos: 'Traspaso de Fondos 🔄',
  cierre_caja: 'Cierre de Caja 🔒',
  apertura_caja: 'Apertura de Caja 🔓',
  gasto_registrado: 'Gasto Registrado 📤',
  ingreso_registrado: 'Ingreso Registrado 📥',
  nomina_registrada: 'Nómina Registrada 💼',
  renombrar_cuenta: 'Cuenta Renombrada ✏️',
  reset_contable: 'Contabilidad Reiniciada ⚠️',
  default_transfer_account_updated: 'Cuenta para Transferencias Cambiada 🏦',
  // Almacén
  ajuste_stock: 'Ajuste de Almacén 📦',
  entrada_stock: 'Entrada de Almacén 📦',
  salida_stock: 'Salida de Almacén 📦',
  nuevo_articulo: 'Artículo Creado 📦',
  actualizacion_articulo: 'Artículo Actualizado 📦',
  eliminar_articulo: 'Artículo Eliminado ✕',
  renombrar_categoria: 'Categoría Renombrada ✏️',
  eliminar_categoria: 'Categoría Eliminada ✕',
  vaciar_inventario_completo: 'Inventario Vaciado ⚠️',
};

function titleOf(log: any): string {
  const action = String(log.action || 'registro');
  const details = (log.details || '').toLowerCase();
  const mentions = (...words: string[]) => words.some(word => details.includes(word));

  // De qué canal llegó la reserva
  if (action === 'reserva_creada' || action === 'reserva_creada_webhook') {
    const channel = ['Airbnb', 'Booking', 'Expedia', 'Google', 'WhatsApp'].find(name => mentions(name.toLowerCase())) ?? 'Directo';
    return `Nueva Reserva (${channel}) ${action === 'reserva_creada' ? '📅' : '📥'}`;
  }
  // Limpieza ordenada a mano, programada o terminada
  if (action === 'change_room_status') {
    if (mentions('profunda', 'forzada')) {
      if (mentions('forzó', 'forzo', 'forzada')) return 'Limpieza Forzada 🟠';
      if (mentions('finalizó', 'finalizo', 'completada', 'terminada', 'concluida')) return 'Limpieza Terminada ✅';
    } else {
      if (mentions('limpia', 'completada', 'terminada', '✅')) return 'Limpieza Terminada ✅';
      if (mentions('programación', 'asignada')) return 'Limpieza Programada 🧹';
    }
    return 'Limpieza 🧹';
  }
  return TITLES[action] || action.replace(/_/g, ' ');
}

const RECEPTION_MODULES = new Set(['', 'recepcion', 'reservas', 'portal_publico', 'llamadas']);

function typeOf(log: any): EventType {
  const action = (log.action || '').toLowerCase();
  const area = (log.module || '').toLowerCase();
  const has = (...words: string[]) => words.some(word => action.includes(word));
  if (has('checkin', 'check-in', 'check_in')) return 'checkin';
  if (has('checkout', 'check-out', 'check_out')) return 'checkout';
  if (has('finan', 'movimiento', 'transac', 'transfer_receipt', 'pago', 'payment', 'abono', 'nomina') || FINANCE_MODULES.has(area)) return 'finanzas';
  if (has('room_status', 'limpieza')) return 'limpieza';
  if (has('incidencia', 'mantenimiento', 'maintenance', 'tarea', '_task')) return 'tarea';
  if (area.includes('inventario') || has('stock', 'articulo', 'almacen')) return 'inventario';
  if (has('bloqueo', 'block')) return 'block';
  return RECEPTION_MODULES.has(area) ? 'booking' : 'sistema';
}

// Se crean una sola vez: crear un formato por registro era lo más lento de abrir cualquier pantalla (la campana los usa todos)
const DATE_KEY = new Intl.DateTimeFormat('fr-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }); // YYYY-MM-DD, del aparato
const DAY_FORMAT = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' });
const TIME_FORMAT = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Registro listo para mostrarse, con su día y hora */
export function toHistoryEvent(log: any): HistoryEvent {
  const title = titleOf(log);
  const at = new Date(log.created_at);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const rawDate = DATE_KEY.format(at);
  const date = rawDate === DATE_KEY.format() ? 'Hoy' : rawDate === DATE_KEY.format(yesterday) ? 'Ayer' : DAY_FORMAT.format(at);

  const { text, parsed } = parseLogDetails(log.details);
  const desc = text || `${log.department || 'Sistema'} · Módulo: ${log.module}`;
  return {
    id: String(log.id),
    type: typeOf(log),
    title: log.employee_name ? `${title} · ${log.employee_name}` : title,
    desc: log.room && !/habitaci[oó]n/i.test(desc) ? `Habitación ${log.room} · ${desc}` : desc,
    time: TIME_FORMAT.format(at),
    date,
    rawDate,
    module: log.module || 'recepcion',
    employee_name: log.employee_name || 'Sistema',
    details: log.details || '',
    room: log.room || undefined,
    rawLog: log,
    parsed
  };
}

/** Pantalla que abre un registro, o null si no lleva a ninguna */
export const resolveDeepLink = (log: any) => {
  const actionLower = (log.action || '').toLowerCase();
  const moduleLower = (log.module || '').toLowerCase();
  const detailsLower = (log.details || '').toLowerCase();

  const idMatch = log.details?.match(/(?:id|reserva|beds24|id_reserva)\s*#?[:\-]?\s*(\d{5,12})/i);

  if (
    actionLower.includes('sesion') || 
    actionLower.includes('turno') || 
    actionLower.includes('firma') || 
    actionLower.includes('inicio_sesion')
  ) {
    return null;
  }

  // SI TIENE UN ID DE RESERVA, PRIORIZAR ABRIR LA RESERVA ESPECÍFICA
  if (idMatch && idMatch[1]) {
    return `/reservas?id=${idMatch[1]}`;
  }

  if (
    moduleLower === 'mantenimiento' || 
    actionLower.includes('mantenimiento') || 
    actionLower.includes('maintenance') || 
    actionLower.includes('incidencia') || 
    actionLower.includes('tarea') || 
    actionLower.includes('task') ||
    detailsLower.includes('daño técnico') ||
    detailsLower.includes('mantenimiento')
  ) {
    return '/mantenimiento';
  }

  // Detección de Finanzas (se agrega 'payment' y 'abono')
  if (
    moduleLower === 'finanzas' || 
    actionLower.includes('finan') || 
    actionLower.includes('pago') || 
    actionLower.includes('payment') || 
    actionLower.includes('abono') || 
    actionLower.includes('transac')
  ) {
    return '/finanzas';
  }

  if (moduleLower === 'limpieza' || actionLower.includes('limpieza') || actionLower.includes('cambio_estado')) {
    return '/recepcion';
  }
  if (moduleLower === 'inventario' || actionLower.includes('inventario') || actionLower.includes('stock')) {
    return '/inventario';
  }
  if (moduleLower === 'equipo') {
    return '/equipo';
  }

  if (moduleLower === 'llamadas' || actionLower.includes('conmutador') || actionLower.includes('llamada')) {
    return '/reservas';
  }

  if (moduleLower === 'bot' || actionLower.includes('bot') || actionLower.includes('whatsapp')) {
    return '/reservas';
  }

  // checkin/checkout/reserva general
  if (actionLower.includes('check') || actionLower.includes('reserv') || moduleLower === 'recepcion') {
    return '/reservas';
  }

  return null;
};
