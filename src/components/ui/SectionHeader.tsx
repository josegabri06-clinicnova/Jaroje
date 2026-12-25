import type { ReactNode } from 'react';
import { cx } from './tones';

/** Título de sección con subtítulo opcional y algo a la derecha (una píldora, un botón) */
export function SectionHeader({ title, subtitle, right, className }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="font-display text-[27px] text-zinc-900 leading-[1.05]">{title}</h2>
        {subtitle && <p className="text-[13px] text-zinc-500 font-medium mt-1">{subtitle}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}
