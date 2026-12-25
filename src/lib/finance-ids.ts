/**
 * IDs de reserva escritos en la descripción de un movimiento de Finanzas. Sin dependencias: lo usan el servidor y las pantallas.
 */

/**
 * Limpia bloques contextuales de la descripción que contienen números que NO son IDs de reserva:
 * - Empleado/Operador: (Operado por: NOMBRE APELLIDO (110))
 * - Habitaciones: Hab Apartamento Premier de 3 dormitorios (107) o Habs 103 o Hab 201
 * - Sobres/Cajas: S17 - 107
 */
export function stripNonBookingNumbers(description: string): string {
  if (!description) return '';
  return description
    // Eliminar bloque de operador completo
    .replace(/\(Operado por:[^\)]+\)/gi, ' ')
    // Eliminar bloque de habitación con o sin paréntesis (ej: Habitación Doble (304), Hab 107, Habs 103)
    .replace(/\b(?:Hab(?:itaci[oó]n)?|Habs|Apartamento|Casa)\b[^\(\[\n]*\(\s*\d+\s*\)/gi, ' ')
    .replace(/\b(?:Hab(?:itaci[oó]n)?|Habs)\s+\d+\b/gi, ' ')
    // Eliminar identificadores de sobre/caja
    .replace(/\bS\d+\s*-\s*\d+\b/gi, ' ');
}

/**
 * Extrae todos los IDs de reserva presentes en la descripción de una transacción (ej: [Reservas B24: 12345, 12346] o (IDs: 12345, 12346))
 */
export function extractBookingIdsFromDescription(description: string): string[] {
  if (!description) return [];
  const cleaned = stripNonBookingNumbers(description);
  const found = new Set<string>();

  // 1. [Reservas B24: 12345, 12346] o [Reserva B24: 12345]
  const b24Bracket = cleaned.match(/\[(?:Reservas B24|Reserva B24|Beds24):\s*([^\]]+)\]/i);
  if (b24Bracket && b24Bracket[1]) {
    const parts = b24Bracket[1].split(/[\s,]+/);
    for (const p of parts) {
      const clean = p.trim().replace(/^#/, '');
      if (clean && /^\d+$/.test(clean)) found.add(clean);
    }
  }

  // 2. (IDs: 12345, 12346) o (ID: 12345, 12346)
  const idParens = cleaned.match(/\(IDs?:\s*([^\)]+)\)/i);
  if (idParens && idParens[1]) {
    const parts = idParens[1].split(/[\s,]+/);
    for (const p of parts) {
      const clean = p.trim().replace(/^#/, '');
      if (clean && /^\d+$/.test(clean)) found.add(clean);
    }
  }

  return Array.from(found);
}

/** Cambia el número de reserva de un movimiento sin tocar los demás números (habitación, sobre, empleado) */
export function replaceBookingId(description: string, from: string, to: string): string {
  const id = new RegExp(`\\b${from}\\b`, 'g');
  // Un número largo solo puede ser de reserva; uno corto (reservas locales) se cambia únicamente donde va escrito como reserva
  if (from.length >= 6) return description.replace(id, to);
  return description.replace(/\[(?:Reservas? B24|Beds24|Reserva Local):[^\]]*\]|\(IDs?(?: Local)?:[^)]*\)/gi, (block) => block.replace(id, to));
}

/** Movimiento de una reserva de prueba: todas las reservas que menciona son de prueba */
export function isTestFinance(description: unknown, testIds: ReadonlySet<string>): boolean {
  const text = String(description || '');
  const ids = extractBookingIdsFromDescription(text);
  const local = stripNonBookingNumbers(text).match(/\[Reserva Local:\s*(\d+)\]|\(ID Local:\s*(\d+)\)/i);
  if (local) ids.push(local[1] || local[2]);
  return ids.length > 0 && ids.every((id) => testIds.has(id));
}
