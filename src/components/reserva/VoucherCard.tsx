import { useRef } from 'react';
import { Camera, CheckCircle2, Loader2, Trash2, Upload } from 'lucide-react';

/** Foto obligatoria del voucher en los cobros con tarjeta o transferencia. Solo elige y enseña la foto: la sube quien la recibe en `onFile` */
export function VoucherCard({ byCard, loading, preview, onFile, onRemove, onZoom }: {
  byCard: boolean; loading: boolean; preview: string | null;
  onFile: (file: File) => void; onRemove: () => void; onZoom: (src: string) => void;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // permite volver a elegir la misma foto después de quitarla
    if (file) onFile(file);
  };

  const button = 'min-h-11 flex-1 rounded-xl text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-transform';
  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-left animate-in fade-in duration-200">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[14px] font-bold text-amber-950">Comprobante de pago</h4>
        <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Obligatorio</span>
      </div>
      {loading ? (
        <div className="flex h-24 flex-col items-center justify-center gap-2 rounded-xl bg-white/80 text-[12px] font-semibold text-amber-800">
          <Loader2 className="h-5 w-5 animate-spin" /> Procesando la foto…
        </div>
      ) : (
        <>
          {preview ? (
            <button type="button" onClick={() => onZoom(preview)} aria-label="Ampliar el comprobante"
              className="relative block w-full overflow-hidden rounded-xl border border-amber-300 bg-white cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Comprobante" className="h-36 w-full object-cover" />
              <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-bold text-white">
                <CheckCircle2 size={12} className="text-emerald-400" /> Listo
              </span>
            </button>
          ) : (
            <p className="text-[12px] leading-relaxed text-amber-900">
              {byCard ? 'Adjunta la foto del voucher de la terminal.' : 'Adjunta el comprobante de la transferencia.'}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => cameraRef.current?.click()} className={`${button} bg-amber-900 text-white`}>
              <Camera size={15} /> {preview ? 'Cambiar' : 'Cámara'}
            </button>
            <button type="button" onClick={() => galleryRef.current?.click()} className={`${button} border border-amber-300 bg-white text-amber-950`}>
              <Upload size={15} /> Archivo
            </button>
            {preview && (
              <button type="button" onClick={onRemove} aria-label="Quitar el comprobante"
                className="flex w-11 items-center justify-center rounded-xl bg-red-50 text-red-600 cursor-pointer active:scale-95 transition-transform">
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </>
      )}
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
      <input ref={galleryRef} type="file" accept="image/*,application/pdf" onChange={pick} className="hidden" />
    </div>
  );
}
