"use client";

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, X } from 'lucide-react';
import { STAT_INFO, type StatKey } from '@/lib/analytics-info';

/** Botón (i) de una estadística: al pulsarlo explica para qué sirve y cómo se calcula */
export function InfoStat({ stat, className = 'text-zinc-400 hover:text-zinc-700' }: { stat: StatKey; className?: string }) {
  const [open, setOpen] = useState(false);
  const info = STAT_INFO[stat];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {/* El margen negativo agranda la zona que se puede tocar sin mover lo de alrededor */}
      <button type="button" onClick={() => setOpen(true)} aria-label={`Información de ${info.title}`}
        className={`shrink-0 p-2 -m-2 inline-flex cursor-pointer ${className}`}>
        <Info size={14} />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[10000] bg-zinc-900/60 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={info.title} onClick={e => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 max-h-[85vh] overflow-y-auto text-left normal-case tracking-normal">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[16px] font-extrabold text-zinc-900">{info.title}</h3>
              <button type="button" autoFocus onClick={() => setOpen(false)} aria-label="Cerrar" className="p-2 -m-2 text-zinc-400 hover:text-zinc-700 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <p className="mt-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Para qué sirve</p>
            <p className="mt-1 text-[13px] leading-relaxed font-medium text-zinc-700">{info.use}</p>
            <p className="mt-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Fórmula</p>
            <p className="mt-1 rounded-xl bg-zinc-100 p-3 text-[13px] leading-relaxed font-bold text-zinc-900 whitespace-pre-line">{info.formula}</p>
            {info.note && <p className="mt-3 text-[12px] leading-relaxed font-medium text-zinc-500">{info.note}</p>}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
