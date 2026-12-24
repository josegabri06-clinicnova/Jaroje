import type { ReactNode } from 'react';
import { es } from 'date-fns/locale';
import { CheckCircle2, MessageCircle, Sparkles, Wrench } from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { cx } from '@/components/ui/tones';
import { safeFormatDate } from '@/lib/safe-format-date';
import { normalizePhone } from '@/lib/phone';
import { getRoomCategoryLabel } from '@/lib/rooms';
import { type RoomOperationalStatus, type RoomToday } from '@/lib/rooms-today';

/** Quién mira la ficha: decide qué puede hacer (Administración todo, Recepción aprueba, Limpieza termina) */
type Viewer = 'admin' | 'recepcion' | 'limpieza';

const CLEANING = {
  label: 'Limpieza programada', classes: 'bg-amber-400 text-amber-950 border-amber-500',
  desc: 'Toca limpieza ordinaria: servicio de estancia (diario o cada tercer día) según las reservas de Beds24.',
};
const INFO: Record<RoomOperationalStatus, { label: string; classes: string; desc: string }> = {
  disponible: { label: 'Disponible', classes: 'bg-emerald-600 text-white border-emerald-700', desc: 'Limpia, revisada y lista para recibir huéspedes.' },
  ocupada: { label: 'Ocupada / reservada', classes: 'bg-zinc-100 text-zinc-700 border-zinc-300', desc: 'Tiene un huésped alojado o una llegada para hoy: no está disponible para nuevas llegadas sin reserva.' },
  salida_hoy: { label: 'Esperando salida', classes: 'bg-rose-100 text-rose-800 border-rose-300', desc: 'El huésped sale hoy. Cuando Recepción confirme el check-out podrá empezar la limpieza de salida.' },
  sucio_checkout: { label: 'Check-out: pendiente de limpieza', classes: 'bg-red-600 text-white border-red-700', desc: 'El huésped ya entregó las llaves. Necesita limpieza de salida antes de volver a rentarse.' },
  en_limpieza: CLEANING,
  limpieza_programada: CLEANING,
  limpieza_profunda: { label: 'Limpieza forzada', classes: 'bg-orange-500 text-white border-orange-600', desc: 'Necesita una limpieza profunda completa. Al terminarla quedará como disponible y se registrará en el historial.' },
  limpia: { label: 'Limpieza terminada', classes: 'bg-blue-600 text-white border-blue-700', desc: 'La limpieza está hecha. Falta que Recepción revise la habitación para dejarla disponible.' },
};

function Action({ onClick, disabled, className, children }: { onClick: () => void; disabled?: boolean; className: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={cx('w-full rounded-2xl border py-3.5 px-3 text-[13.5px] font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-50', className)}>
      {children}
    </button>
  );
}

const day = (date?: string) => safeFormatDate(date && `${date}T12:00:00`, 'd MMM', { locale: es });

