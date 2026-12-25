import { areBookingsInSameGroup, detectAndAdjustGroupGuests } from '@/lib/beds24-pure';
import { isUpcomingArrival } from '@/lib/reservas-proximas';
import { normalizeText } from '@/lib/format';

/**
 * Cálculos de la lista de Reservas: qué entra en cada pestaña, en qué orden, los grupos y la búsqueda. Son funciones puras para poder
 * guardar el resultado (useMemo): antes se repetía todo en cada redibujado de la pantalla, incluso al teclear dentro de una ficha.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- las reservas llegan de Beds24 y de la base sin un tipo común */

const DAY_MS = 86_400_000;
const CANCELLED_HISTORY_DAYS = 30;

// Las fechas son textos aaaa-mm-dd…: compararlos directamente da el mismo orden que localeCompare y es mucho más rápido
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function isReservationNew(r: any): boolean {
  if (r && r.is_new_override !== undefined) return r.is_new_override;
  if (!r || r.is_acknowledged || r.status === 'cancelled') return false;
  return true;
}

export type WhatsappAlerts = Record<string, { template: string; attempts: number }[]>;

/** Avisos de WhatsApp sin entregar de una reserva (en una tarjeta de grupo, los de todas sus habitaciones) */
export const whatsappAlertsOf = (r: any, alerts: WhatsappAlerts) =>
  (r?.is_group_card ? (r.group_members || []) : [r]).flatMap((m: any) => alerts[String(m?.id)] || []);

const cancelDate = (r: any): string => r.cancelled_at || r.updated_at || r.booking_time || r.check_in || '';

/** Reservas de cada apartado, ya ordenadas */
export function splitReservas(reservas: any[], todayStr: string, now = Date.now()) {
  const active: any[] = [], completed: any[] = [], cancelled: any[] = [], blocked: any[] = [];
  for (const r of reservas) {
    if (r.status === 'black') blocked.push(r);
    else if (r.status === 'cancelled') {
      // Las canceladas se ven durante un mes; sin fecha válida, siempre
      const at = new Date(cancelDate(r)).getTime();
      const days = (now - at) / DAY_MS;
      if (Number.isNaN(at) || (days >= -1 && days <= CANCELLED_HISTORY_DAYS)) cancelled.push(r);
    }
    // Activas: sin check-out hecho y con la salida hoy o después (en el hotel o por llegar)
    else if (!r.is_checked_out && r.check_out >= todayStr) active.push(r);
    else if (r.is_checked_out || r.check_out < todayStr) completed.push(r);
  }
  return {
    active: active.sort((a, b) => byText(a.check_in || '', b.check_in || '') || byText(a.check_out || '', b.check_out || '')),
    completed: completed.sort((a, b) => byText(b.check_out || '', a.check_out || '') || byText(b.check_in || '', a.check_in || '')),
    cancelled: cancelled.sort((a, b) => byText(cancelDate(b), cancelDate(a))),
    blocked: blocked.sort((a, b) => byText(b.check_in || '', a.check_in || '')),
  };
}

export type ReservasSplit = ReturnType<typeof splitReservas>;

/** Reservas de la pestaña elegida, antes de buscar y filtrar */
export function reservasOfTab(split: ReservasSplit, tab: string, todayStr: string): any[] {
  if (tab === 'Canceladas') return split.cancelled;
  if (tab === 'Completadas') return split.completed;
  if (tab === 'Bloqueos') return split.blocked;
  return tab === 'Próximas' ? split.active.filter(r => isUpcomingArrival(r, todayStr)) : split.active;
}

/** Une las habitaciones de un grupo en una sola tarjeta */
export function buildGroupCard(members: any[], capacitySettings?: any): any {
  if (!members || members.length === 0) return null;
  if (members.length === 1) return members[0];

  const price = members.reduce((sum, m) => sum + Number(m.price_estimate || m.price || 0), 0);
  const deposit = Math.min(price, members.reduce((sum, m) => sum + Number(m.deposit || 0), 0));
  const isAllOta = members.every(m => m.channel && ['airbnb', 'booking', 'expedia'].some(c => m.channel.toLowerCase().includes(c)));
  const isAllSettled = members.every(m => m.is_checked_in || m.checked_in === true || m.is_checked_out || m.checked_out === true);
  const guests = detectAndAdjustGroupGuests(members, capacitySettings || undefined);

  return {
    ...members[0],
    room_name: members.map(m => m.room_name || m.room).filter(Boolean).join(', '),
    price_estimate: price,
    price,
    price_per_night: undefined,
    deposit,
    balance: isAllOta || isAllSettled ? 0 : Math.max(0, price - deposit),
    num_adult: guests.groupTotalAdults,
    num_child: guests.groupTotalChildren,
    is_group_card: true,
    group_members: guests.members,
    is_new_override: members.some(isReservationNew),
    transfer_receipts: members.flatMap(m => (Array.isArray(m.transfer_receipts) ? m.transfer_receipts : [])),
  };
}

