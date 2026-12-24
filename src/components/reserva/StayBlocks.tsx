import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { Minus, Plus } from 'lucide-react';
import { ChannelPill } from '@/components/ui/ChannelPill';

/** Piezas de la ficha de una reserva que comparten Calendario, Recepción y Reservas */

export function ChannelCard({ reserva }: { reserva: { channel?: string; status?: string } }) {
  return (
    <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
      <div>
        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
        <ChannelPill channel={reserva.channel} className="mt-1" />
      </div>
      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
        reserva.status === 'confirmed' ? 'bg-emerald-50 border-emerald-100 text-emerald-700' :
        reserva.status === 'cancelled' ? 'bg-rose-50 border-rose-100 text-rose-700' :
        'bg-zinc-100 border-zinc-200 text-zinc-600'
      }`}>
        {reserva.status === 'confirmed' ? 'Confirmada' : reserva.status === 'cancelled' ? 'Cancelada' : reserva.status || 'Activa'}
      </span>
    </div>
  );
}

export function StayDates({ reserva }: { reserva: { check_in?: string; check_out?: string; nights?: number } }) {
  return (
    <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
      <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-200 p-3 rounded-xl">
        <span>{reserva.check_in ? format(parseISO(reserva.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
        <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
          {reserva.nights || 0} noche{reserva.nights !== 1 ? 's' : ''}
        </span>
        <span>{reserva.check_out ? format(parseISO(reserva.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
      </div>
    </div>
  );
}

/** Noches de más al extender una estancia */
export function NightsStepper({ value, onChange }: { value: number; onChange: (nights: number) => void }) {
  return (
    <div className="flex items-center w-full bg-white border border-zinc-200 rounded-xl h-12 focus-within:border-zinc-400 transition-all">
      <button
        type="button"
        onClick={() => onChange(Math.max(1, value - 1))}
        className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 border-r border-zinc-100 cursor-pointer"
      >
        <Minus size={15} strokeWidth={2.5} />
      </button>
      <span className="flex-1 text-center font-bold text-[14px] text-zinc-900 select-none">
        {value} Noche{value !== 1 ? 's' : ''}
      </span>
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 border-l border-zinc-100 cursor-pointer"
      >
        <Plus size={15} strokeWidth={2.5} />
      </button>
    </div>
  );
}

/** La habitación no está libre en las noches que se quieren añadir */
export function ExtensionConflict({ isBlock }: { isBlock: boolean }) {
  return (
    <div className="bg-rose-50 border border-rose-100 text-rose-800 text-[11px] font-bold p-3 rounded-xl leading-snug animate-in fade-in duration-200 mt-2 mb-2 text-left">
      {isBlock ? (
        <>🛑 Bloqueo Activo: Esta habitación tiene un bloqueo de administración/mantenimiento para las nuevas fechas. No se puede realizar la extensión.</>
      ) : (
        <>🛑 Conflicto de Disponibilidad: Esta habitación ya se encuentra reservada u ocupada por otro huésped para las nuevas fechas. No se puede realizar la extensión.</>
      )}
    </div>
  );
}

/** Total de la reserva con la tarifa por noche propuesta al cambiar de habitación */
export function NewStayTotal({ nights, dailyRate, total }: { nights: number; dailyRate: string; total: number }) {
  return (
    <div className="bg-white border border-amber-200 rounded-xl p-3 flex items-center justify-between shadow-xs">
      <div>
        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block">
          Total de la Reserva ({nights} {nights === 1 ? 'noche' : 'noches'})
        </span>
        <div className="flex items-baseline gap-1.5 mt-0.5">
          <span className="text-[16px] font-black text-blue-900">
            ${total.toLocaleString('es-MX')}
          </span>
          <span className="text-[11px] font-bold text-zinc-400">MXN</span>
        </div>
      </div>
      <div className="text-right text-[10.5px] font-semibold text-zinc-500">
        <span>${Number(dailyRate).toLocaleString('es-MX')} × {nights} {nights === 1 ? 'noche' : 'noches'}</span>
      </div>
    </div>
  );
}
