import { AlertTriangle, Wallet } from 'lucide-react';
import { ENVELOPES } from '@/lib/accounts';
import { fmtCurrency } from '@/lib/format';
import { MethodButtons, type PaymentMethod } from './MethodButtons';

/** Reparto automático de una reserva cobrada por la plataforma: depósito neto, comisión e impuestos retenidos */
export function OtaPayoutCard({ channel, guestName, netAccName, expectedPayout, commAccName, hostFee, taxesRetained }: {
  channel?: string; guestName?: string; netAccName: string; expectedPayout: number; commAccName: string; hostFee: number; taxesRetained: number;
}) {
  return (
    <div className="bg-zinc-50 border border-zinc-200/85 rounded-2xl p-4 shadow-sm animate-in fade-in duration-300 text-left">
      <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest block mb-2">
        Dispersión de Pago Automatizada ({channel})
      </span>
      <div className="space-y-2">
        <div className="flex justify-between items-center text-[13px]">
          <span className="font-semibold text-zinc-600">Depósito Neto a {netAccName}:</span>
          <span className="font-bold text-zinc-900">{fmtCurrency(expectedPayout, guestName)}</span>
        </div>
        <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
          <span className="font-semibold text-zinc-600">Comisión a {commAccName}:</span>
          <span className="font-bold text-zinc-900">{fmtCurrency(hostFee, guestName)}</span>
        </div>
        {taxesRetained > 0 && (
          <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
            <span className="font-semibold text-zinc-600">Retención de Impuestos ({channel === 'Airbnb' ? '17%' : '12%'}):</span>
            <span className="font-bold text-zinc-900">{fmtCurrency(taxesRetained, guestName)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function UsdCashOnly() {
  return (
    <div className="p-3 bg-emerald-50/90 border border-emerald-200/90 rounded-xl flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold shadow-sm">
          <Wallet size={16} />
        </div>
        <div className="text-left">
          <p className="text-[12px] font-bold text-emerald-950 uppercase tracking-wide">Efectivo en Dólares (USD)</p>
          <p className="text-[10px] text-emerald-700 font-medium">Único método de cobro presencial en recepción para reservaciones en USD</p>
        </div>
      </div>
      <span className="px-2 py-0.5 bg-emerald-200/80 text-emerald-900 text-[10px] font-black rounded-full uppercase tracking-wider">
        USD CASH ONLY
      </span>
    </div>
  );
}

/** Cobro en dólares: a la reserva se abona el neto y el 5 % va aparte */
export function UsdFeeBreakdown({ net, fee, total }: { net: number; fee: number; total: number }) {
  return (
    <div className="bg-amber-50/90 border border-amber-200/90 rounded-xl p-3.5 text-left space-y-2.5">
      <div className="flex items-center gap-1.5 text-amber-800 font-bold text-[11px] uppercase tracking-wider">
        <AlertTriangle size={14} className="text-amber-600 shrink-0" />
        <span>Desglose de Cobro Check-In (Process Fee 5%)</span>
      </div>

      <div className="space-y-1.5 text-xs divide-y divide-amber-200/60 font-medium">
        <div className="flex justify-between py-1 text-zinc-600">
          <span>Abono neto a estancia (Beds24):</span>
          <span className="font-bold text-zinc-900">${net.toFixed(2)} USD</span>
        </div>
        <div className="flex justify-between py-1 text-amber-800">
          <span>Process Fee (+5% Efectivo USD):</span>
          <span className="font-bold text-amber-800">+${fee.toFixed(2)} USD</span>
        </div>
        <div className="flex justify-between pt-1.5 font-extrabold text-[13px] text-zinc-950">
          <span>TOTAL EN EFECTIVO A COBRAR:</span>
          <span className="text-emerald-700 text-sm font-black">${total.toFixed(2)} USD</span>
        </div>
      </div>

      <p className="text-[10px] text-amber-900/80 pt-1 leading-normal border-t border-amber-200/60">
        * Cobrar <strong>${total.toFixed(2)} USD</strong> en efectivo. A la reservación se abonará el saldo neto (<strong>${net.toFixed(2)} USD</strong>) y el 5% de comisión (<strong>${fee.toFixed(2)} USD</strong>) se registrará en Finanzas.
      </p>
    </div>
  );
}

/** Sobre en el que se guarda el efectivo del check-in */
export function CashEnvelopeField({ value, onChange }: { value: string; onChange: (envelope: string) => void }) {
  return (
    <div className="space-y-1.5 pt-1 text-left">
      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block flex items-center gap-1">
        ¿En qué sobre va a colocarse el efectivo?
        <span className="text-red-500 font-bold text-[11px] ml-1">* OBLIGATORIO</span>
      </label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        required
        className={`w-full border rounded-xl p-3.5 text-zinc-900 font-semibold text-[15px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none cursor-pointer ${
          !value
            ? 'bg-red-50 border-red-400'
            : 'bg-app border-zinc-200/80'
        }`}
      >
        <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
        {ENVELOPES.map(env => (
          <option key={env} value={env}>{env}</option>
        ))}
      </select>
    </div>
  );
}

/** Nota opcional del cobro */
export function PaymentNoteField({ value, onChange, example = 'referencia de transferencia' }: { value: string; onChange: (note: string) => void; example?: string }) {
  return (
    <div className="space-y-1.5 pt-1 text-left">
      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">
        Descripción (opcional)
      </label>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={`Ej. S07 -EP, ${example}...`}
        className="w-full bg-app border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[15px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none"
      />
    </div>
  );
}

/** Efectivo, tarjeta o transferencia, para abonos y extensiones */
export function MethodPicker({ value, onChange }: { value: PaymentMethod | null; onChange: (method: PaymentMethod) => void }) {
  return (
    <div className="space-y-1.5">
      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest block">Método de Pago</span>
      <MethodButtons value={value} onChange={onChange} size="sm" />
    </div>
  );
}

/** Sobre para abonos y extensiones en efectivo */
export function EnvelopeSelect({ value, onChange }: { value: string; onChange: (envelope: string) => void }) {
  return (
    <div className="space-y-1.5 text-left">
      <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block pl-0.5">
        Número de sobre
      </label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        required
        className={`w-full border rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer ${value ? 'bg-white border-zinc-200' : 'bg-red-50 border-red-400'}`}
      >
        <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
        {ENVELOPES.map(env => (
          <option key={env} value={env}>{env}</option>
        ))}
      </select>
    </div>
  );
}

/** Abonar solo a esta habitación o repartir entre las del grupo */
export function GroupScopeToggle({ grouped, rooms, onChange }: { grouped: boolean; rooms: number; onChange: (grouped: boolean) => void }) {
  return (
    <div className="flex gap-1.5">
      <button
        type="button"
        onClick={() => onChange(false)}
        className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${!grouped ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'}`}
      >
        Solo esta hab.
      </button>
      <button
        type="button"
        onClick={() => onChange(true)}
        className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${grouped ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'}`}
      >
        Distribuir en grupo ({rooms} hab.)
      </button>
    </div>
  );
}
