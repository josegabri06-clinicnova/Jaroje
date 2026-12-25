import type { ReactNode } from 'react';
import { TONES, cx, type Tone } from './tones';

/** Cifra destacada: icono y etiqueta pequeños arriba, número grande del color del tono ("Llegan hoy 6", "Ocupación 82%") */
export function StatTile({ label, value, icon, tone = 'zinc', hint, className, onClick, info }: {
  label: ReactNode; value: ReactNode; icon?: ReactNode; tone?: Tone; hint?: ReactNode; className?: string; onClick?: () => void;
  /** Botón de ayuda junto a la etiqueta. No usar con `onClick`: quedaría un botón dentro de otro */
  info?: ReactNode;
}) {
  const t = TONES[tone];
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-500">
        {icon && <span className={cx('shrink-0 max-[350px]:hidden', t.icon)}>{icon}</span>}
        <span className="truncate">{label}</span>
        {info}
      </div>
      <div className={cx('mt-1.5 text-[28px] leading-none font-extrabold tracking-tight tabular-nums', t.text)}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-zinc-400 font-medium truncate">{hint}</div>}
    </>
  );
  const base = 'flex flex-col min-w-0 bg-white border border-zinc-200/70 rounded-2xl p-3 sm:p-3.5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
  return onClick
    ? <button type="button" onClick={onClick} className={cx(base, 'w-full hover:border-zinc-300 active:scale-[0.98] transition-transform cursor-pointer', className)}>{body}</button>
    : <div className={cx(base, className)}>{body}</div>;
}
