/**
 * Canales de reserva: nombre y colores en un solo sitio (insignias, barras del calendario, gráficos).
 * Los colores de marca están en globals.css (@theme): booking = azul marino, airbnb = rosa, expedia = naranja,
 * directo = verde azulado. Google, WhatsApp y el portal propio (Jaroje) tienen su propio color; cualquier otro, gris.
 */
/**
 * OTAs que COBRAN al huésped por adelantado el total de la reserva (el pago llega anotado en Payments de Beds24 desde el principio):
 * para recepción esas reservas están pagadas y no hay nada que cobrar.
 * Expedia NO está aquí: por contrato el huésped puede reservar sin pagar y pagar después (en el portal o en el check-in), así que una
 * reserva de Expedia se trata como cualquier otra: debe lo que no figure pagado en Payments.
 */
export const CHANNEL_COLLECT_OTAS = ['airbnb', 'booking'] as const;

export function isChannelCollectOta(channel?: string | null): boolean {
  const c = String(channel || '').toLowerCase();
  return CHANNEL_COLLECT_OTAS.some(ota => c.includes(ota));
}

/**
 * OTAs cuyo precio es el que se vendió en la OTA (Expedia incluida): la app no lo cambia salvo que cambien las fechas de la estancia.
 * Acepta el canal o el texto de origen de Beds24 (referer, apiSource…).
 */
export function keepsOtaPrice(source?: string | null): boolean {
  const s = String(source || '').toLowerCase();
  return ['airbnb', 'booking', 'expedia'].some(ota => s.includes(ota));
}

export type ChannelKey = 'airbnb' | 'booking' | 'expedia' | 'google' | 'whatsapp' | 'walkin' | 'directo' | 'otro';

/** Canal de quien llega sin reserva y hace check-in en recepción */
export const WALK_IN_CHANNEL = 'Walk-in';

/**
 * Nombre actual de un canal guardado. "Recepción" pasó a llamarse "Walk-in", y "Jaroje Oficial" (reservas escritas a mano
 * en Beds24 con la cuenta del hotel) cuenta como Directo.
 */
export function normalizeChannel(channel: string | null | undefined): string {
  const raw = String(channel || '').trim();
  const ch = raw.toLowerCase();
  if (!raw || ch.includes('jaroje')) return 'Directo';
  if (ch === 'recepción' || ch === 'recepcion' || ch.includes('walk-in') || ch.includes('walkin')) return WALK_IN_CHANNEL;
  return raw;
}

/** Canal normalizado a partir del texto de Beds24 o de la app ('Booking.com', 'airbnb', 'Directo', vacío…) */
export function channelKey(channel: string | null | undefined): ChannelKey {
  const ch = normalizeChannel(channel).toLowerCase();
  if (ch === 'directo' || ch === 'directa') return 'directo';
  if (ch === 'walk-in') return 'walkin';
  if (ch.includes('airbnb')) return 'airbnb';
  if (ch.includes('booking')) return 'booking';
  if (ch.includes('expedia')) return 'expedia';
  if (ch.includes('google')) return 'google';
  if (ch.includes('whatsapp') || ch.includes('whatssap')) return 'whatsapp';
  return 'otro';
}

/**
 * Estilos por canal (clases literales de Tailwind, para que el compilador las encuentre):
 * `pill` = insignia suave (fondo claro y texto del color), `solid` = relleno (barras del calendario), `dot` = punto de leyenda.
 * El texto de las insignias usa un tono más oscuro que el color de marca cuando hace falta para que se lea bien.
 */
