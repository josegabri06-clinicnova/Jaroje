import { AlertTriangle } from 'lucide-react';
import { NewStayTotal } from '@/components/reserva/StayBlocks';
import type { useReassignPreview } from '@/components/reserva/useReassignPreview';

/** Aviso de que la nueva habitación es de otra categoría, con la tarifa recomendada, que se puede editar */
export function ReassignRateCard({ preview }: { preview: ReturnType<typeof useReassignPreview> }) {
  const { breakdown } = preview;
  return (
    <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl space-y-3 animate-in fade-in duration-200 text-left">
      <div className="flex gap-2 text-amber-800">
        <AlertTriangle className="shrink-0 mt-0.5" size={16} />
        <div className="text-[12px] font-semibold leading-normal">
          La habitación seleccionada es de un <strong>tipo o categoría diferente</strong>. Se recomienda actualizar la tarifa.
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5 pl-0.5">
          <label className="text-[10.5px] font-extrabold text-amber-900 uppercase tracking-wider">
            Tarifa por Noche (Editable):
          </label>
          {breakdown?.rateName && (
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
              breakdown.isDiscount 
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                : 'bg-blue-100 text-blue-800 border-blue-300'
            }`}>
              {breakdown.isDiscount ? '🏷️ ' : '📅 '}
              {breakdown.rateName}
            </span>
          )}
        </div>

        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-bold text-zinc-500">$</span>
          <input
            type="number"
            disabled={preview.previewLoading}
            value={preview.dailyRate}
            onChange={e => preview.changeDailyRate(e.target.value)}
            className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-24 font-extrabold text-[15px] text-zinc-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 shadow-xs"
            placeholder={preview.previewLoading ? 'Calculando tarifa...' : 'Tarifa diaria...'}
          />
          <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-zinc-400">
            MXN / noche
          </span>
        </div>
        {preview.previewLoading && (
          <span className="text-[10px] text-amber-700 font-medium block mt-1 animate-pulse">
            ⏳ Obteniendo tarifa recomendada...
          </span>
        )}
      </div>

      {/* Resumen conciso del Total */}
      {preview.dailyRate !== '' && !preview.previewLoading && (
        <NewStayTotal nights={preview.nights} dailyRate={preview.dailyRate} total={Math.round(Number(preview.dailyRate) * preview.nights)} />
      )}
    </div>
  );
}
