import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { OFFICIAL_EMPLOYEES, type Employee } from '@/lib/auth';

/** Catálogo de empleados guardado en Ajustes (settings.official_employees), con la nómina fija como respaldo. */
export async function loadEmployees(): Promise<{ source: 'database' | 'fallback'; data: Employee[] }> {
  const fallback = { source: 'fallback' as const, data: OFFICIAL_EMPLOYEES };
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'official_employees')
      .maybeSingle();

    if (error) {
      console.warn('Empleados: error consultando "settings". Se usa la lista de respaldo.', error.message);
      return fallback;
    }
    if (!data?.value) return fallback;

    const employees = JSON.parse(data.value);
    if (Array.isArray(employees) && employees.length > 0) return { source: 'database', data: employees };
    return fallback;
  } catch (err) {
    console.error('Empleados: error leyendo el catálogo:', (err as Error).message);
    return fallback;
  }
}
