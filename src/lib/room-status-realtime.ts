/**
 * Avisa al instante cuando cambia el estado de una habitación (tabla room_status). La pasarela de base de datos no admite suscripciones,
 * así que esto usa su propio cliente con la clave pública. La librería completa de Supabase (unos 47 KB) se descarga después de pintar
 * la pantalla: mientras llega, los datos se refrescan igual con la consulta periódica de cada pantalla.
 * Devuelve la función que cancela la suscripción.
 */
export function onRoomStatusChange(channelName: string, onChange: (row: any) => void): () => void {
  let cancelled = false;
  let stop = () => {};
  import('@supabase/supabase-js').then(({ createClient }) => {
    if (cancelled) return;
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const channel = client
      .channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_status' }, payload => onChange(payload.new))
      .subscribe();
    stop = () => { client.removeChannel(channel); };
  }).catch(err => console.warn('Sin avisos en tiempo real de las habitaciones:', err));
  return () => { cancelled = true; stop(); };
}
