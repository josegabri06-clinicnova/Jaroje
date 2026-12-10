/**
 * `fetch` que, cuando el servidor rechaza un precio por debajo del mínimo (`pinRequired`), pide el PIN de administrador y
 * repite la misma petición con él. Solo mira las tres rutas que aplican el mínimo; el resto pasa sin cambios.
 * La decisión es del servidor: aquí solo se pregunta y se reintenta.
 */
import { PRICE_PIN_HEADER } from '@/lib/price-floors';

const GATED_PATHS = new Set(['/api/reservas', '/api/reservas/price-check', '/api/beds24-prices']);
/** Un grupo guarda habitación por habitación: el PIN recién validado se reutiliza durante este margen */
const REUSE_MS = 60_000;

export function createPricePinFetch(
  baseFetch: typeof fetch,
  askPin: (message: string, wrong: boolean) => Promise<string | null>,
  origin: string
): typeof fetch {
  let known: { pin: string; at: number } | null = null;
  let pending: Promise<string | null> | null = null;

  // Varias peticiones a la vez comparten la misma pregunta
  const ask = (message: string, wrong: boolean) => {
    pending ??= askPin(message, wrong).finally(() => { pending = null; });
    return pending;
  };

  return async (input, init) => {
    const method = (init?.method || 'GET').toUpperCase();
    const gated = typeof input === 'string' && (method === 'POST' || method === 'PUT')
      && GATED_PATHS.has(new URL(input, origin).pathname);
    if (!gated) return baseFetch(input, init);

    const send = (pin: string, afterPrompt = false) => {
      if (!pin) return baseFetch(input, init);
      const headers = new Headers(init?.headers);
      headers.set(PRICE_PIN_HEADER, pin);
      // Mientras se escribe el PIN puede vencer el límite de tiempo que puso la pantalla: el reintento va sin él
      return baseFetch(input, { ...init, headers, ...(afterPrompt ? { signal: undefined } : {}) });
    };

    let used = known && Date.now() - known.at < REUSE_MS ? known.pin : '';
    let response = await send(used);
    for (let attempt = 0; attempt < 5; attempt++) {
      const data = await response.clone().json().catch(() => null);
      if (!data?.pinRequired) break;
      if (data.pinWrong) known = null;
      const entered = await ask(String(data.floorMessage || data.error || ''), Boolean(data.pinWrong));
      if (!entered) return response; // cancelado: la pantalla muestra el error de siempre
      used = entered;
      response = await send(used, true);
    }
    if (used && response.ok) known = { pin: used, at: Date.now() };
    return response;
  };
}
