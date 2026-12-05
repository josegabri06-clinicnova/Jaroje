import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { fetchAllRows } from '@/lib/fetch-all-rows';

export const dynamic = 'force-dynamic';

// Las pantallas del día a día solo necesitan las tareas abiertas y las resueltas hace poco
const RECENT_DAYS = 30;

// ── GET ───────────────────────────────────────────────────────────────────────
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const status    = searchParams.get('status');
  const direction = searchParams.get('direction');
  // history=all: historial completo (Mantenimiento). Pedir un estado concreto también devuelve todo lo de ese estado.
  const fullHistory = searchParams.get('history') === 'all' || Boolean(status);
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();

  // Por páginas: una sola consulta corta en 1.000 filas sin avisar y se perdían las tareas más antiguas, aunque siguieran abiertas
  const { data, error } = await fetchAllRows<any>((from, to) => {
    let query = supabase.from('tasks').select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (status)    query = query.eq('status', status);
    if (direction) query = query.eq('direction', direction);
    if (!fullHistory) query = query.or(`status.is.null,status.neq.resuelta,resolved_at.gte.${since},created_at.gte.${since}`);
    return query;
  });
  if (error) return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });

  const result = data || [];
  const unread = result.filter(
    t => !t.read_by_admin && t.status !== 'resuelta' && t.direction === 'staff_to_admin'
  ).length;

  return NextResponse.json({ success: true, data: result, total: result.length, unread });
}

// ── POST ──────────────────────────────────────────────────────────────────────
export async function POST(req: Request) {
  try {
    const body = await req.json();

    if (body.action === 'update_status') {
      const { data, error } = await supabase
        .from('tasks')
        .update({ 
          status: body.status,
          resolved_at: body.status === 'resuelta' ? new Date().toISOString() : null
        })
        .eq('id', body.id)
        .select()
        .single();
        
      if (error) throw error;
      return NextResponse.json({ success: true, task: data });
    }

    if (body.action === 'mark_read') {
      await supabase
        .from('tasks')
        .update({ read_by_admin: true })
        .eq('direction', 'staff_to_admin');
      return NextResponse.json({ success: true });
    }

    const newTask = {
      type:          body.type          || 'otro',
      room:          body.room          || 'General',
      description:   body.description   || '',
      status:        body.status        || 'nuevo',
      reported_by:   body.reported_by   || 'Staff',
      direction:     body.direction     || 'staff_to_admin',
      read_by_admin: body.direction === 'admin_to_staff',
      image_base64:  body.image_base64  || null,
      photo_url:     body.photo_url     || null,
      scheduled_date: body.scheduled_date || null,
    };

    const { data, error } = await supabase.from('tasks').insert([newTask]).select().single();
    if (error) throw error;

    return NextResponse.json({ success: true, task: data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ── PUT ───────────────────────────────────────────────────────────────────────
export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const { id, description, room, type, status, scheduled_date } = body;

    if (!id) {
      return NextResponse.json({ success: false, error: 'Falta el ID de la tarea' }, { status: 400 });
    }

    const updateFields: any = {};
    if (description !== undefined) updateFields.description = description;
    if (room !== undefined) updateFields.room = room;
    if (type !== undefined) updateFields.type = type;
    if (scheduled_date !== undefined) updateFields.scheduled_date = scheduled_date;
    if (status !== undefined) {
      updateFields.status = status;
      if (status === 'resuelta') {
        updateFields.resolved_at = new Date().toISOString();
      }
    }

    const { data, error } = await supabase
      .from('tasks')
      .update(updateFields)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, task: data });
  } catch (err: any) {
    console.error("Error al actualizar tarea:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ── DELETE ────────────────────────────────────────────────────────────────────
export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const olderThanDays = searchParams.get('olderThanDays');
    
    if (id) {
      const { error } = await supabase.from('tasks').delete().eq('id', id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (olderThanDays) {
      const days = parseInt(olderThanDays);
      if (isNaN(days)) {
        return NextResponse.json({ success: false, error: 'Parámetro olderThanDays inválido' }, { status: 400 });
      }
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      const { error } = await supabase
        .from('tasks')
        .delete()
        .eq('status', 'resuelta')
        .lt('created_at', cutoffDate.toISOString());
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    const body = await req.json().catch(() => ({}));
    if (body.ids && Array.isArray(body.ids)) {
      const { error } = await supabase
        .from('tasks')
        .delete()
        .in('id', body.ids);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    // Sin id, antigüedad ni lista no se borra nada: antes, una petición vacía eliminaba todas las tareas
    return NextResponse.json({ success: false, error: 'ID o lista de IDs no especificados' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
