import { memo,type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { format,parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { ArrowDownLeft,ArrowUpRight,BedDouble,CheckCircle2,Clock,LogIn,User,XCircle } from 'lucide-react';
import { CHANNEL_COLLECT_OTAS } from '@/lib/channels';
import { fmtCurrency } from '@/lib/format';
import { isPlatformBooking } from '@/lib/reactivation-guard';
import { arrivalLabel,daysUntilArrival } from '@/lib/reservas-proximas';
import { isReservationNew,whatsappAlertsOf,type WhatsappAlerts } from '@/lib/reservas-lista';
import { useListInParts } from '@/lib/use-list-in-parts';

/* eslint-disable @typescript-eslint/no-explicit-any -- las reservas llegan de Beds24 y de la base sin un tipo común */

export type ReservationActions = {
  open: (r: any) => void;
  separate: (ids: string[]) => void;
  join: (ids: string[]) => void;
  acknowledge: (r: any) => void;
  sendLastNotice: (r: any) => void;
  cancelAndRelease: (r: any) => void;
};

type CardProps = {
  tab: string; todayStr: string; isAdmin: boolean; whatsappAlerts: WhatsappAlerts;
  /** Referencia a las últimas versiones de las acciones: así las tarjetas no se redibujan cuando cambia algo en la ficha abierta */
  actions: RefObject<ReservationActions | null>;
};

export function StatusBadge({ status, isCheckedIn, isCheckedOut }: { status: string, isCheckedIn?: boolean, isCheckedOut?: boolean }) {
  if (status === 'cancelled') return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
      <XCircle size={10} /> Cancelada
    </span>
  );
  if (isCheckedOut) return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-zinc-700 bg-zinc-100 px-2 py-0.5 rounded-md border border-zinc-200">
      <CheckCircle2 size={10} /> Check-out
    </span>
  );
  if (isCheckedIn) return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
      <LogIn size={10} /> En Casa
    </span>
  );
  if (status === 'confirmed') return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
      <CheckCircle2 size={10} /> Confirmada
    </span>
  );
  return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-100">
      <Clock size={10} /> Pendiente
    </span>
  );
}

