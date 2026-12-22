/**
 * API de solo lectura para Excel (/api/reportes). Aquí está la LISTA CERRADA de lo que puede salir: cada tabla nombra sus columnas
 * una por una, así que una columna o una tabla nueva de la base no se publica sola.
 *
 * Nunca salen: los PIN, la llave de recuperación, el token de WhatsApp y demás claves (de `settings` solo las de AJUSTES_PUBLICOS),
 * las claves de Beds24, los accesos con huella o Face ID, los límites de intentos, las copias de respaldo ni los registros
 * técnicos. La contraseña del WiFi y el código del portón se tapan dentro de los textos.
 */
import { isTestGuest } from '@/lib/cancellation-policy';
import { isTestFinance } from '@/lib/finance-ids';
import { getTestReservationIds } from '@/lib/finances';
import 'server-only';
import { GUEST_ACCESS_CODES } from '@/lib/access-codes';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';

export type Row = Record<string, unknown>;
type Value = string | ((row: Row, ctx: Ctx) => unknown);
export interface Ctx {
  testIds?: Set<string>; origin: string; accounts?: Map<string, Row> }

interface Source {
  table: string;
  select: string;
  order: string[];
  /** Columna por la que filtran `desde` y `hasta` */
  date?: { column: string; type: 'date' | 'timestamp' };
  /** Condición fija (p. ej. qué ajustes se pueden leer) */
  only?: { column: string; values: string[] };
  pageSize?: number;
  columns: Value[];
  /** Cuando una fila de la base da varias de salida (conversaciones, listas guardadas en un ajuste) */
  expand?: (row: Row, ctx: Ctx, range: Range) => unknown[][];
  /** Filas que no salen (reservas de prueba) */
  skip?: (row: Row, ctx: Ctx) => boolean;
}

export interface Report {
  descripcion: string;
  columns: string[];
  sources: Source[];
  prepare?: (ctx: Ctx) => Promise<void>;
}

export interface Range { desde?: string; hasta?: string }

export const AJUSTES_PUBLICOS = [
  'capacity_settings', 'disable_automatic_whatsapp', 'inventory_categories', 'maintenance_schedules', 'ota_multipliers',
  'price_floors', 'season_base_prices', 'season_ranges', 'temp_discounts', 'beds24_mirror_synced_at', 'rates_mirror_synced_at',
];

