import { useState } from 'react';
import { cx } from '@/components/ui/tones';
import { hotelToday } from '@/lib/hotel-date';

export type TaskFilter = 'nuevo' | 'pendiente' | 'en_proceso' | 'resuelta' | 'programado';

const STYLES = {
  main: 'bg-zinc-900 text-white',
  start: 'bg-amber-600 text-white',
  done: 'bg-emerald-600 text-white',
  soft: 'bg-zinc-100 text-zinc-700',
};

/** Botones de una tarea según el apartado en el que está. «Reprogramar» pide la fecha ahí mismo */
export function TaskActions({ filter, scheduledDate, approveLabel = 'Aprobar', onStatus, onReprogram, onFinish }: {
  filter: TaskFilter; scheduledDate?: string | null; approveLabel?: string;
  onStatus: (status: string) => void; onReprogram: (date: string) => Promise<void>; onFinish: () => void;
}) {
  const [date, setDate] = useState<string | null>(null);
  const reprogram = (label = 'Reprogramar') => ({ label, style: STYLES.soft, onClick: () => setDate(scheduledDate || hotelToday()) });

  const actions = {
    nuevo: [
      { label: approveLabel, style: STYLES.main, onClick: () => onStatus('pendiente') },
      { label: 'Iniciar', style: STYLES.start, onClick: () => onStatus('en_proceso') },
      reprogram(),
    ],
    pendiente: [{ label: 'Iniciar trabajo', style: STYLES.start, onClick: () => onStatus('en_proceso') }, reprogram()],
    programado: [{ label: 'Activar ahora', style: STYLES.main, onClick: () => onStatus('nuevo') }, reprogram('Cambiar fecha')],
    en_proceso: [
      { label: 'Volver a pendientes', style: STYLES.soft, onClick: () => onStatus('pendiente') },
      { label: 'Terminar', style: STYLES.done, onClick: onFinish },
    ],
    resuelta: [],
  }[filter];
  if (actions.length === 0) return null;

  const button = 'min-h-10 flex-auto rounded-xl px-3 text-[12px] font-bold whitespace-nowrap cursor-pointer active:scale-[0.97] transition-transform';
  return (
    <div className="flex flex-wrap gap-2" onClick={e => e.stopPropagation()}>
      {date !== null ? (
        <>
          <input type="date" aria-label="Nueva fecha" value={date} onChange={e => setDate(e.target.value)}
            className="min-h-10 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3 font-semibold text-zinc-900 outline-none focus:border-zinc-400" />
          <button type="button" disabled={!date} onClick={async () => { await onReprogram(date); setDate(null); }} className={cx(button, 'flex-none disabled:opacity-50', STYLES.main)}>Guardar</button>
          <button type="button" onClick={() => setDate(null)} className={cx(button, 'flex-none', STYLES.soft)}>Cancelar</button>
        </>
      ) : actions.map(({ label, style, onClick }) => (
        <button key={label} type="button" onClick={onClick} className={cx(button, style)}>{label}</button>
      ))}
    </div>
  );
}
