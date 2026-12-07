import type { ReactNode } from 'react';
import { cx } from './tones';

/** Tarjeta blanca con borde fino y sombra suave. `padded` = relleno estándar (por defecto). */
export function Card({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <div className={cx('bg-white border border-zinc-200/70 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)]', padded && 'p-4', className)}>
      {children}
    </div>
  );
}
