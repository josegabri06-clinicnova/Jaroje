import type { ReactNode } from 'react';
import { TONES, cx, type Tone } from './tones';

/** Aviso de color (stock bajo, incidencias, limpieza): icono y título en el color del tono, detalle debajo */
export function AlertCard({ title, children, icon, tone = 'rose', className, onClick }: {
  title: ReactNode; children?: ReactNode; icon?: ReactNode; tone?: Tone; className?: string; onClick?: () => void;
}) {
  const t = TONES[tone];
  const body = (
    <>
      <div className={cx('flex items-center gap-2 text-[14px] font-bold', t.text)}>
        {icon && <span className="shrink-0">{icon}</span>}
        <span className="min-w-0 truncate">{title}</span>
      </div>
      {children && <div className="mt-1 text-[12.5px] text-zinc-600 font-medium">{children}</div>}
    </>
  );
  const base = cx('rounded-2xl border p-3.5 text-left', t.soft, t.border, className);
  return onClick
    ? <button type="button" onClick={onClick} className={cx(base, 'w-full active:scale-[0.98] transition-transform cursor-pointer')}>{body}</button>
    : <div className={base}>{body}</div>;
}
