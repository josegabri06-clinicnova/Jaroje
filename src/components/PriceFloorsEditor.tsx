"use client";

// Tabla de precios mínimos de seguridad (pantalla de Precios). Solo el administrador puede guardar (la ruta lo exige).
import { useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { createDbClient } from '@/lib/db-client';
import { FLOOR_ROOM_TYPES, PRICE_FLOORS_KEY, SEASONS, SEASON_LABELS, parsePriceFloors, type PriceFloors } from '@/lib/price-floors';

type Draft = Record<string, Record<string, string>>;

const toDraft = (floors: PriceFloors): Draft =>
  Object.fromEntries(FLOOR_ROOM_TYPES.map(t => [t.id, Object.fromEntries(SEASONS.map(s => [s, floors[t.id]?.[s]?.toString() ?? '']))]));

export default function PriceFloorsEditor() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => toDraft({}));
  const [loading, setLoading] = useState(true);
  // Si no se pudieron leer los mínimos guardados no se deja guardar: se borrarían los que hay
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await createDbClient().from('settings').select('value').eq('key', PRICE_FLOORS_KEY).maybeSingle();
        if (error) throw error;
        setDraft(toDraft(parsePriceFloors(data?.value)));
      } catch {
        setLoadFailed(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const setCell = (roomId: string, season: string, value: string) => {
    setMessage(null);
    setDraft(prev => ({ ...prev, [roomId]: { ...prev[roomId], [season]: value.replace(/[^\d]/g, '') } }));
  };

  const save = async () => {
    if (!window.confirm('¿Guardar los precios mínimos?\n\nA partir de ahora, guardar una tarifa o reserva por debajo de estos importes (con impuestos) pedirá el PIN de administrador.')) return;
    setSaving(true);
    setMessage(null);
    try {
      const body = Object.fromEntries(Object.entries(draft).map(([id, row]) =>
        [id, Object.fromEntries(Object.entries(row).filter(([, v]) => v !== '').map(([s, v]) => [s, Number(v)]))]));
      const res = await fetch('/api/beds24-prices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ price_floors: body }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'No se pudieron guardar los mínimos.');
      setMessage({ ok: true, text: '✅ Precios mínimos guardados.' });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'No se pudieron guardar los mínimos.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-3xl shadow-sm overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-5 py-4 bg-gradient-to-r from-emerald-50 to-zinc-50 border-b border-zinc-150 flex items-center justify-between gap-3 text-left focus:outline-none cursor-pointer"
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
            <ShieldCheck size={18} className="text-emerald-700" />
          </div>
          <div>
            <h3 className="text-[14px] font-black text-zinc-900 tracking-tight">Precios Mínimos de Seguridad</h3>
            <p className="text-[11.5px] text-zinc-500 font-medium mt-0.5">
              Lo menos que puede costar una noche en venta directa, con impuestos. Por debajo solo se guarda con el PIN de administrador.
            </p>
          </div>
        </div>
        <span className="text-zinc-400 font-black text-xs">{open ? '▲ Colapsar' : '▼ Expandir'}</span>
      </button>

      {open && (
        <div className="p-5 space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 text-[12px] text-zinc-500"><RefreshCw size={14} className="animate-spin" /> Cargando…</div>
          ) : loadFailed ? (
            <div className="text-[12px] font-semibold rounded-xl px-3 py-2 bg-rose-50 text-rose-700">
              No se pudieron cargar los mínimos guardados. Recarga la página antes de editarlos.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="py-2 pr-3 font-bold">Tipo de habitación</th>
                    {SEASONS.map(s => <th key={s} className="py-2 px-1 font-bold text-center">{SEASON_LABELS[s]}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {FLOOR_ROOM_TYPES.map(t => (
                    <tr key={t.id} className="border-t border-zinc-100">
                      <td className="py-2 pr-3 font-semibold text-zinc-800 whitespace-nowrap">{t.name}</td>
                      {SEASONS.map(s => (
                        <td key={s} className="py-1.5 px-1">
                          <input
                            inputMode="numeric"
                            value={draft[t.id]?.[s] ?? ''}
                            onChange={e => setCell(t.id, s, e.target.value)}
                            placeholder="—"
                            aria-label={`Mínimo ${t.name} temporada ${SEASON_LABELS[s]}`}
                            className="w-24 px-2 py-1.5 border border-zinc-200 rounded-lg text-right font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-zinc-500 mt-2">Vacío = sin mínimo. Importes en pesos, con impuestos (IVA + ISH).</p>
            </div>
          )}

          {message && (
            <div className={`text-[12px] font-semibold rounded-xl px-3 py-2 whitespace-pre-line ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
              {message.text}
            </div>
          )}

          <button
            type="button"
            disabled={saving || loading || loadFailed}
            onClick={save}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-[13px] rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            {saving ? <RefreshCw size={15} className="animate-spin" /> : <Save size={15} />}
            {saving ? 'Guardando…' : 'Guardar Precios Mínimos'}
          </button>
        </div>
      )}
    </div>
  );
}