/** Lista con los grupos unidos en una tarjeta (o desglosados, si se han separado a mano) */
export function groupReservations(list: any[], separatedIds: string[], capacitySettings?: any): any[] {
  // Dos habitaciones solo pueden ser del mismo grupo si coinciden en fechas y canal: se comparan entre ellas y no con toda la lista
  const candidates = new Map<string, any[]>();
  const keyOf = (r: any) => `${r.check_in || r.arrival}|${r.check_out || r.departure}|${String(r.channel || '').toLowerCase().trim()}`;
  for (const r of list) {
    const key = keyOf(r);
    const same = candidates.get(key);
    if (same) same.push(r); else candidates.set(key, [r]);
  }

  const grouped: any[] = [];
  const done = new Set<string>();
  const withGuests = (r: any, extra?: object) => ({ ...r, ...extra, display_num_adult: Number(r.num_adult || 1), display_num_child: Number(r.num_child || 0) });

  for (const r of list) {
    if (done.has(String(r.id))) continue;
    const members = [r, ...candidates.get(keyOf(r))!.filter(o => areBookingsInSameGroup(r, o))];
    members.forEach(m => done.add(String(m.id)));

    if (members.length === 1) grouped.push(withGuests(r));
    else if (members.some(m => separatedIds.includes(String(m.id)))) {
      const ids = members.map(m => String(m.id));
      members.forEach((m, i) => grouped.push(withGuests(m, {
        is_separated_group_member: true, group_sibling_ids: ids, group_total_rooms: members.length, group_room_index: i + 1,
      })));
    } else grouped.push(buildGroupCard(members, capacitySettings));
  }
  return grouped;
}

const OTAS = ['airbnb', 'booking', 'expedia', 'vrbo'];

/** Venta directa: ni de una plataforma (por canal o por nombre) ni un bloqueo */
function isDirect(r: any): boolean {
  const channel = (r.channel || '').toLowerCase();
  const guest = (r.guest_name || '').toLowerCase();
  return !OTAS.some(c => channel.includes(c) || guest.includes(c)) && channel.trim() !== 'bloqueo' && r.status !== 'black';
}
const lacksDeposit = (r: any) => isDirect(r) && (!r.deposit || Number(r.deposit) === 0) && Number(r.price_estimate || r.price || 0) > 0;
const hasPendingReceipt = (r: any) => Array.isArray(r.transfer_receipts) && r.transfer_receipts.some((tr: any) => tr.status === 'pending');

/** Cifras de las pestañas con aviso */
export function countTabs(active: any[]) {
  return {
    nuevas: active.filter(isReservationNew).length,
    sinAnticipo: active.filter(lacksDeposit).length,
    porAprobar: active.filter(hasPendingReceipt).length,
  };
}

// Pestañas que filtran dentro de las activas. Las demás ya vienen filtradas; si no están aquí, la pestaña es el nombre de un canal
const TAB_RULES: Record<string, (r: any) => boolean> = {
  'Nuevas': isReservationNew,
  'Por Aprobar': hasPendingReceipt,
  'Sin Anticipo': lacksDeposit,
  'Directas': isDirect,
};
const WHOLE_TABS = ['Todas', 'Próximas', 'Completadas', 'Canceladas', 'Bloqueos'];

export function filterReservas(grouped: any[], { search, tab, startDate, endDate }: { search: string; tab: string; startDate: string; endDate: string }): any[] {
  const text = normalizeText(search);
  const rule = WHOLE_TABS.includes(tab) ? null : TAB_RULES[tab] || ((r: any) => r.channel === tab);
  return grouped.filter(r => {
    const members = r.is_group_card ? r.group_members : [r];
    if (search && !normalizeText(r.guest_name).includes(text) && !members.some((m: any) => m.id?.toString().includes(search))) return false;
    if (rule && !members.some(rule)) return false;
    if (tab === 'Canceladas') return true;
    // El rango de fechas incluye las estancias que lo tocan
    return (!startDate || r.check_out >= startDate) && (!endDate || r.check_in <= endDate);
  });
}
