import { format, type FormatOptions } from 'date-fns';

// Va aparte de format.ts para que las pantallas que solo formatean importes o textos no descarguen la librería de fechas.

/** Fecha con el formato pedido, o «—» si falta o no es válida */
export function safeFormatDate(value: string | number | Date | null | undefined, pattern: string, options?: FormatOptions): string {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? format(date, pattern, options) : '—';
}
