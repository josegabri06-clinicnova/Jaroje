'use client';

import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { UserPlus, Wrench } from 'lucide-react';

type Props = {
  titulo: string;
  etiqueta?: string;
  empleado: { full_name: string; employee_num: string | number } | null;
  nombre?: string;
  onCambiar: () => void;
  onFirmar: () => void;
  onReportar: () => void;
};

/** Cabecera de Mantenimiento, Limpieza y Recepción: de borde a borde, con el turno firmado y el botón de reporte. */
export function StaffHeader({ titulo, etiqueta, empleado, nombre, onCambiar, onFirmar, onReportar }: Props) {
  const fecha = format(new Date(), "EEEE, d 'de' MMMM", { locale: es });
  const quien = empleado?.full_name || nombre;

  return (
    // El 3% de cada lado alinea el texto con las tarjetas (94%). Con el móvil en horizontal no se queda fija: taparía media pantalla
    <header className="sticky [@media(max-height:500px)]:static top-0 z-40 w-full px-[3%] py-4 bg-white/95 backdrop-blur-md border-b border-zinc-200/70 flex flex-wrap items-center justify-between gap-3">
      {/* En pantallas muy estrechas (menos de unos 300 px) el botón baja de fila y el nombre se lee entero */}
      <div className="min-w-[55%] flex-1">
        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
          <h2 className="text-[20px] font-black text-zinc-900 tracking-tight leading-none">{titulo}</h2>
          {etiqueta && <span className="text-[11px] font-black tracking-widest uppercase bg-zinc-900 text-white px-2 py-0.5 rounded-md">{etiqueta}</span>}
          {empleado ? (
            <span className="text-[11px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-full py-1 pl-2.5 pr-1 flex items-center gap-1 select-none whitespace-nowrap max-w-full min-w-0">
              <span className="truncate">👤 {empleado.full_name.split(' ')[0]} ({empleado.employee_num})</span>
              <button type="button" onClick={onCambiar} title="Cambiar empleado" className="shrink-0 text-emerald-600 hover:text-emerald-700 font-extrabold text-[10px] ml-1 pl-2 pr-1.5 py-0.5 border-l border-emerald-200 cursor-pointer">
                Cambiar
              </button>
            </span>
          ) : (
            <button type="button" onClick={onFirmar} className="inline-flex items-center gap-1.5 bg-white text-zinc-700 border border-zinc-200 text-[11px] font-bold py-1.5 px-3.5 rounded-xl whitespace-nowrap active:scale-[0.98] transition-all cursor-pointer">
              <UserPlus size={13} strokeWidth={2.2} className="text-emerald-500" />
              <span>Firmar Turno</span>
            </button>
          )}
        </div>
        <div className="flex items-start gap-1.5">
          <span className="w-2 h-2 mt-1 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
          <p className="text-[12px] font-semibold text-zinc-500 first-letter:uppercase">{fecha}{quien ? ` · ${quien}` : ''}</p>
        </div>
      </div>

      <button type="button" onClick={onReportar} className="ml-auto shrink-0 flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold tracking-wider uppercase leading-tight py-2.5 px-3.5 rounded-xl shadow-md shadow-rose-200 active:scale-95 transition-all cursor-pointer">
        <Wrench size={13} strokeWidth={2.5} />
        <span>Reportar<br />Mtto.</span>
      </button>
    </header>
  );
}
