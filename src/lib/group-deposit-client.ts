/**
 * Envía un anticipo grupal en una sola petición. Devuelve el depósito que quedó en cada habitación guardada y los ids de las que
 * fallaron. Si no se guardó ninguna, lanza un error legible.
 */
export async function sendGroupDeposit(mainId: unknown, method: string, rooms: { id: string; amount: number }[]) {
  const res = await fetch('/api/reservas', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: mainId, groupDeposit: { method, rooms } })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Error al guardar el anticipo en Beds24');
  return {
    saved: new Map<string, number>((data.saved || []).map((s: { id: string; deposit: number }) => [String(s.id), s.deposit])),
    failed: (data.failed || []).map((f: { id: string }) => String(f.id)) as string[]
  };
}

/** Aviso cuando el anticipo grupal quedó a medias; null si se registró entero. */
export function groupDepositWarning(applied: number, total: number, notSaved: string[], notInFinances: string[]) {
  if (notSaved.length === 0 && notInFinances.length === 0) return null;
  return [
    `⚠️ Anticipo registrado solo en parte: $${applied.toLocaleString('es-MX')} de $${total.toLocaleString('es-MX')} en Finanzas.`,
    notSaved.length ? `Sin registrar: ${notSaved.join(', ')}. Registra solo lo que falta en esas habitaciones.` : '',
    notInFinances.length ? `Guardado en la reserva pero NO en Finanzas: ${notInFinances.join(', ')}. Anótalo en Finanzas a mano.` : ''
  ].filter(Boolean).join('\n\n');
}
