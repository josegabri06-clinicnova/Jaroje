import type { ReactNode } from 'react';
import { cx } from './tones';

/** Título de sección con subtítulo opcional y algo a la derecha (una píldora, un botón) */
export function SectionHeader({ title, subtitle, right, className }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-[19px] font-extrabold tracking-tight text-zinc-900 leading-tight">{title}</h2>
        {subtitle && <p className="text-[12.5px] text-zinc-500 font-medium mt-0.5">{subtitle}</p>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}
