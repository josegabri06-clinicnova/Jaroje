import type { ReactNode } from 'react';
import { TONES, cx, type Tone } from './tones';

/** Barra de porcentaje con etiqueta a la izquierda y valor a la derecha (ventas por canal, stock del almacén) */
export function ProgressBar({ value, max = 100, label, right, tone = 'blue', barClassName, className }: {
  value: number; max?: number; label?: ReactNode; right?: ReactNode; tone?: Tone; barClassName?: string; className?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={className}>
      {(label || right) && (
        <div className="flex items-center justify-between gap-2 mb-1.5 text-[13px] font-semibold">
          <span className="text-zinc-800 truncate">{label}</span>
          {right && <span className={cx('tabular-nums shrink-0', TONES[tone].text)}>{right}</span>}
        </div>
      )}
      <div className="h-2.5 rounded-full bg-zinc-100 overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={cx('h-full rounded-full', barClassName ?? TONES[tone].solid)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