/** Ficha de una habitación desde el tablero: en qué estado está, quién lo cambió y los pasos que puede dar quien la mira */
export function RoomStatusSheet({ room, viewer, stay, busy, onSetStatus, onReport, onClose }: {
  room: RoomToday; viewer: Viewer; busy: boolean; onClose: () => void;
  onSetStatus: (status: string) => void;
  /** Abrir una incidencia de mantenimiento para esta habitación */
  onReport: () => void;
  /** Reserva que la ocupa ahora (solo Administración la muestra aquí) */
  stay?: any;
}) {
  const status = room.operStatus;
  const info = INFO[status];
  const phone = stay ? normalizePhone(stay.guest_phone) : '';
  const canApprove = status === 'limpia' && viewer !== 'limpieza';
  const canFinish = viewer !== 'admin' && ['sucio_checkout', 'en_limpieza', 'limpieza_programada'].includes(status);

  return (
    <BottomSheet title={`Habitación ${room.room}`} subtitle={getRoomCategoryLabel(room.room)} onClose={onClose} className="space-y-4">
      <div className={cx('rounded-2xl border px-4 py-3 text-center text-[15px] font-extrabold', info.classes)}>{info.label}</div>

      {stay && status === 'ocupada' ? (
        <div className="rounded-2xl border border-zinc-200 p-4 space-y-2">
          <p className="text-[16px] font-extrabold text-zinc-900 leading-tight break-words">{stay.guest_name}</p>
          <p className="text-[13px] font-semibold text-zinc-600">
            {day(stay.check_in)} → {day(stay.check_out)} · {stay.nights} n · {stay.channel || 'Directo'}
          </p>
          <p className="text-[12px] font-medium text-zinc-500">{stay.room_name || stay.room} · Reserva {stay.id}</p>
          {phone && (
            <a href={`https://wa.me/${phone}`} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] font-bold text-emerald-700">
              <MessageCircle size={14} /> WhatsApp
            </a>
          )}
        </div>
      ) : (
        <p className="text-[13px] font-medium leading-relaxed text-zinc-600">{info.desc}</p>
      )}

      {(room.updatedBy || room.updatedAt) && (
        <dl className="rounded-2xl bg-zinc-50 px-4 py-3 space-y-1 text-[12.5px] font-medium text-zinc-500">
          {room.updatedBy && <div className="flex justify-between gap-3"><dt>{status === 'limpia' ? 'Limpiada por' : 'Último cambio por'}</dt><dd className="font-bold text-zinc-800 text-right">{room.updatedBy}</dd></div>}
          {room.updatedAt && <div className="flex justify-between gap-3"><dt>Fecha y hora</dt><dd className="font-bold text-zinc-800 text-right">{safeFormatDate(room.updatedAt, "d 'de' MMMM, h:mm a", { locale: es })}</dd></div>}
        </dl>
      )}

      <div className="space-y-2">
        {canApprove && (
          <>
            {viewer === 'recepcion' && (
              <p className="text-[12.5px] font-medium leading-relaxed text-zinc-600">
                Antes de habilitarla, revisa en persona que cumpla con la limpieza y las amenidades.
              </p>
            )}
            <Action onClick={() => onSetStatus('disponible')} disabled={busy} className="bg-emerald-600 border-emerald-700 text-white">
              <CheckCircle2 size={17} /> Aprobar y dejar disponible
            </Action>
          </>
        )}
        {canFinish && (
          <Action onClick={() => onSetStatus('limpia')} disabled={busy} className="bg-blue-600 border-blue-700 text-white">
            <Sparkles size={16} /> Finalizar limpieza
          </Action>
        )}
        {viewer !== 'admin' && status === 'limpieza_profunda' && (
          <Action onClick={() => onSetStatus('disponible')} disabled={busy} className="bg-emerald-600 border-emerald-700 text-white">
            <CheckCircle2 size={17} /> Limpieza terminada
          </Action>
        )}
        {viewer === 'admin' && status !== 'limpia' && (
          <div className="grid grid-cols-2 gap-2">
            <Action onClick={() => onSetStatus('disponible')} disabled={busy} className="bg-emerald-50 border-emerald-200 text-emerald-700">Marcar disponible</Action>
            <Action onClick={() => onSetStatus('limpia')} disabled={busy} className="bg-blue-50 border-blue-200 text-blue-700">Marcar limpia</Action>
            <Action onClick={() => onSetStatus('en_limpieza')} disabled={busy} className="bg-amber-50 border-amber-200 text-amber-700">Iniciar limpieza</Action>
            <Action onClick={() => onSetStatus('sucio_checkout')} disabled={busy} className="bg-rose-50 border-rose-200 text-rose-700">Marcar sucia</Action>
          </div>
        )}
        {(status === 'ocupada' || status === 'disponible') && (
          <Action onClick={() => onSetStatus('limpieza_profunda')} disabled={busy} className="bg-orange-50 border-orange-300 text-orange-700">Forzar limpieza</Action>
        )}
        <Action onClick={onReport} className="bg-white border-zinc-300 text-zinc-800">
          <Wrench size={15} /> Reportar a mantenimiento
        </Action>
      </div>
    </BottomSheet>
  );
}
