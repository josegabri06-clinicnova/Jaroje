import { es } from 'date-fns/locale';
import { MessageCircle } from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { cx } from '@/components/ui/tones';
import { safeFormatDate } from '@/lib/safe-format-date';
import { normalizePhone } from '@/lib/phone';
import { compareByRoom, getRoomCategoryLabel, getUnitDisplay } from '@/lib/rooms';
import { ROOM_KPIS, type RoomKpi, type RoomToday } from '@/lib/rooms-today';

/** Listas que se abren al tocar una cifra del día: de huéspedes o de habitaciones */
export type KpiType = 'encasa' | 'llegan' | 'salen' | RoomKpi;

const EMERALD = 'bg-emerald-100 text-emerald-800';
const TITLES: Record<KpiType, { title: string; badge: string }> = {
  encasa: { title: 'Huéspedes en casa', badge: 'bg-zinc-900 text-white' },
  llegan: { title: 'Llegadas de hoy', badge: EMERALD },
  salen: { title: 'Salidas de hoy', badge: 'bg-zinc-100 text-zinc-700' },
  disponibles: { title: 'Habitaciones disponibles', badge: EMERALD },
  programada: { title: 'Limpiezas programadas', badge: 'bg-amber-100 text-amber-800' },
  checkout: { title: 'Check-out / salidas', badge: 'bg-rose-100 text-rose-800' },
  terminada: { title: 'Limpiezas terminadas', badge: 'bg-blue-100 text-blue-800' },
};

function roomBadge(r: RoomToday): { label: string; classes: string } {
  if (r.operStatus === 'salida_hoy') return { label: 'Salida hoy (pendiente)', classes: 'bg-rose-100 text-rose-800 border-rose-300' };
  if (r.operStatus === 'sucio_checkout') return { label: 'Check-out registrado', classes: 'bg-red-600 text-white border-red-700' };
  if (r.operStatus === 'limpieza_profunda') return { label: 'Limpieza profunda', classes: 'bg-orange-500 text-white border-orange-600' };
  if (r.operStatus === 'en_limpieza') return { label: 'En limpieza', classes: 'bg-amber-400 text-amber-950 border-amber-500' };
  if (r.operStatus === 'limpieza_programada' || r.serviceToday) return { label: 'Limpieza programada', classes: 'bg-amber-400 text-amber-950 border-amber-500' };
  if (r.operStatus === 'limpia') return { label: 'Limpieza finalizada', classes: 'bg-blue-600 text-white border-blue-700' };
  return { label: 'Disponible', classes: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
}

function stayBadge(r: any, today: string): { label: string; classes: string } {
  if (r.checked_out) return { label: 'Check-out registrado', classes: 'bg-zinc-100 text-zinc-500 border-zinc-200' };
  if (r.check_out === today) return { label: 'Pendiente check-out', classes: 'bg-rose-100 text-rose-800 border-rose-300' };
  if (r.checked_in) return { label: 'En casa', classes: 'bg-zinc-900 text-white border-zinc-900' };
  if (r.check_in === today) return { label: 'Pendiente check-in', classes: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
  return { label: 'Confirmada', classes: 'bg-blue-50 text-blue-800 border-blue-200' };
}

const day = (date: string) => safeFormatDate(`${date}T12:00:00`, 'dd MMM', { locale: es });
const Badge = ({ label, classes }: { label: string; classes: string }) =>
  <span className={cx('inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold', classes)}>{label}</span>;

export function KpiSheet({ type, rooms, guests, todayStr, onClose, onRoom, onGuest, showWhatsApp }: {
  type: KpiType; rooms: RoomToday[]; todayStr: string; onClose: () => void; onRoom: (room: RoomToday) => void;
  guests: Record<'encasa' | 'llegan' | 'salen', any[]>;
  /** Al tocar un huésped; sin él la lista es solo de lectura (Limpieza) */
  onGuest?: (reserva: any) => void;
  showWhatsApp?: boolean;
}) {
  const { title, badge } = TITLES[type];
  const isGuestList = type === 'encasa' || type === 'llegan' || type === 'salen';
  const stays = isGuestList ? [...guests[type]].sort(compareByRoom) : [];
  const roomList = isGuestList ? [] : rooms.filter(ROOM_KPIS[type]);
  const total = stays.length + roomList.length;

  return (
    <BottomSheet title={title} onClose={onClose} className="space-y-2.5"
      badge={<span className={cx('rounded-full px-2.5 py-0.5 text-[12px] font-extrabold tabular-nums', badge)}>{total}</span>}>
      {total === 0 && (
        <p className="py-8 text-center text-[13px] font-medium text-zinc-500">
          {isGuestList ? 'No hay huéspedes en esta lista hoy.' : 'No hay habitaciones en esta categoría para hoy.'}
        </p>
      )}

      {roomList.map(r => (
        <button key={r.room} type="button" onClick={() => onRoom(r)}
          className="w-full rounded-2xl border border-zinc-200 p-3.5 text-left flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition-transform">
          <span className="min-w-0">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-extrabold text-zinc-900">Habitación {r.room}</span>
              <Badge {...roomBadge(r)} />
            </span>
            <span className="mt-0.5 block text-[12px] font-medium text-zinc-500">{getRoomCategoryLabel(r.room)}</span>
          </span>
          <span className="shrink-0 text-[12px] font-bold text-brand">Ver →</span>
        </button>
      ))}

      {stays.map(r => {
        const phone = showWhatsApp ? normalizePhone(r.guest_phone) : '';
        return (
          <div key={r.id} onClick={onGuest && (() => onGuest(r))}
            className={cx('rounded-2xl border border-zinc-200 p-3.5 space-y-2.5', onGuest && 'cursor-pointer active:scale-[0.99] transition-transform')}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-[14.5px] font-extrabold text-zinc-900 leading-tight break-words">{r.guest_name || 'Huésped sin nombre'}</h4>
                <span className="text-[11px] font-medium text-zinc-500">Reserva {r.id}</span>
              </div>
              <span className="shrink-0 rounded-lg bg-zinc-900 px-2.5 py-1 text-[12px] font-bold text-white">
                Hab {getUnitDisplay(r.room_name || r.room || '') || 'sin asignar'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap text-[12px] font-semibold text-zinc-700">
              <span>{day(r.check_in)} → {day(r.check_out)} · {r.nights || 1} n · {r.channel || 'Directo'}</span>
              <Badge {...stayBadge(r, todayStr)} />
            </div>
            {phone && (
              <a href={`https://wa.me/${phone}`} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[12px] font-bold text-emerald-700">
                <MessageCircle size={13} /> WhatsApp
              </a>
            )}
          </div>
        );
      })}
    </BottomSheet>
  );
}
