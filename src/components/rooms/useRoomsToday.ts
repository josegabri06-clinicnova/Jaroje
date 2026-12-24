import { useMemo } from 'react';
import { getRoomsToday } from '@/lib/rooms-today';

/** Situación de todas las habitaciones hoy. Solo se recalcula cuando cambian las reservas, los estados guardados o el día. */
export function useRoomsToday(reservas: any[], roomStatuses: any[], todayStr: string) {
  return useMemo(() => getRoomsToday(reservas, roomStatuses, todayStr), [reservas, roomStatuses, todayStr]);
}
