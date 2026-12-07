import type { ReactNode } from 'react';
import { TONES, cx, type Tone } from './tones';

/** Píldora suave (p. ej. "Beds24 en vivo", "Sincronizado", estados) */
export function Pill({ children, tone = 'zinc', icon, className }: { children: ReactNode; tone?: Tone; icon?: ReactNode; className?: string }) {
  const t = TONES[tone];
  return (
    <span className={cx('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap', t.soft, t.text, className)}>
      {icon}
      {children}
    </span>
  );
}
