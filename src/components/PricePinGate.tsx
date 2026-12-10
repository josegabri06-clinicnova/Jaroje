"use client";

/**
 * Ventana del PIN para precios por debajo del mínimo. Envuelve `fetch` (ver lib/price-pin-fetch.ts) desde un solo sitio,
 * para que sirva a todas las pantallas que guardan precios o reservas sin tocar cada una.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Lock } from 'lucide-react';
import { createPricePinFetch } from '@/lib/price-pin-fetch';

type Ask = { message: string; wrong: boolean; resolve: (pin: string | null) => void };

export default function PricePinGate() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pin, setPin] = useState('');

  useEffect(() => {
    const originalFetch = window.fetch;
    const askPin = (message: string, wrong: boolean) => new Promise<string | null>(resolve => {
      setPin('');
      setAsk({ message, wrong, resolve: value => { setAsk(null); resolve(value); } });
    });
    window.fetch = createPricePinFetch(originalFetch.bind(window), askPin, window.location.origin);
    return () => { window.fetch = originalFetch; };
  }, []);

  if (!ask) return null;

  // En el <body>: dentro de la cabecera quedaría por debajo de las ventanas de reserva y check-in
  return createPortal(
    <div className="fixed inset-0 z-[20000] bg-zinc-900/60 flex items-center justify-center p-4">
      <form
        onSubmit={e => { e.preventDefault(); if (pin.length >= 4) ask.resolve(pin); }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-5 space-y-3"
      >
        <div className="flex items-center gap-2">
          <Lock size={18} className="text-amber-600" />
          <h3 className="font-extrabold text-zinc-900 text-[15px]">Precio por debajo del mínimo</h3>
        </div>
        <p className="text-[12px] text-zinc-600 whitespace-pre-line max-h-40 overflow-y-auto">{ask.message}</p>
        <p className="text-[12px] font-semibold text-zinc-800">Para guardarlo, escribe el PIN de administrador. Quedará anotado en el Historial.</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          maxLength={8}
          value={pin}
          onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
          aria-label="PIN de administrador"
          placeholder="PIN"
          className="w-full border border-zinc-300 rounded-xl p-3 text-center text-[20px] tracking-[0.5em] font-bold outline-none focus:ring-2 focus:ring-amber-500"
        />
        {ask.wrong && <p className="text-[12px] font-bold text-rose-600">PIN incorrecto.</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={() => ask.resolve(null)} className="flex-1 py-3 rounded-xl bg-zinc-100 text-zinc-700 font-bold text-[13px] cursor-pointer">
            Cancelar
          </button>
          <button type="submit" disabled={pin.length < 4} className="flex-1 py-3 rounded-xl bg-zinc-900 text-white font-bold text-[13px] disabled:opacity-40 cursor-pointer">
            Autorizar
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
