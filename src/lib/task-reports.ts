// Reportes de averías guardados en la tabla `tasks`.

/**
 * Los reportes que mandan los huéspedes desde su portal guardan en `type` el lugar ("Mi Habitación (202)", "Alberca"),
 * no "mantenimiento": se reconocen por quién los reportó.
 */
export function isGuestReport(task: { reported_by?: string | null }): boolean {
  return String(task.reported_by || '').startsWith('Huésped:');
}

/**
 * ¿Alguien (huésped o personal) reportó una avería de esa habitación durante la estancia? No cuentan las tareas de limpieza
 * ni las que asigna el administrador (incluidas las programadas). Las fechas son días del hotel (GMT-6).
 * Si la consulta falla devuelve false, para no dejar de enviar mensajes por un error de la base de datos.
 */
export async function hasStayReport(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  room: string,
  checkIn: string,
  checkOut: string
): Promise<boolean> {
  if (!room || !checkIn || !checkOut) return false;
  const { data, error } = await db
    .from('tasks')
    .select('room')
    .eq('direction', 'staff_to_admin')
    .neq('type', 'limpieza')
    .gte('created_at', `${checkIn}T00:00:00-06:00`)
    .lte('created_at', `${checkOut}T23:59:59-06:00`);
  if (error) {
    console.error('Error al consultar reportes de mantenimiento:', error.message);
    return false;
  }
  return (data || []).some((t: { room?: string | null }) => String(t.room || '').match(/\b\d{3}\b/)?.[0] === room);
}
