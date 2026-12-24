import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { getSeason } from '@/lib/beds24-pure';
import { isChannelCollectOta } from '@/lib/channels';
import { getLocalDateStr } from '@/lib/hotel-date';
import { getDayMovements } from '@/lib/llegadas-pendientes';
import { getUnitDisplay } from '@/lib/rooms';

/** Tarifas de cada tipo de habitación que salen en el resumen, con su precio de referencia por temporada (impuestos incluidos) */
const ROOM_TYPES = [
  { roomId: '679077', name: 'Habitación doble', base: { baja: 1600, media: 1900, media_alta: 2000, alta: 2200 } },
  { roomId: '679087', name: 'Condominio 1 dormitorio', base: { baja: 2400, media: 2850, media_alta: 3000, alta: 3300 } },
  { roomId: '679091', name: 'Condominio 2 dormitorios', base: { baja: 3200, media: 3800, media_alta: 4000, alta: 4400 } },
  { roomId: '679092', name: 'Condominio 3 dormitorios', base: { baja: 4800, media: 5700, media_alta: 6000, alta: 6600 } },
  { roomId: '679093', name: 'Casa vacacional', base: { baja: 6400, media: 7600, media_alta: 8000, alta: 8800 } },
];
const SEASON_LABELS: Record<string, string> = { baja: 'BAJA', media: 'MEDIA', media_alta: 'MEDIA-ALTA', alta: 'ALTA' };

const roomOf = (r: any) => getUnitDisplay(r.room_name || r.room || '');
const list = (rows: any[], line: (r: any) => string, empty: string) =>
  (rows.length === 0 ? `   _${empty}_\n` : rows.map((r, i) => `   ${i + 1}. *Hab ${roomOf(r)}* - ${r.guest_name || 'Sin nombre'}${line(r)}\n`).join('')) + '\n';

function balanceText(r: any): string {
  // En las OTAs que cobran ellas mismas no hay nada pendiente en recepción
  const balance = isChannelCollectOta(r.channel) ? 0 : Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
  return balance > 0 ? `(Adeuda: $${balance.toLocaleString('es-MX')})` : '(Pagado ✓)';
}

/** Resumen del día (llegadas, salidas, alojados y tarifas) que Panel y Recepción copian al grupo de WhatsApp */
export function buildDailyReport({ reservas, todayStr, seasonRanges, tempDiscounts, beds24Prices }: {
  reservas: any[]; todayStr: string; seasonRanges: any[]; tempDiscounts: any[]; beds24Prices: any;
}): string {
  const { arrivals, departures, inHouse } = getDayMovements(reservas, todayStr);
  const now = new Date();
  const today = getLocalDateStr(now);
  const season = getSeason(today, seasonRanges);
  const seasonKey = (season in SEASON_LABELS ? season : 'media_alta') as keyof (typeof ROOM_TYPES)[number]['base'];

  const currentPrice = (roomId: string): number | null => {
    if (!beds24Prices?.success || !Array.isArray(beds24Prices.rooms)) return null;
    const blocks = beds24Prices.rooms.find((r: any) => r.id === roomId)?.seasonBlocks;
    if (!Array.isArray(blocks)) return null;
    const block = blocks.find((b: any) => today >= b.from && today <= b.to) || blocks.find((b: any) => b.season === season);
    return block?.priceDirecto || null;
  };
  const priceLine = ({ roomId, name, base }: (typeof ROOM_TYPES)[number]) => {
    const regular = base[seasonKey];
    const special = (Array.isArray(tempDiscounts) ? tempDiscounts : []).find(d =>
      Array.isArray(d.rooms) && d.rooms.includes(roomId) && today >= d.from && today <= d.to);
    const price = special ? special.priceHuesped : currentPrice(roomId) ?? regular;
    if (!special && price === regular) return `• ${name}: $${price}\n`;
    return `• ${name}: *$${price}* (${price > regular ? 'Aumento' : 'Con Descuento'} - Reg: $${regular})\n`;
  };

  return `📋 *RESUMEN DIARIO DE OPERACIONES*\n🏨 *Condominios Jaroje*\n📅 *${format(now, "EEEE, d 'de' MMMM", { locale: es }).toUpperCase()}*\n\n`
    + `🚪 *LLEGAN HOY (${arrivals.length})*\n`
    + list(arrivals, r => ` (${(r.num_adult || 1) + (r.num_child || 0)} pax) - Canal: ${r.channel || 'Directo'} ${balanceText(r)}`, 'Sin llegadas programadas')
    + `🚪 *SALEN HOY (${departures.length})*\n`
    + list(departures, r => ` - Estado: ${r.checked_out ? 'Salida completada ✓' : 'Pendiente ⏳'}`, 'Sin salidas programadas')
    + `🏠 *EN CASA (${inHouse.length})*\n`
    + list(inHouse, r => ` - Sale: ${format(new Date(`${r.check_out}T12:00:00`), 'dd MMM', { locale: es })}`, 'Sin huéspedes hospedados')
    + `💰 *TARIFA TEMP ${SEASON_LABELS[seasonKey]}*\n`
    + ROOM_TYPES.map(priceLine).join('')
    + '\n_Generado automáticamente desde Jaroje OS para contingencia offline_';
}