// El calendario recuerda su primer día visible en sessionStorage: se deja ahí la fecha de llegada y se abre el calendario
const CALENDAR_START_KEY = 'jaroje_calendar_start_date';
function calendarStartFor(checkIn: unknown): string | null {
  if (!checkIn) return null;
  const d = parseISO(String(checkIn));
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

const ReservationCard = memo(function ReservationCard({ r, tab, todayStr, isAdmin, whatsappAlerts, actions }: CardProps & { r: any }) {
  const router = useRouter();
  const isArrival = r.check_in === todayStr;
  const isDeparture = r.check_out === todayStr;
  return (
    <div 
      onClick={() => actions.current?.open(r)}
      className="bg-white border border-zinc-200/80 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.03)] p-4 flex flex-col gap-3 hover:border-zinc-300 transition-colors active:scale-[0.99] cursor-pointer"
    >
      {/* Header */}
      <div className="flex justify-between items-start">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 border ${
            isArrival ? 'bg-emerald-50 border-emerald-100 text-emerald-600' :
            isDeparture ? 'bg-amber-50 border-amber-100 text-amber-600' :
            'bg-zinc-100 border-zinc-200 text-zinc-600'
          }`}>
            {isArrival ? <ArrowDownLeft size={18} strokeWidth={2.5} /> :
             isDeparture ? <ArrowUpRight size={18} strokeWidth={2.5} /> :
             <User size={18} strokeWidth={2.5} />}
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="font-semibold text-zinc-900 text-[14px] leading-tight">
                {r.guest_name} <span className="text-zinc-500 font-medium text-[11px]">({r.num_adult || 1}A{Number(r.num_child) > 0 ? ` / ${r.num_child}N` : ''})</span>
              </h3>
              {isReservationNew(r) && (
                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                  NUEVA
                </span>
              )}
              {isArrival && <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">HOY LLEGA</span>}
              {isDeparture && <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">HOY SALE</span>}
              {r.is_group_card && (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-200">
                  GRUPO CONSOLIDADO 🏨 ({r.group_members?.length || 2} habs)
                </span>
              )}
              {r.is_separated_group_member && (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                  PARTE DE GRUPO 🏨 ({r.group_room_index} de {r.group_total_rooms})
                </span>
              )}
            </div>
            <p className="text-[12.5px] font-bold text-zinc-700 mt-1 flex items-center gap-1.5">
              <BedDouble size={13} className="text-zinc-400" />
              <span>{r.room_name}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {r.is_group_card && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const memberIds = (r.group_members || []).map((m: any) => String(m.id));
                actions.current?.separate(memberIds);
              }}
              className="px-2 py-0.5 text-[10px] font-extrabold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
              title="Desglosar este grupo en habitaciones individuales"
            >
              🔓 Separar
            </button>
          )}
          {r.is_separated_group_member && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const siblingIds = r.group_sibling_ids || [String(r.id)];
                actions.current?.join(siblingIds);
              }}
              className="px-2 py-0.5 text-[10px] font-extrabold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
              title="Unir estas habitaciones en una sola reserva consolidada"
            >
              🔗 Consolidar
            </button>
          )}
          {whatsappAlertsOf(r, whatsappAlerts).length > 0 && (
            <span
              className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 font-extrabold rounded text-[10px] uppercase tracking-wide"
              title="WhatsApp no entregado: contactar por la OTA o por llamada"
            >
              ⚠ WhatsApp
            </span>
          )}
          <span className="px-2 py-0.5 bg-blue-50 border border-blue-100 text-blue-700 font-bold rounded text-[10px] uppercase tracking-wide">
            {r.channel}
          </span>
        </div>
      </div>

      {/* Desglose Financiero */}
      <div className="grid grid-cols-3 gap-2 text-center text-[12px] py-2 px-3 bg-zinc-50 border border-zinc-200 rounded-xl font-sans">
        <div>
          <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">Total</span>
          <span className="font-extrabold text-zinc-800">{fmtCurrency(r.price_estimate || 0, r.guest_name)}</span>
        </div>
        <div>
          <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">Anticipo</span>
          <span className="font-extrabold text-emerald-600">{fmtCurrency(r.deposit || 0, r.guest_name)}</span>
        </div>
        <div>
          <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">Adeudo</span>
          {(() => {
            const isOta = r.channel && CHANNEL_COLLECT_OTAS.some(c => r.channel.toLowerCase().includes(c));
            const balanceVal = isOta ? 0 : Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
            return (
              <span className={`font-black ${balanceVal > 0 ? 'text-amber-600' : 'text-zinc-600'}`}>
                {fmtCurrency(balanceVal, r.guest_name)}
              </span>
            );
          })()}
        </div>
      </div>

      {/* Fechas y Estancia */}
      {tab === 'Próximas' && r.check_in && (
        <div className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-3 py-1.5">
          {arrivalLabel(daysUntilArrival(r.check_in, todayStr))}
        </div>
      )}
      {tab === 'Sin Anticipo' && r.booking_time && (
        <div className="flex items-center gap-2 text-[11px] font-semibold bg-rose-50 border border-rose-100 rounded-lg px-3 py-1.5">
          <span className="text-rose-600">📅 Ingresada al sistema:</span>
          <strong className="text-rose-800">{format(parseISO(r.booking_time.split(' ')[0] || r.booking_time.split('T')[0]), 'dd MMM yyyy', { locale: es })}</strong>
          <span className="text-rose-500 ml-auto">
            {(() => {
              const createdDate = new Date(r.booking_time);
              const today = new Date();
              const d1 = new Date(createdDate.getFullYear(), createdDate.getMonth(), createdDate.getDate());
              const d2 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
              const diffTime = d2.getTime() - d1.getTime();
              const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
              return diffDays <= 0 ? 'Hoy' : diffDays === 1 ? 'Hace 1 día' : `Hace ${diffDays} días`;
            })()}
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-[11.5px] text-zinc-500 font-semibold border-t border-zinc-100 pt-2 px-1">
        <span>In: <strong className="text-zinc-800">{r.check_in ? format(parseISO(r.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</strong></span>
        <span className="shrink-0 bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded font-bold text-[10.5px]">{r.nights} noche{r.nights !== 1 ? 's' : ''}</span>
        <span>Out: <strong className="text-zinc-800">{r.check_out ? format(parseISO(r.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</strong></span>
      </div>

      <StatusBadge status={r.status} isCheckedIn={r.is_checked_in} isCheckedOut={r.is_checked_out} />

      {isAdmin && tab === 'Nuevas' && isReservationNew(r) && (
        <div className="flex gap-2 mt-2.5">
          <button
            onClick={e => { e.stopPropagation(); actions.current?.acknowledge(r); }}
            title="Revisado (quitar de Nuevas)"
            className="flex-[1.3] py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] cursor-pointer"
          >
            ✓ REVISADO
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              const start = calendarStartFor(r.check_in);
              if (start) {
                try { sessionStorage.setItem(CALENDAR_START_KEY, start); } catch {}
              }
              router.push('/calendario');
            }}
            className="flex-1 py-2.5 bg-white hover:bg-zinc-50 text-zinc-800 border border-zinc-300 font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] cursor-pointer"
          >
            📅 CALENDARIO
          </button>
        </div>
      )}

      {isAdmin && tab === 'Sin Anticipo' && (
        <div className="mt-2 flex flex-col gap-1.5 w-full">
          {r.last_notice_sent ? (
            <>
              <div className="w-full py-2 bg-zinc-100 text-zinc-600 border border-zinc-200/90 rounded-xl font-bold text-[10.5px] uppercase tracking-wider flex items-center justify-center gap-1.5">
                <span>ÚLTIMO AVISO ENVIADO</span>
                <span className="text-emerald-600">✅</span>
              </div>
              {!isPlatformBooking(r.channel, r.guest_name) && (
                <button
                  onClick={e => { e.stopPropagation(); actions.current?.cancelAndRelease(r); }}
                  className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  ❌ CANCELAR Y LIBERAR HABITACIÓN
                </button>
              )}
            </>
          ) : (
            <button
              onClick={e => { e.stopPropagation(); actions.current?.sendLastNotice(r); }}
              className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              ⚠️ ENVIAR ÚLTIMO AVISO (MENSAJE 2)
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/** Tarjetas de la lista de Reservas. Las primeras al momento y el resto según se baja */
export function ReservationList({ items, resetKey, ...card }: CardProps & { items: any[]; resetKey: string }) {
  const [shown, endMark] = useListInParts(items, resetKey);
  return (
    <div className="space-y-3">
      {shown.map(r => <ReservationCard key={r.id} r={r} {...card} />)}
      {endMark}
    </div>
  );
}
