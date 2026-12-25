import type { ReactNode } from 'react';
import { cx } from './tones';

/** Botón redondo de icono para la cabecera de una pantalla. `primary`: la acción principal (crear) */
export function IconButton({ label, onClick, children, primary, disabled }: { label: string; onClick: () => void; children: ReactNode; primary?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={cx('w-11 h-11 shrink-0 rounded-full flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-50',
        primary ? 'bg-brand text-white' : 'border border-zinc-200 bg-white text-zinc-700')}>
      {children}
    </button>
  );
}
