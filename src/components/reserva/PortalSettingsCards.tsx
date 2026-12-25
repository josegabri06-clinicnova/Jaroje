/** Guarda los cuatro ajustes del portal de una reserva a la vez */
type SavePortalSettings = (showCard: boolean, account: string, language: string, mute: boolean) => void;
type PortalSettingsProps = { showCard: boolean; account: string; language: string; mute: boolean; onSave: SavePortalSettings };

/** Qué formas de pago ve el huésped en su portal */
export function PortalPaymentSettings({ showCard, account, language, mute, onSave }: PortalSettingsProps) {
  return (
    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3.5 mt-1">
      <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
          <svg className="w-3.5 h-3.5 text-indigo-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
          Ajustes de Pago en Portal
        </span>
        <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full uppercase tracking-wider">
          Personalizado
        </span>
      </div>
    
      <div className="flex items-center justify-between">
        <div className="space-y-0.5 text-left">
          <label className="text-xs font-bold text-zinc-800">Botón Mercado Pago</label>
          <p className="text-[10px] text-zinc-400">Habilitar cobro con tarjeta en portal</p>
        </div>
        <button
          onClick={() => onSave(!showCard, account, language, mute)}
          className={`w-11 h-6 rounded-full transition-colors relative outline-none flex items-center px-1 shrink-0 cursor-pointer ${
            showCard ? 'bg-indigo-600 justify-end' : 'bg-zinc-200 justify-start'
          }`}
        >
          <span className="w-4 h-4 bg-white rounded-full shadow-sm block" />
        </button>
      </div>
    
      <div className="space-y-1.5 text-left">
        <div className="space-y-0.5">
          <label className="text-xs font-bold text-zinc-800">Cuenta de Transferencia</label>
          <p className="text-[10px] text-zinc-400">Banco para depósito que se mostrará al huésped</p>
        </div>
        <select
          value={account}
          onChange={(e) => onSave(showCard, e.target.value, language, mute)}
          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[12px] font-bold text-zinc-800 focus:ring-2 focus:ring-indigo-500/10 cursor-pointer"
        >
          <option value="santander">SANTANDER (Laura Isabel Corral)</option>
          <option value="banamex">BANAMEX (Rolando Diaz)</option>
          <option value="hsbc">HSBC (Rolando Diaz)</option>
          <option value="wise_mxn">WISE MXN (Rolando Diaz)</option>
          <option value="wise">WISE USD (Rolando Diaz)</option>
          <option value="paypal">PAYPAL USD (Live Huatulco)</option>
        </select>
      </div>
    </div>
  );
}

/** Idioma de los avisos al huésped y si se silencian */
export function PortalMessageSettings({ showCard, account, language, mute, onSave }: PortalSettingsProps) {
  return (
    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3.5 mt-2">
      <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
          <svg className="w-3.5 h-3.5 text-amber-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
          </svg>
          Notificaciones de la Reserva
        </span>
      </div>
    
      <div className="space-y-1.5 text-left">
        <div className="space-y-0.5">
          <label className="text-xs font-bold text-zinc-800">Idioma de Comunicación</label>
          <p className="text-[10px] text-zinc-400">Idioma preferido del huésped para notificaciones</p>
        </div>
        <select
          value={language}
          onChange={(e) => onSave(showCard, account, e.target.value, mute)}
          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[12px] font-bold text-zinc-800 focus:ring-2 focus:ring-indigo-500/10 cursor-pointer"
        >
          <option value="es">Español 🇲🇽</option>
          <option value="en">Inglés 🇺🇸</option>
        </select>
      </div>
    
      <div className="flex items-center justify-between border-t border-zinc-100 pt-3">
        <div className="space-y-0.5 text-left">
          <label className="text-xs font-bold text-zinc-800">Silenciar Notificaciones</label>
          <p className="text-[10px] text-zinc-400">Desactivar mensajes automáticos de WhatsApp para esta reserva</p>
        </div>
        <button
          onClick={() => onSave(showCard, account, language, !mute)}
          className={`w-11 h-6 rounded-full transition-colors relative outline-none flex items-center px-1 shrink-0 cursor-pointer ${
            mute ? 'bg-amber-600 justify-end' : 'bg-zinc-200 justify-start'
          }`}
        >
          <span className="w-4 h-4 bg-white rounded-full shadow-sm block" />
        </button>
      </div>
    </div>
  );
}
