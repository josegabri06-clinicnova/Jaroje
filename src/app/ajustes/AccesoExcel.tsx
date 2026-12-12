'use client';

import { useEffect, useState } from 'react';
import { copyToClipboard } from '@/lib/checkin-summary';

interface Estado { activa: boolean; creada: string | null; ultimoUso: string | null }

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' }) : 'nunca';

/** Ajustes → Seguridad: clave para que Excel (Power Query) lea los datos sin poder modificar nada */
export default function AccesoExcel() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [clave, setClave] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const call = async (method: 'GET' | 'POST' | 'DELETE') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/settings/reportes-key', { method, cache: 'no-store' });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error || 'No se pudo completar.');
      setEstado({ activa: body.activa, creada: body.creada, ultimoUso: body.ultimoUso });
      if (method !== 'GET') setClave(body.clave || '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const first = setTimeout(() => void call('GET'), 0);
    return () => clearTimeout(first);
  }, []);

  const generar = () => {
    if (estado?.activa && !window.confirm('La clave anterior dejará de funcionar y habrá que poner la nueva en Excel. ¿Continuar?')) return;
    void call('POST');
  };
  const revocar = () => {
    if (window.confirm('Excel dejará de poder leer los datos. ¿Quitar el acceso?')) void call('DELETE');
  };
  const copiar = async (what: string, text: string) => {
    await copyToClipboard(text);
    setCopied(what);
    setTimeout(() => setCopied(''), 2000);
  };

  const direccion = typeof window === 'undefined' ? '' : `${window.location.origin}/api/reportes`;

  return (
    <div className="py-3.5 border-b border-zinc-100 last:border-none space-y-3">
      <div>
        <p className="text-[15px] font-medium text-zinc-800">Acceso para Excel (solo lectura)</p>
        <p className="text-[12px] text-zinc-500">
          {estado === null
            ? 'Cargando…'
            : estado.activa
              ? `Activo · Clave creada: ${fecha(estado.creada)} · Último uso: ${fecha(estado.ultimoUso)}`
              : 'Sin acceso. Nadie puede leer los datos desde fuera.'}
        </p>
      </div>

      {clave && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 space-y-2">
          <p className="text-[12px] font-bold text-amber-900">Copia la clave ahora: no se volverá a mostrar.</p>
          <code className="block break-all rounded-lg bg-white px-3 py-2 text-[12px] text-zinc-800">{clave}</code>
          <button onClick={() => copiar('clave', clave)} className="w-full rounded-xl bg-zinc-900 text-white text-[13px] font-bold py-2.5 active:scale-[0.98] cursor-pointer">
            {copied === 'clave' ? 'Copiada' : 'Copiar clave'}
          </button>
        </div>
      )}

      {estado?.activa && (
        <div className="rounded-2xl bg-zinc-50 p-3 text-[12px] text-zinc-600 space-y-1.5">
          <p>En Excel: <b>Datos → Obtener datos → Desde la web</b>. Credenciales <b>Básica</b>, usuario <b>excel</b> y la clave.</p>
          <p className="break-all">Lista de tablas: <code>{direccion}</code></p>
          <p className="break-all">Ejemplo: <code>{direccion}/reservas</code></p>
          <button onClick={() => copiar('url', `${direccion}/reservas`)} className="text-blue-600 font-bold cursor-pointer">
            {copied === 'url' ? 'Copiada' : 'Copiar dirección de ejemplo'}
          </button>
        </div>
      )}

      {error && <p className="text-[12px] text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button disabled={busy} onClick={generar} className="flex-1 rounded-xl border border-zinc-200 text-[13px] font-bold text-zinc-700 py-2.5 disabled:opacity-50 active:scale-[0.98] cursor-pointer">
          {estado?.activa ? 'Generar clave nueva' : 'Generar clave'}
        </button>
        {estado?.activa && (
          <button disabled={busy} onClick={revocar} className="flex-1 rounded-xl border border-red-200 text-[13px] font-bold text-red-600 py-2.5 disabled:opacity-50 active:scale-[0.98] cursor-pointer">
            Quitar acceso
          </button>
        )}
      </div>
    </div>
  );
}
