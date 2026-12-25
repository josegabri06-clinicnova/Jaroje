import { Check, Users } from 'lucide-react';
import type { CatalogRoom } from '@/lib/room-catalog';
import type { PortalTexts } from './texts';
import { RoomPhotos } from './RoomPhotos';
import { Stepper } from './ui';

/** Precio y disponibilidad de un tipo de habitación para las fechas elegidas (lo que responde /api/public/cotizar) */
export interface QuoteItem {
  key: string;
  roomId: string;
  name: string;
  name_en: string;
  capacity: number;
  maxCapacity: number;
  availableUnitsCount: number;
  nights: number;
  pricePerNight: number;
  totalPrice: number;
}

/** Suplemento por huésped adicional y noche, en pesos */
export const EXTRA_GUEST_FEE = 500;

/**
 * Tarjeta de un tipo de habitación. Fotos, nombre y características salen del catálogo y se ven al instante; mientras no llega `quote`
 * solo el precio y la disponibilidad aparecen como huecos del mismo tamaño, para que nada se mueva al llegar.
 */
export function RoomCard({ room, quote, lang, t, first, qty = 0, extraSelected = 0, neededExtras = 0, totalExtras = 0, onQuantity, onExtra }: {
  room: CatalogRoom; quote?: QuoteItem; lang: 'es' | 'en'; t: PortalTexts; first?: boolean;
  /** Unidades elegidas de este tipo */
  qty?: number;
  /** Adicionales anotados para este tipo, los que hacen falta en total y los ya repartidos */
  extraSelected?: number; neededExtras?: number; totalExtras?: number;
  onQuantity?: (delta: number, max: number) => void;
  onExtra?: (delta: number, max: number) => void;
}) {
  const en = lang === 'en';
  const name = en ? room.name_en : room.name;
  const extraPerRoom = room.maxCapacity - room.capacity;
  const available = quote?.availableUnitsCount ?? 0;

  // Tope de adicionales: lo que cabe en este tipo y lo que de verdad falta alojar (nunca suma personas nuevas)
  const roomMaxExtra = extraPerRoom * qty;
  const otherExtras = Math.max(0, totalExtras - Math.min(extraSelected, roomMaxExtra));
  const maxExtra = Math.min(roomMaxExtra, Math.max(0, neededExtras - otherExtras));
  const extra = Math.min(extraSelected, maxExtra);
  // En el total de la tarjeta solo cuentan los adicionales que hacen falta
  const extraInTotal = neededExtras > 0 ? Math.min(extraSelected, roomMaxExtra, totalExtras) : 0;

  return (
    <article className={`overflow-hidden rounded-3xl border bg-white ${qty > 0 ? 'border-brand ring-2 ring-brand/15' : 'border-zinc-200'}`}>
      <div className="relative">
        <RoomPhotos room={room} alt={name} first={first} />
        {quote && (
          <span className={`absolute top-3 right-3 rounded-full px-3 py-1 text-[12px] font-bold text-white ${available > 0 ? 'bg-emerald-700' : 'bg-rose-600'}`}>
            {available > 0 ? `${available} ${available === 1 ? t.availableUnit : t.availableUnits}` : t.soldOutShort}
          </span>
        )}
      </div>

      <div className="space-y-4 p-5">
        <div>
          <h4 className="font-display text-[25px] leading-[1.1] text-zinc-900">{name}</h4>
          <p className="mt-1.5 flex items-start gap-1.5 text-[13px] font-semibold text-brand">
            <Users size={15} className="mt-0.5 shrink-0" />
            {en ? room.capacityText_en : room.capacityText}
          </p>
        </div>

        <ul className="grid gap-2 text-[13px] font-medium leading-snug text-zinc-700 sm:grid-cols-2">
          {(en ? room.features_en : room.features).map(feature => (
            <li key={feature} className="flex items-start gap-2">
              <Check size={15} className="mt-0.5 shrink-0 text-emerald-600" />
              {feature}
            </li>
          ))}
        </ul>

        {/* Huéspedes adicionales: solo si con lo elegido falta sitio, y nunca se fuerzan */}
        {quote && extraPerRoom > 0 && available > 0 && qty > 0 && neededExtras > 0 && (
          <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[13px] text-amber-900">
                <p className="font-bold">{en ? `Extra guests (max. ${extraPerRoom} per room)` : `Huéspedes adicionales (máx. ${extraPerRoom} por habitación)`}</p>
                <p className="font-medium">
                  +${EXTRA_GUEST_FEE} MXN / {en ? 'night each' : 'noche c/u'}
                  {extra > 0 && <strong> (+${(extra * EXTRA_GUEST_FEE * quote.nights).toLocaleString('es-MX')} MXN)</strong>}
                </p>
              </div>
              <Stepper value={extra} max={maxExtra} onChange={delta => onExtra?.(delta, maxExtra)} label={en ? 'Extra guests' : 'Huéspedes adicionales'} />
            </div>
            <p className="text-[12px] font-medium leading-snug text-amber-900">{t.noExtraBeds}</p>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4">
          {quote ? (
            <div className="min-w-0">
              <p className="text-[23px] font-bold leading-none text-zinc-900 tabular-nums">
                ${quote.pricePerNight.toLocaleString('es-MX')} <span className="text-[13px] font-medium text-zinc-500">MXN / {t.night}</span>
              </p>
              <p className="mt-1.5 text-[13px] font-semibold text-brand">
                Total: ${(quote.totalPrice * Math.max(1, qty) + extraInTotal * EXTRA_GUEST_FEE * quote.nights).toLocaleString('es-MX')} MXN
                {' '}({quote.nights} {quote.nights === 1 ? t.night : t.nights}
                {qty > 1 ? ` · ${qty} ${en ? 'rooms' : 'habitaciones'}` : ''}
                {extraInTotal > 0 ? ` · +${extraInTotal} ${en ? 'extra' : 'adic.'}` : ''})
              </p>
              <p className="mt-1 text-[12px] font-medium leading-snug text-emerald-700">
                {en ? 'Taxes included (16% VAT + 3% ISH)' : 'Impuestos incluidos (16% IVA + 3% ISH)'}<br />
                {en ? 'Jaroje Member Rate applied' : 'Tarifa de Miembro Jaroje aplicada'}
              </p>
            </div>
          ) : (
            <div className="space-y-2 animate-pulse" aria-busy="true" aria-label={t.checkingPrice}>
              <div className="h-[23px] w-36 rounded-md bg-zinc-200" />
              <div className="h-4 w-44 rounded-md bg-zinc-100" />
              <div className="h-8 w-40 rounded-md bg-zinc-100" />
            </div>
          )}
          {!quote ? <div className="h-[50px] w-[125px] shrink-0 animate-pulse rounded-full bg-zinc-100" />
            : available > 0
              ? <Stepper value={qty} max={available} onChange={delta => onQuantity?.(delta, available)} label={name} />
              : <span className="max-w-[40%] text-right text-[13px] font-semibold text-zinc-500">{t.soldOut}</span>}
        </div>
      </div>
    </article>
  );
}