export const CHANNEL_STYLES: Record<ChannelKey, { label: string; emoji: string; pill: string; solid: string; dot: string }> = {
  booking:  { label: 'Booking',        emoji: '🔵', pill: 'bg-booking/10 text-booking',     solid: 'bg-booking text-white',     dot: 'bg-booking' },
  airbnb:   { label: 'Airbnb',         emoji: '🏠', pill: 'bg-airbnb/10 text-rose-700',      solid: 'bg-airbnb text-white',      dot: 'bg-airbnb' },
  expedia:  { label: 'Expedia',        emoji: '✈️', pill: 'bg-expedia/10 text-orange-700',   solid: 'bg-expedia text-white',     dot: 'bg-expedia' },
  google:   { label: 'Google Ads',     emoji: '🎯', pill: 'bg-green-50 text-green-700',      solid: 'bg-green-600 text-white',   dot: 'bg-green-600' },
  whatsapp: { label: 'WhatsApp',       emoji: '💬', pill: 'bg-emerald-50 text-emerald-700',  solid: 'bg-emerald-600 text-white', dot: 'bg-emerald-600' },
  walkin:   { label: 'Walk-in',        emoji: '🚶', pill: 'bg-violet-50 text-violet-700',    solid: 'bg-violet-600 text-white',  dot: 'bg-violet-600' },
  directo:  { label: 'Directo',        emoji: '📞', pill: 'bg-directo/10 text-teal-700',     solid: 'bg-directo text-white',     dot: 'bg-directo' },
  otro:     { label: 'Otro',           emoji: '📞', pill: 'bg-zinc-100 text-zinc-600',       solid: 'bg-zinc-500 text-white',    dot: 'bg-zinc-400' },
};

/** Mismos colores en hexadecimal, para estilos en línea (gráficos). Deben coincidir con globals.css (@theme). */
export const CHANNEL_HEX: Record<ChannelKey, string> = {
  booking: '#1e3a8a', airbnb: '#e11d48', expedia: '#ea7c0c', google: '#16a34a',
  whatsapp: '#059669', walkin: '#7c3aed', directo: '#0d9488', otro: '#71717a',
};

/** Nombre a mostrar de un canal: el de la tabla, o el texto original si es un canal desconocido */
export function channelLabel(channel: string | null | undefined): string {
  const key = channelKey(channel);
  return key === 'otro' ? String(channel).trim() : CHANNEL_STYLES[key].label;
}

/** Insignia de canal (compatibilidad): nombre, clases de la insignia suave y emoji */
export function getChannelBadge(channel: string | null | undefined): { label: string; className: string; emoji: string } {
  const style = CHANNEL_STYLES[channelKey(channel)];
  return { label: channelLabel(channel), className: style.pill, emoji: style.emoji };
}

const COURTESY_PREFIXES = new Set(['sr', 'sr.', 'sra', 'sra.', 'srta', 'srta.', 'dr', 'dr.', 'dra', 'dra.', 'lic', 'lic.', 'ing', 'ing.']);

/**
 * Extrae únicamente el primer nombre del huésped para las barras del Calendario.
 * Nunca recorta caracteres en JS: el texto completo del primer nombre se conserva en el DOM y se ajusta por CSS al ancho de la estancia.
 */
export function getCalendarFirstName(guestName?: string | null): string {
  const raw = String(guestName || '').trim();
  if (!raw) return '';
  if (/^bloqueo\b/i.test(raw)) return 'Bloqueo';

  const cleaned = raw.replace(/^(?:\([^)]*\)|\[[^\]]*\])\s*/, '').trim();
  if (!cleaned) return raw.split(/\s+/)[0] || '';

  const tokens = cleaned.split(/[\s,;&/]+/).filter(Boolean);
  if (tokens.length === 0) return '';
  if (tokens.length > 1 && COURTESY_PREFIXES.has(tokens[0].toLowerCase())) {
    return tokens[1];
  }
  return tokens[0];
}

/**
 * Reservas que el personal escribió a mano con "PAGADO A…/PAGADO B…" en el nombre: son directas en Beds24 aunque la app las trate como
 * Airbnb/Booking para los cobros. En los informes y en las comisiones no cuentan como de la plataforma.
 */
export const isManualOtaEntry = (guestName: unknown) => /PAGADO [AB]/i.test(String(guestName || ''));
