import { CheckCircle2, MessageCircle, Sparkles, X } from 'lucide-react';
import { copyToClipboard, openWhatsAppUrl } from '@/lib/checkin-summary';

/** Al terminar un check-in: vista previa del resumen y botón para llevarlo al grupo de WhatsApp de Recepción */
export function CheckInSummaryModal({ summary, onClose }: { summary: { text: string; reservationTitle: string }; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-zinc-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-5 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center text-white">
              <CheckCircle2 size={22} />
            </div>
            <div>
              <h3 className="font-extrabold text-[15px] leading-tight">Check-In Completado 🎉</h3>
              <p className="text-[11.5px] text-emerald-100 font-medium">Resumen listo para enviar al grupo de Recepción</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
    
        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 text-left">
          <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-2xl flex items-start gap-2.5">
            <Sparkles className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-[12px] text-emerald-900 leading-snug">
              <strong>¡Check-In registrado exitosamente!</strong><br />
              Pulsa el botón verde para abrir el grupo de WhatsApp de Recepción y pegar el resumen del huésped.
            </div>
          </div>
    
          <div>
            <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block mb-1.5">
              Vista Previa del Mensaje ({summary.reservationTitle})
            </span>
            <pre className="bg-zinc-950 text-zinc-100 p-4 rounded-2xl text-[11.5px] font-mono leading-relaxed whitespace-pre-wrap select-all max-h-60 overflow-y-auto border border-zinc-800 shadow-inner">
              {summary.text}
            </pre>
          </div>
        </div>
    
        {/* Footer Buttons - Único botón principal */}
        <div className="p-5 bg-zinc-50 border-t border-zinc-100">
          <button
            type="button"
            onClick={async () => {
              const textToSend = summary.text;
              await copyToClipboard(textToSend);
              onClose();
              openWhatsAppUrl({ text: textToSend });
            }}
            className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[14px] rounded-2xl transition-all shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2.5 cursor-pointer active:scale-98"
          >
            <MessageCircle size={20} />
            <span>Abrir WhatsApp y Pegar Resumen 💬</span>
          </button>
        </div>
      </div>
    </div>
  );
}
