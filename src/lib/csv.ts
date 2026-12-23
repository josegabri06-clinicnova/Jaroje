/**
 * Celdas de texto de los CSV que se abren en Excel.
 *
 * Excel ejecuta como fórmula lo que empieza por = + - @, y en estos textos hay nombres que escribe el huésped: un apóstrofo delante
 * hace que lo trate siempre como texto.
 */
export function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return `"${/^\s*[=+\-@]/.test(text) ? "'" : ''}${text.replace(/"/g, '""')}"`;
}

/** Para los CSV separados por punto y coma (los del servidor): además sin punto y coma ni saltos de línea */
export function csvText(value: unknown): string {
  return csvCell(String(value ?? '').replace(/;/g, ' ').replace(/\r\n|\r|\n/g, ' '));
}
