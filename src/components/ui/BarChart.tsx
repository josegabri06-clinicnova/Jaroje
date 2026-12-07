import { cx } from './tones';

export type Bar = { label: string; value: number; className?: string; caption?: string };

/**
 * Gráfico de barras hecho solo con CSS (sin librerías: 0 KB extra). Cada barra puede tener su color (`className`, p. ej.
 * 'bg-season-alta') y un texto encima (`caption`, p. ej. "3.2k"). Para comparar dos series, usar dos BarChart.
 */
export function BarChart({ bars, height = 120, className, ariaLabel, barClassName = 'bg-blue-500' }: {
  bars: Bar[]; height?: number; className?: string; ariaLabel?: string; barClassName?: string;
}) {
  const max = Math.max(0, ...bars.map(b => b.value));
  return (
    <div className={className} role="img" aria-label={ariaLabel ?? bars.map(b => `${b.label}: ${b.caption ?? b.value}`).join(', ')}>
      <div className="flex items-end gap-1" style={{ height }}>
        {bars.map((b, i) => (
          <div key={`${b.label}-${i}`} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center">
            {b.caption && <span className="text-[9.5px] font-semibold text-zinc-500 mb-0.5 tabular-nums whitespace-nowrap">{b.caption}</span>}
            <div
              className={cx('w-full rounded-t-md', b.className ?? barClassName)}
              style={{ height: max > 0 ? `${Math.max(2, (b.value / max) * 100)}%` : '2%' }}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-1 mt-1">
        {bars.map((b, i) => (
          <span key={`${b.label}-${i}`} className="flex-1 min-w-0 text-center text-[10px] font-medium text-zinc-400 truncate">{b.label}</span>
        ))}
      </div>
    </div>
  );
}
