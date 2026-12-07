import type { ReactNode } from 'react';
import { cx } from './tones';

/** Fila de lista: algo a la izquierda (avatar), título y subtítulo, y algo a la derecha (insignia, importe). Se apilan con divide-y. */
export function ListRow({ leading, title, subtitle, trailing, onClick, className }: {
  leading?: ReactNode; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; className?: string;
}) {
  const body = (
    <>
      {leading}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-bold text-zinc-900 truncate">{title}</div>
        {subtitle && <div className="text-[12px] text-zinc-500 font-medium truncate">{subtitle}</div>}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </>
  );
  const base = cx('flex items-center gap-3 py-2.5 w-full text-left', className);
  return onClick
    ? <button type="button" onClick={onClick} className={cx(base, 'hover:bg-zinc-50 -mx-2 px-2 rounded-xl cursor-pointer')}>{body}</button>
    : <div className={base}>{body}</div>;
}