const SECRET_TEXTS: RegExp[] = [
  new RegExp(GUEST_ACCESS_CODES.wifiPassword, 'gi'),
  new RegExp(`(?<!\\d)${GUEST_ACCESS_CODES.gateCode}(?!\\d)`, 'g'),
  /(?<=[?&](?:token|key|pin)=)[^&\s"']+/gi,
];

/** Tapa las claves de acceso que van escritas dentro de mensajes y detalles */
export function ocultarClaves(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return SECRET_TEXTS.reduce((text, secret) => text.replace(secret, '••••'), value);
}

const texto = (column: string): Value => (row) => ocultarClaves(row[column]);
const enlace = (column: string): Value => (row, ctx) => {
  const url = row[column];
  if (typeof url !== 'string' || !url) return null;
  if (url.startsWith('data:')) return null; // imagen incrustada: no es un enlace y pesa demasiado
  return url.startsWith('/') ? ctx.origin + url : url;
};
const json = (column: string): Value => (row) => {
  const v = row[column];
  return v == null ? null : ocultarClaves(typeof v === 'string' ? v : JSON.stringify(v));
};
const cuenta = (field: string): Value => (row, ctx) => ctx.accounts?.get(String(row.account_id))?.[field] ?? null;
const habitacionLocal: Value = (row) => {
  const unit = String(row.unit_id ?? '');
  if (/^\d+$/.test(unit) && String(row.room_id) === '685542') return String(499 + Number(unit));
  if (/^\d+$/.test(unit) && String(row.room_id) === '685543') return String(600 + Number(unit));
  return unit;
};
const noches: Value = (row) => {
  const n = (Date.parse(String(row.check_out)) - Date.parse(String(row.check_in))) / 86_400_000;
  return Number.isFinite(n) ? Math.round(n) : null;
};

/** Lee una lista o un objeto guardado como texto en `settings` */
function parseValue(row: Row): unknown {
  try {
    return JSON.parse(String(row.value));
  } catch {
    return null;
  }
}

const AUTORES: Array<[string, string]> = [['role_guest', 'Huésped'], ['role_bot', 'Bot'], ['role_manager', 'Personal']];

/** Una fila por mensaje: las conversaciones guardan todos sus mensajes en una sola celda */
function mensajes(conversation: Row, _ctx: Ctx, range: Range): unknown[][] {
  const list = Array.isArray(conversation.messages) ? (conversation.messages as Row[]) : [];
  const out: unknown[][] = [];
  for (const m of list) {
    const when = m?.timestamp ?? m?.sent_at ?? null;
    const at = Date.parse(String(when));
    if (range.desde && !(at >= Date.parse(startOfDay(range.desde)))) continue;
    if (range.hasta && !(at < Date.parse(endOfDay(range.hasta)))) continue;
    for (const [field, autor] of AUTORES) {
      if (!m?.[field]) continue;
      out.push([
        conversation.id, conversation.guest_name, conversation.guest_phone, when, autor, ocultarClaves(String(m[field])),
        m.template_name ?? m.meta_template ?? null, m.delivery_status ?? null, m.reservation_id ?? null,
      ]);
    }
  }
  return out;
}

export const REPORTES: Record<string, Report> = {
  reservas: {
    descripcion: 'Todas las reservas, incluidas las habitaciones 500 y 600 (filtra por fecha de entrada)',
    columns: ['origen', 'id_reserva', 'id_grupo', 'estado', 'canal', 'habitacion', 'nombre_habitacion', 'huesped', 'telefono', 'correo',
      'entrada', 'salida', 'noches', 'precio', 'anticipo', 'saldo', 'pagado_real', 'adultos', 'ninos', 'notas', 'cargos', 'creada'],
    sources: [
      {
        table: 'beds24_reservations',
        skip: (row) => isTestGuest(row.guest_name),
        select: 'id,master_id,status,channel,room,room_name,guest_name,guest_phone,guest_email,check_in,check_out,price,deposit,balance,actual_paid,num_adult,num_child,notes,invoice_items,created_at',
        order: ['id'],
        date: { column: 'check_in', type: 'date' },
        columns: [() => 'Beds24', 'id', 'master_id', 'status', 'channel', 'room', 'room_name', 'guest_name', 'guest_phone', 'guest_email',
          'check_in', 'check_out', noches, 'price', 'deposit', 'balance', 'actual_paid', 'num_adult', 'num_child', texto('notes'), json('invoice_items'), 'created_at'],
      },
      {
        table: 'local_reservas',
        skip: (row) => isTestGuest(row.guest_name),
        select: 'id,room_id,unit_id,status,channel,guest_name,phone,check_in,check_out,price,deposit,num_adult,num_child,notes,created_at',
        order: ['id'],
        date: { column: 'check_in', type: 'date' },
        columns: [() => 'Local', 'id', () => null, 'status', 'channel', habitacionLocal, () => null, 'guest_name', 'phone', () => null,
          'check_in', 'check_out', noches, 'price', 'deposit', () => null, () => null, 'num_adult', 'num_child', texto('notes'), () => null, 'created_at'],
      },
    ],
  },
  movimientos: {
    descripcion: 'Ingresos, gastos y traspasos de Finanzas',
    columns: ['fecha', 'tipo', 'monto', 'moneda', 'cuenta', 'categoria', 'descripcion', 'forma_de_pago', 'registrado'],
    prepare: async (ctx) => {
      const { data, error } = await supabase.from('accounts').select('id,name,currency');
      if (error) throw error;
      ctx.accounts = new Map((data || []).map((a: Row) => [String(a.id), a]));
      ctx.testIds = await getTestReservationIds();
    },
    sources: [{
      table: 'finances',
      skip: (row, ctx) => isTestFinance(row.description, ctx.testIds!),
      select: 'id,date,type,amount,account_id,category,description,payment_method,created_at',
      order: ['date', 'id'],
      date: { column: 'date', type: 'date' },
      columns: ['date', 'type', 'amount', cuenta('currency'), cuenta('name'), 'category', texto('description'), 'payment_method', 'created_at'],
    }],
  },
  cuentas: {
    descripcion: 'Cuentas y saldos',
    columns: ['cuenta', 'grupo', 'saldo', 'moneda', 'actualizada'],
    sources: [{ table: 'accounts', select: 'id,name,group_type,balance,currency,last_updated', order: ['id'], columns: ['name', 'group_type', 'balance', 'currency', 'last_updated'] }],
  },
  comprobantes: {
    descripcion: 'Comprobantes de transferencia enviados por huéspedes',
    columns: ['id_reserva', 'huesped', 'correo', 'monto', 'estado', 'notas', 'enlace', 'recibido'],
    sources: [{
      table: 'transfer_receipts',
      select: 'id,booking_id,guest_name,guest_email,amount,status,notes,receipt_url,created_at',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['booking_id', 'guest_name', 'guest_email', 'amount', 'status', texto('notes'), enlace('receipt_url'), 'created_at'],
    }],
  },
  facturas_solicitadas: {
    descripcion: 'Solicitudes de factura',
    columns: ['id_reserva', 'huesped', 'habitacion', 'monto', 'correo', 'uso_cfdi', 'estado', 'notas', 'enlace', 'solicitada'],
    sources: [{
      table: 'billing_requests',
      select: 'id,reservation_id,guest_name,room_name,amount,email,cfdi_use,status,notes,pdf_url,created_at',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['reservation_id', 'guest_name', 'room_name', 'amount', 'email', 'cfdi_use', 'status', texto('notes'), enlace('pdf_url'), 'created_at'],
    }],
  },
  checkins: {
    descripcion: 'Check-ins y check-outs (filtra por fecha de entrada)',
    columns: ['id_reserva', 'huesped', 'habitacion', 'entrada', 'salida', 'estado', 'registrado_por', 'enlace_documento', 'enlace_comprobante', 'registrado'],
    sources: [{
      table: 'checkins',
      select: 'id,reservation_id,guest_name,room,check_in_date,check_out_date,status,checked_in_by,document_url,receipt_url,created_at',
      order: ['created_at', 'id'],
      date: { column: 'check_in_date', type: 'date' },
      columns: ['reservation_id', 'guest_name', 'room', 'check_in_date', 'check_out_date', 'status', 'checked_in_by', enlace('document_url'), enlace('receipt_url'), 'created_at'],
    }],
  },
  habitaciones: {
    descripcion: 'Estado actual de cada habitación',
    columns: ['habitacion', 'estado', 'huesped', 'actualizado', 'actualizado_por'],
    sources: [{ table: 'room_status', select: 'room_number,status,guest_name,updated_at,updated_by', order: ['room_number'], columns: ['room_number', 'status', 'guest_name', 'updated_at', 'updated_by'] }],
  },
  inventario: {
    descripcion: 'Inventario del almacén',
    columns: ['articulo', 'categoria', 'existencias', 'minimo', 'actualizado_por', 'creado'],
    sources: [{ table: 'inventory', select: 'id,item_name,category,stock,min_stock,last_updated_by,created_at', order: ['id'], columns: ['item_name', 'category', 'stock', 'min_stock', 'last_updated_by', 'created_at'] }],
  },
  tareas: {
    descripcion: 'Tareas de limpieza y mantenimiento (filtra por fecha de creación)',
    columns: ['tipo', 'habitacion', 'descripcion', 'estado', 'reportada_por', 'programada', 'creada', 'resuelta', 'enlace_foto', 'enlace_foto_resolucion'],
    sources: [{
      table: 'tasks',
      select: 'id,type,room,description,status,reported_by,scheduled_date,created_at,resolved_at,photo_url,resolution_photo_url',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['type', 'room', texto('description'), 'status', 'reported_by', 'scheduled_date', 'created_at', 'resolved_at', enlace('photo_url'), enlace('resolution_photo_url')],
    }],
  },
  historial_empleados: {
    descripcion: 'Historial de acciones del personal',
    columns: ['fecha', 'codigo', 'empleado', 'departamento', 'modulo', 'accion', 'habitacion', 'detalle'],
    sources: [{
      table: 'employee_logs',
      select: 'id,created_at,employee_num,employee_name,department,module,action,room,details',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['created_at', 'employee_num', 'employee_name', 'department', 'module', 'action', 'room', texto('details')],
    }],
  },
  asistencia: {
    descripcion: 'Asistencia de los empleados: un turno por fila, con hora de entrada y de salida (filtra por fecha de la entrada)',
    columns: ['fecha', 'codigo', 'empleado', 'entrada', 'fecha_salida', 'salida', 'minutos', 'horas', 'estado'],
    sources: [{
      table: 'asistencia',
      select: 'id,work_date,employee_num,employee_name,entry_time,exit_date,exit_time,minutes,status',
      order: ['work_date', 'employee_num', 'id'],
      date: { column: 'work_date', type: 'date' },
      columns: [
        'work_date', 'employee_num', 'employee_name', 'entry_time', 'exit_date', 'exit_time', 'minutes',
        (row) => (row.status === 'completo' ? Math.round((Number(row.minutes) / 60) * 100) / 100 : null),
        (row) => ({ completo: 'Completo', en_curso: 'Trabajando', revisar: 'Por revisar' } as Record<string, string>)[String(row.status)] ?? row.status,
      ],
    }],
  },
  nomina: {
    descripcion: 'Pagos de nómina',
    columns: ['empleado', 'telefono', 'monto', 'tipo', 'periodo', 'notas', 'enviado_por_whatsapp', 'enlace', 'registrado'],
    sources: [{
      table: 'payroll',
      select: 'id,employee_name,employee_phone,amount,type,period,notes,whatsapp_sent,document_url,created_at',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['employee_name', 'employee_phone', 'amount', 'type', 'period', texto('notes'), 'whatsapp_sent', enlace('document_url'), 'created_at'],
    }],
  },
  empleados: {
    descripcion: 'Catálogo de empleados',
    columns: ['codigo', 'nombre', 'departamento', 'telefono'],
    sources: [{
      table: 'settings',
      select: 'key,value',
      order: ['key'],
      only: { column: 'key', values: ['official_employees'] },
      columns: [],
      expand: (row) => {
        const list = parseValue(row);
        return Array.isArray(list) ? list.map((e: Row) => [e.employee_num, e.full_name, e.department, e.phone ?? null]) : [];
      },
    }],
  },
  whatsapp: {
    descripcion: 'Plantillas de WhatsApp enviadas',
    columns: ['id_reserva', 'plantilla', 'telefono', 'estado', 'enviado'],
    sources: [{
      table: 'whatsapp_logs',
      select: 'id,reservation_id,template_name,phone,status,sent_at',
      order: ['sent_at', 'id'],
      date: { column: 'sent_at', type: 'timestamp' },
      columns: ['reservation_id', 'template_name', 'phone', 'status', 'sent_at'],
    }],
  },
  mensajes_ota: {
    descripcion: 'Mensajes enviados por Booking, Airbnb y Expedia',
    columns: ['id_reserva', 'canal', 'huesped', 'plantilla', 'mensaje', 'estado', 'enviado'],
    sources: [{
      table: 'ota_messages_log',
      select: 'id,booking_id,channel,guest_name,template_type,message,status,created_at',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['booking_id', 'channel', 'guest_name', 'template_type', texto('message'), 'status', 'created_at'],
    }],
  },
  conversaciones: {
    descripcion: 'Conversaciones de WhatsApp, un mensaje por fila',
    columns: ['id_conversacion', 'huesped', 'telefono', 'fecha', 'autor', 'mensaje', 'plantilla', 'entrega', 'id_reserva'],
    sources: [{
      table: 'conversations',
      select: 'id,guest_name,guest_phone,messages',
      order: ['id'],
      // `timestamp` es la última actividad: lo anterior a `desde` no puede tener mensajes del periodo
      pageSize: 100,
      columns: [],
      expand: mensajes,
    }],
  },
  llamadas: {
    descripcion: 'Llamadas recibidas en el conmutador',
    columns: ['telefono', 'nombre', 'estado', 'plantilla_enviada', 'enviada_el', 'atendida_por', 'atendida_el', 'notas', 'recibida'],
    sources: [{
      table: 'conmutador_calls',
      select: 'id,phone,caller_name,status,template_sent,template_sent_at,attended_by,attended_at,notes,created_at',
      order: ['created_at', 'id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['phone', 'caller_name', 'status', 'template_sent', 'template_sent_at', 'attended_by', 'attended_at', texto('notes'), 'created_at'],
    }],
  },
  precios: {
    descripcion: 'Tarifa por habitación y día (copia de Beds24)',
    columns: ['id_habitacion', 'fecha', 'precio', 'actualizado'],
    sources: [{
      table: 'beds24_rates',
      select: 'room_id,date,price,updated_at',
      order: ['room_id', 'date'],
      date: { column: 'date', type: 'date' },
      columns: ['room_id', 'date', 'price', 'updated_at'],
    }],
  },
  reglas_de_precio: {
    descripcion: 'Reglas de precio',
    columns: ['id_tipo_habitacion', 'tipo_regla', 'nombre', 'precio', 'desde', 'hasta', 'creada'],
    sources: [{
      table: 'pricing_rules',
      select: 'id,room_type_id,rule_type,name,price,start_date,end_date,created_at',
      order: ['id'],
      columns: ['room_type_id', 'rule_type', 'name', 'price', 'start_date', 'end_date', 'created_at'],
    }],
  },
  ajustes: {
    descripcion: 'Ajustes del negocio (temporadas, descuentos, mínimos…). Sin claves',
    columns: ['ajuste', 'valor', 'actualizado'],
    sources: [{
      table: 'settings',
      select: 'key,value,updated_at',
      order: ['key'],
      only: { column: 'key', values: AJUSTES_PUBLICOS },
      columns: ['key', 'value', 'updated_at'],
    }],
  },
  portal_reservas: {
    descripcion: 'Ajustes del portal del huésped por reserva',
    columns: ['id_reserva', 'pago_con_tarjeta', 'cuenta_transferencia', 'idioma', 'sin_notificaciones', 'creado', 'actualizado'],
    sources: [{
      table: 'booking_portal_settings',
      select: 'booking_id,show_card_payment,transfer_account,language,mute_notifications,created_at,updated_at',
      order: ['booking_id'],
      columns: ['booking_id', 'show_card_payment', json('transfer_account'), 'language', 'mute_notifications', 'created_at', 'updated_at'],
    }],
  },
  cotizaciones: {
    descripcion: 'Cotizaciones preparadas',
    columns: ['telefono', 'entrada', 'salida', 'adultos', 'ninos', 'noches', 'resumen', 'total', 'creada'],
    sources: [{
      table: 'cotizaciones_temp',
      select: 'id,telefono,fecha_entrada,fecha_salida,adultos,ninos,noches,resumen,total,created_at',
      order: ['id'],
      date: { column: 'created_at', type: 'timestamp' },
      columns: ['telefono', 'fecha_entrada', 'fecha_salida', 'adultos', 'ninos', 'noches', texto('resumen'), 'total', 'created_at'],
    }],
  },
  revisiones_precio: {
    descripcion: 'Avisos de precio mínimo marcados como revisados',
    columns: ['id_reserva', 'revisado'],
    sources: [{ table: 'price_floor_reviews', select: 'reservation_id,reviewed_at', order: ['reservation_id'], columns: ['reservation_id', 'reviewed_at'] }],
  },
};

// México central no tiene horario de verano: el día del hotel va siempre a UTC-6
const startOfDay = (day: string) => `${day}T00:00:00-06:00`;
const endOfDay = (day: string) => `${new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T00:00:00-06:00`;

/** Fecha AAAA-MM-DD que exista de verdad */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const PAGE = 1000;
const MAX_PAGES = 500;

async function fetchPage(source: Source, range: Range, from: number, size: number): Promise<Row[]> {
  let query = supabase.from(source.table).select(source.select);
  if (source.only) query = query.in(source.only.column, source.only.values);
  if (source.date) {
    const { column, type } = source.date;
    if (range.desde) query = query.gte(column, type === 'date' ? range.desde : startOfDay(range.desde));
    if (range.hasta) query = type === 'date' ? query.lte(column, range.hasta) : query.lt(column, endOfDay(range.hasta));
  }
  if (source.table === 'conversations' && range.desde) query = query.gte('timestamp', startOfDay(range.desde));
  for (const column of source.order) query = query.order(column, { ascending: true });
  const { data, error } = await query.range(from, from + size - 1);
  if (error) throw new Error(`${source.table}: ${error.message}`);
  return (data || []) as unknown as Row[];
}

/** Filas de salida de un reporte, por tandas: ni se carga todo en memoria ni se recorta a las 1.000 de Supabase */
export async function* leerReporte(report: Report, ctx: Ctx, range: Range): AsyncGenerator<unknown[][]> {
  await report.prepare?.(ctx);
  for (const source of report.sources) {
    const size = source.pageSize ?? PAGE;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error(`${source.table}: demasiadas filas`);
      const all = await fetchPage(source, range, page * size, size);
      const rows = source.skip ? all.filter((row) => !source.skip!(row, ctx)) : all;
      yield source.expand
        ? rows.flatMap((row) => source.expand!(row, ctx, range))
        : rows.map((row) => source.columns.map((c) => (typeof c === 'string' ? row[c] : c(row, ctx))));
      if (all.length < size) break;
    }
  }
}

// ── Formato ────────────────────────────────────────────────────────────────

const hotelTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** Las marcas de tiempo salen en hora del hotel, como se ven en la app */
export function valorSalida(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'string' && TIMESTAMP.test(value)) return hotelTime.format(new Date(value));
  return value;
}

// Números y teléfonos ("-500", "+52 958 116 8698") no pueden ser fórmulas
const PLAIN_NUMBER = /^[+-]?[\d\s().-]+$/;

export function celdaCsv(value: unknown): string {
  const v = valorSalida(value);
  if (v === null) return '';
  if (typeof v !== 'string') return typeof v === 'object' ? celdaCsv(JSON.stringify(v)) : String(v);
  // Excel (Power Query) corta la fila en los saltos de línea aunque vayan entre comillas
  let text = v.replace(/\r\n|\r|\n/g, ' | ');
  // Un texto escrito por un huésped no puede convertirse en fórmula al abrir el archivo
  if (/^[=+\-@\t]/.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const filaCsv = (values: unknown[]) => values.map(celdaCsv).join(',') + '\r\n';
