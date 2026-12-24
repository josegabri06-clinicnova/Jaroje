import { useEffect, useState } from 'react';
import { keepsOtaPrice } from '@/lib/channels';
import { isSameRoomCategory } from '@/lib/rooms';
import { sendJson } from '@/lib/send-json';

/** Noches de una reserva, calculadas con sus fechas si no vienen anotadas */
const stayNights = (r: any): number => Math.max(1, r?.nights || (r?.check_in && r?.check_out
  ? Math.round((new Date(r.check_out + 'T12:00:00').getTime() - new Date(r.check_in + 'T12:00:00').getTime()) / 86_400_000)
  : 1));

/**
 * Cambio de habitación en Calendario, Recepción y Reservas: qué habitaciones están libres en esas fechas y, si la nueva es de otra
 * categoría, la tarifa recomendada (editable). Airbnb, Booking y Expedia conservan siempre su precio.
 */
export function useReassignPreview({ reserva, active, targetRoom, currentRoom }: {
  reserva: any; active: boolean; targetRoom: string; currentRoom: string;
}) {
  const [availableRooms, setAvailableRooms] = useState<Record<string, boolean>>({});
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [isCategoryChanged, setIsCategoryChanged] = useState(false);
  const [dailyRate, setDailyRate] = useState('');
  const [price, setPrice] = useState('');
  const [breakdown, setBreakdown] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    if (!active || !reserva?.check_in || !reserva?.check_out) return;
    let current = true;
    setAvailableRooms({});
    setLoadingAvailability(true);
    fetch(`/api/availability?checkIn=${reserva.check_in}&checkOut=${reserva.check_out}&t=${Date.now()}`)
      .then(res => res.json())
      .then(json => {
        if (!current || !json.success || !json.inventory) return;
        setAvailableRooms(Object.fromEntries(json.inventory.flatMap((cat: any) => cat.units.map((u: any) => [String(u.name), u.isAvailable]))));
      })
      .catch(err => console.error('Error al obtener disponibilidad para reasignar:', err))
      .finally(() => { if (current) setLoadingAvailability(false); });
    return () => { current = false; };
  }, [active, reserva]);

  useEffect(() => {
    const changed = active && !!reserva && !!targetRoom && !keepsOtaPrice(reserva.channel) && !isSameRoomCategory(currentRoom, targetRoom);
    setIsCategoryChanged(changed);
    if (!changed) {
      setDailyRate('');
      setPrice('');
      setBreakdown(null);
      setPreviewLoading(false);
      return;
    }

    // Si se elige otra habitación antes de que llegue la tarifa, la respuesta anterior se descarta
    let current = true;
    const nights = stayNights(reserva);
    const show = (total: number, perNight: number, detail: any) => {
      if (!current) return;
      setDailyRate(String(perNight));
      setPrice(String(total));
      setBreakdown(detail);
    };
    const keepCurrentPrice = () => {
      const total = Number(reserva.price_estimate || reserva.price || 0);
      show(total, Math.round(total / nights), null);
    };
    setPreviewLoading(true);
    sendJson('/api/reservas', { id: reserva.id, roomName: targetRoom, preview: true }, 'PUT')
      .then(res => res.json())
      .then(data => {
        if (!data.success || data.recalculated_price === undefined) return keepCurrentPrice();
        show(data.recalculated_price, data.breakdown?.totalPerNight || Math.round(data.recalculated_price / nights), data.breakdown || null);
      })
      .catch(err => {
        console.error('Error al obtener preview de precio:', err);
        keepCurrentPrice();
      })
      .finally(() => { if (current) setPreviewLoading(false); });
    return () => { current = false; };
  }, [active, reserva, targetRoom, currentRoom]);

  /** Tarifa por noche escrita a mano: el total se recalcula con las noches de la estancia */
  const changeDailyRate = (value: string) => {
    setDailyRate(value);
    setPrice(value !== '' && !isNaN(Number(value)) ? String(Math.round(Number(value) * stayNights(reserva))) : '');
  };

  /** Precio total que tendrá la reserva al confirmar el cambio */
  const finalPrice = (): number => {
    if (isCategoryChanged && price !== '') return Number(price);
    if (isCategoryChanged && dailyRate !== '') return Math.round(Number(dailyRate) * stayNights(reserva));
    return Number(reserva?.price_estimate || reserva?.price || 0);
  };

  return { nights: stayNights(reserva), availableRooms, loadingAvailability, isCategoryChanged, dailyRate, changeDailyRate, breakdown, previewLoading, finalPrice };
}
