import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cx } from './tones';

/** Hoja que sube desde abajo en el móvil: título, cuerpo con su propio desplazamiento y cierre al tocar fuera */
export function BottomSheet({ title, badge, subtitle, onClose, children, className }: {
  title: ReactNode; badge?: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; className?: string;
}) {
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col justify-end bg-zinc-950/50 animate-in fade-in" role="dialog" aria-modal="true">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="relative bg-white rounded-t-[28px] shadow-2xl w-full max-w-md mx-auto max-h-[88dvh] flex flex-col animate-in slide-in-from-bottom-8">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 pt-5 pb-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-display text-[22px] leading-none text-zinc-900">{title}</h3>
              {badge}
            </div>
            {subtitle && <p className="mt-1 text-[12px] font-medium text-zinc-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar"
            className="shrink-0 w-9 h-9 rounded-full bg-zinc-100 text-zinc-600 flex items-center justify-center cursor-pointer active:scale-95 transition-transform">
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>
        <div className={cx('flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]', className)}>
          {children}
        </div>
      </div>
    </div>
  );
}
