import { logEmployee, sendJson } from '@/lib/send-json';

/** Cambia el estado de una habitación y lo anota en el historial. Si no se guarda, falla con el motivo. */
export async function saveRoomStatus({ room, status, previous, by, employee, module, detail }: {
  room: string;
  status: string;
  /** Estado guardado que tenía antes: al salir de una limpieza forzada el historial lo cuenta como tal */
  previous?: string;
  /** Nombre que queda como autor del cambio */
  by: string;
  /** Sin empleado identificado no se anota en el historial */
  employee: Parameters<typeof logEmployee>[0] | null | undefined;
  module: 'recepcion' | 'limpieza';
  /** Texto del historial para un cambio corriente */
  detail: string;
}) {
  const res = await sendJson('/api/room-status', { room_number: room, status, updated_by: by });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || 'inténtalo de nuevo');

  if (!employee) return;
  const details = status === 'limpieza_profunda' ? `Forzó limpieza forzada en Habitación ${room} · Reportado por ${by}`
    : status === 'disponible' && previous === 'limpieza_profunda' ? `Finalizó limpieza forzada en Habitación ${room} · Reportado por ${by}`
    : detail;
  // El estado ya está guardado: que falle el registro no debe parecer un error del cambio
  await logEmployee(employee, { module, action: 'change_room_status', room, details })
    .catch(e => console.error('No se pudo anotar el cambio en el historial:', e));
}
