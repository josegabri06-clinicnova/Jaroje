'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { avisosEnServidor, avisosPendientes, cerrarAviso, leerAviso, mostrarAviso, suscribirAvisos } from '@/lib/avisos';

// Todos los alert() de la app pasan por aquí. Se cambia al cargar el archivo (no en un efecto) para que ya esté puesto
// antes de que ninguna pantalla pueda llamarlo. window.confirm() no se toca: esas preguntas sí deben esperar respuesta.
if (typeof window !== 'undefined') window.alert = mostrarAviso;

const ESTILOS = {
  hecho: { titulo: 'Ya está hecho', Icono: CheckCircle2, color: 'bg-emerald-50 text-emerald-600' },
  atencion: { titulo: 'Atención', Icono: AlertTriangle, color: 'bg-amber-50 text-amber-600' },
  error: { titulo: 'Error', Icono: XCircle, color: 'bg-rose-50 text-rose-600' },
  info: { titulo: 'Aviso', Icono: Info, color: 'bg-zinc-100 text-zinc-600' },
};

export function Avisos() {
  const avisos = useSyncExternalStore(suscribirAvisos, avisosPendientes, avisosEnServidor);
  // En las páginas de huéspedes el mensaje puede estar en inglés: sin título ni textos en español
  const esPublica = usePathname()?.startsWith('/public');
  const boton = useRef<HTMLButtonElement>(null);
  const aviso = avisos[0];

  useEffect(() => { boton.current?.focus(); }, [aviso?.id]);

  if (!aviso) return null;
  const { tipo, cuerpo } = leerAviso(aviso.texto);
  const { titulo, Icono, color } = ESTILOS[tipo];

  return (
    // Tocar el fondo no saca el foco del botón: con el teclado no se puede llegar a lo que hay detrás
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }} className="fixed inset-0 z-[200000] flex items-center justify-center bg-zinc-950/50 p-6">
      <div role="alertdialog" aria-modal="true" aria-describedby="aviso-texto" className="w-full max-w-sm max-h-full rounded-3xl bg-white p-6 shadow-2xl flex flex-col items-center gap-4 text-center">
        <div className={`w-14 h-14 shrink-0 rounded-2xl flex items-center justify-center ${color}`}>
          <Icono size={28} />
        </div>
        {!esPublica && <h2 className="shrink-0 text-[17px] font-extrabold text-zinc-900">{titulo}</h2>}
        <p id="aviso-texto" className="w-full min-h-0 overflow-y-auto whitespace-pre-wrap break-words text-[14px] leading-relaxed text-zinc-600">{cuerpo}</p>
        <button
          ref={boton}
          type="button"
          onClick={() => cerrarAviso(aviso.id)}
          onKeyDown={(e) => { if (e.key === 'Tab') e.preventDefault(); }}
          className="w-full shrink-0 py-3.5 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-extrabold uppercase tracking-wider active:scale-[0.98] transition-all cursor-pointer"
        >
          {esPublica ? 'OK' : 'Cerrar'}
          {avisos.length > 1 ? ` (${avisos.length})` : ''}
        </button>
      </div>
    </div>
  );
}
