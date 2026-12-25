/** Envía datos en JSON a una ruta de la app (POST si no se dice otra cosa) */
export const sendJson = (url: string, data: unknown, method = 'POST') =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

/** Anota en el historial lo que ha hecho un empleado */
export const logEmployee = (
  emp: { employee_num: string; full_name: string; department: string },
  entry: { module: string; action: string; details: string; room?: string | null },
) => sendJson('/api/employee-logs', { employee_num: emp.employee_num, employee_name: emp.full_name, department: emp.department, ...entry });
