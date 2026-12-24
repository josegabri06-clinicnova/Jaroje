import type { ReactNode } from 'react';
import { AlertCircle, Minus, Plus, X, type LucideIcon } from 'lucide-react';

/** Piezas y estilos que se repiten en el portal de venta */
export const CARD = 'rounded-3xl border border-zinc-200 bg-white p-5';
export const LABEL = 'block text-[13px] font-semibold text-zinc-600';
export const INPUT = 'w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-3 text-[15px] font-semibold text-zinc-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/15';
export const BUTTON_BASE = 'rounded-full py-4 text-[15px] font-bold leading-tight flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100';
export const BUTTON = `w-full px-5 ${BUTTON_BASE}`;

const ROUND = 'w-10 h-10 shrink-0 rounded-full flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-35 disabled:cursor-not-allowed disabled:active:scale-100';

/** Contador con botones − y +. Los botones se apagan al llegar al mínimo o al máximo */
export function Stepper({ label, value, min = 0, max, onChange, children }: {
  label: string; value: number; min?: number; max: number; onChange: (delta: 1 | -1) => void;
  /** Lo que va entre los botones, si no es solo el número */
  children?: ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center justify-between gap-1 rounded-full border border-zinc-200 bg-white p-1">
      <button type="button" disabled={value <= min} onClick={() => onChange(-1)} aria-label="−1" className={`${ROUND} bg-zinc-100 text-zinc-800`}><Minus size={16} /></button>
      {children ?? <span aria-live="polite" className="w-7 text-center text-[16px] font-bold tabular-nums text-zinc-900">{value}</span>}
      <button type="button" disabled={value >= max} onClick={() => onChange(1)} aria-label="+1" className={`${ROUND} bg-brand text-white`}><Plus size={16} /></button>
    </div>
  );
}

/** Nº de adultos o de niños: con los botones o escribiéndolo */
export function GuestCounter({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const set = (next: number) => onChange(Math.max(min, Math.min(max, next)));
  return (
    <div className="min-w-0">
      <p className={`${LABEL} mb-1.5`}>{label}</p>
      <Stepper label={label} value={value} min={min} max={max} onChange={delta => set(value + delta)}>
        <input
          type="number" inputMode="numeric" min={min} max={max} aria-label={label} value={value}
          onChange={e => { const typed = parseInt(e.target.value, 10); set(Number.isNaN(typed) ? min : typed); }}
          onFocus={e => e.target.select()}
          className="w-full min-w-0 appearance-none bg-transparent text-center text-[16px] font-bold text-zinc-900 outline-none"
        />
      </Stepper>
    </div>
  );
}

const TONES = {
  amber: 'border-amber-300 bg-amber-50 text-amber-900',
  rose: 'border-rose-200 bg-rose-50 text-rose-700',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
};

export function Notice({ tone, icon: Icon = AlertCircle, onClose, children }: { tone: keyof typeof TONES; icon?: LucideIcon; onClose?: () => void; children: ReactNode }) {
  return (
    <div role={tone === 'rose' ? 'alert' : undefined} className={`flex items-start gap-2.5 rounded-2xl border p-3.5 text-[13px] font-medium leading-snug ${TONES[tone]}`}>
      <Icon size={17} className="mt-px shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && <button type="button" onClick={onClose} aria-label="Cerrar" className="-m-2 shrink-0 p-2 cursor-pointer"><X size={16} /></button>}
    </div>
  );
}

/** Línea "dato: valor" del resumen */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-zinc-100 pt-3">
      <span className="text-zinc-600">{label}</span>
      <span className="text-right font-bold">{children}</span>
    </div>
  );
}
