import { NextResponse } from 'next/server';
import { REPORTES, filaCsv, isDay, leerReporte, valorSalida, type Ctx, type Range } from '@/lib/reportes';
import { rechazo } from '@/lib/reportes-acceso';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const fail = (status: number, error: string) =>
  NextResponse.json({ success: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

// GET — Una tabla de solo lectura para Excel. Ver src/lib/reportes.ts
export async function GET(req: Request, { params }: { params: Promise<{ tabla: string }> }) {
  const denied = await rechazo(req);
  if (denied) return denied;

  const { tabla } = await params;
  const report = Object.hasOwn(REPORTES, tabla) ? REPORTES[tabla] : null;
  if (!report) return fail(404, 'Esa tabla no existe. La lista está en /api/reportes.');

  const url = new URL(req.url);
  const formato = url.searchParams.get('formato') || 'csv';
  if (formato !== 'csv' && formato !== 'json') return fail(400, 'formato debe ser csv o json.');
  const range: Range = {};
  for (const name of ['desde', 'hasta'] as const) {
    const value = url.searchParams.get(name);
    if (value === null) continue;
    if (!isDay(value)) return fail(400, `${name} debe ser una fecha AAAA-MM-DD.`);
    range[name] = value;
  }

  const started = Date.now();
  const ctx: Ctx = { origin: url.origin };
  const batches = leerReporte(report, ctx, range);

  // La primera tanda se lee antes de responder: si la base falla, se contesta con un error claro y no con un archivo a medias
  let first: IteratorResult<unknown[][]>;
  try {
    first = await batches.next();
  } catch (err) {
    console.error(`[reportes] ${tabla}:`, (err as Error).message);
    return fail(500, 'No se pudieron leer los datos.');
  }

  const csv = formato === 'csv';
  const encoder = new TextEncoder();
  let pending: IteratorResult<unknown[][]> | null = first;
  let count = 0;

  const serialize = (rows: unknown[][]) =>
    rows
      .map((values) => {
        count++;
        if (csv) return filaCsv(values);
        const object = Object.fromEntries(report.columns.map((name, i) => [name, valorSalida(values[i])]));
        return (count > 1 ? ',' : '') + JSON.stringify(object);
      })
      .join('');

  // Se envía por partes: hay tablas que pasan del tamaño máximo de una respuesta normal
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const head = csv ? '﻿' + filaCsv(report.columns) : `{"tabla":${JSON.stringify(tabla)},"datos":[`;
      controller.enqueue(encoder.encode(head));
    },
    async pull(controller) {
      try {
        const batch = pending ?? (await batches.next());
        pending = null;
        if (batch.done) {
          if (!csv) controller.enqueue(encoder.encode(`],"filas":${count}}`));
          controller.close();
          console.log(`[reportes] ${tabla}: ${count} filas en ${Date.now() - started} ms`);
          return;
        }
        controller.enqueue(encoder.encode(serialize(batch.value)));
      } catch (err) {
        // Se corta la descarga: Excel da error en lugar de cargar datos incompletos como si fueran todos
        console.error(`[reportes] ${tabla}:`, (err as Error).message);
        controller.error(err);
      }
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      'Content-Disposition': `inline; filename="${tabla}.${formato}"`,
      'Cache-Control': 'no-store',
    },
  });
}
