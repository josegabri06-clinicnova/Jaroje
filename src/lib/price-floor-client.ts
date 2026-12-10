// Comprobación del precio mínimo desde las pantallas, antes de crear una reserva nueva (una habitación o un grupo).
// La regla vive en el servidor (/api/reservas/price-check), con los mismos datos que usará al crear la reserva.

/** Mensaje de error si alguna habitación queda por debajo del mínimo (o no se pudo comprobar); null si se puede reservar. */
export async function checkNewStayPrices(
  checkIn: string, checkOut: string, rooms: { roomId: string | number; price: number }[]
): Promise<string | null> {
  try {
    const res = await fetch('/api/reservas/price-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkIn, checkOut, rooms: rooms.map(r => ({ roomId: String(r.roomId), price: r.price })) }),
    });
    const data = await res.json().catch(() => ({}));
    const errors: string[] = Array.isArray(data?.errors) ? data.errors : [];
    if (res.ok && data?.ok) return null;
    // El servidor responde con error y este código cuando falta o falla el PIN de administrador
    const belowFloor = data?.code === 'PRICE_BELOW_FLOOR' && errors.length > 0;
    if (!belowFloor && (!res.ok || errors.length === 0)) return errors[0] || 'No se pudo comprobar el precio mínimo. Inténtalo de nuevo.';
    return ['⛔ No se puede reservar por debajo del precio mínimo.', ...errors].join('\n\n');
  } catch {
    return 'No se pudo comprobar el precio mínimo (sin conexión). Inténtalo de nuevo.';
  }
}
