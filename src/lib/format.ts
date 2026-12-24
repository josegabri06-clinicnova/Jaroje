/** Texto sin acentos y en minúsculas, para buscar sin que importe cómo se escribió */
export const normalizeText = (text: string) =>
  (text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Crear el formateador cuesta mucho más que usarlo, y en una lista se usa cientos de veces: se crea uno solo
const pesos = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 });

/** Importe redondeado con su moneda: las reservas en dólares se reconocen por la marca en el nombre del huésped */
export function fmtCurrency(amount: number, guestName?: string): string {
  const isUSD = guestName?.toUpperCase().includes('(US DOLLARS)');
  return (isUSD ? 'USD$' : 'MX$') + pesos.format(Math.round(amount || 0));
}
