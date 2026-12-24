import type { ReactNode } from 'react';
import { ChevronRight, Download, Eye } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

/** Pregunta si se quiere ver el informe en pantalla o descargarlo */
export function ExportSheet({ title, onPreview, onDownload, onClose }: {
  title: string; onPreview: () => void; onDownload: () => void; onClose: () => void;
}) {
  const choose = (action: () => void) => () => { onClose(); action(); };
  return (
    <BottomSheet title={title} onClose={onClose} className="space-y-2.5">
      <Option icon={<Eye size={18} />} label="Ver en pantalla" hint="Sin salir de la app" onClick={choose(onPreview)} />
      <Option icon={<Download size={18} />} label="Descargar" hint="Archivo para Excel, para guardar o compartir" onClick={choose(onDownload)} />
    </BottomSheet>
  );
}

function Option({ icon, label, hint, onClick }: { icon: ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="flex w-full items-center gap-3.5 rounded-2xl border border-zinc-200 bg-white p-3.5 text-left cursor-pointer active:scale-[0.98] transition-transform">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-brand">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold text-zinc-900">{label}</span>
        <span className="block text-[12px] text-zinc-500">{hint}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-zinc-400" />
    </button>
  );
}
