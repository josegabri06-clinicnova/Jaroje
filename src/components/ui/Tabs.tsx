import type { ReactNode } from 'react';
import { cx } from './tones';

/** Pestañas en una barra: la elegida queda en blanco. Con `compact` ocupan solo su ancho */
export function Tabs<T extends string>({ value, onChange, options, compact, className }: {
  value: T; onChange: (value: T) => void; options: { id: T; label: ReactNode; icon?: ReactNode }[]; compact?: boolean; className?: string;
}) {
  return (
    <div className={cx('flex gap-1 rounded-full bg-zinc-200/60 p-1 select-none', compact && 'w-fit max-w-full', className)}>
      {options.map(({ id, label, icon }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={cx('flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2.5 text-[13px] font-bold leading-tight cursor-pointer transition-colors',
            !compact && 'flex-1', value === id ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600')}>
          {icon}
          {label}
        </button>
      ))}
    </div>
  );
}
