'use client';

import { useEffect } from 'react';
import { MessageScreen, messageActionClass } from '@/components/MessageScreen';

/** Fallo inesperado al pintar una pantalla: sin este archivo se veía el aviso en inglés de Next.js */
export default function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <MessageScreen title="Algo no ha cargado bien" action={<button type="button" onClick={() => retry()} className={messageActionClass}>Volver a intentarlo</button>}>
      No se ha perdido nada de lo que ya estaba guardado. Vuelve a intentarlo; si sigue igual, cierra y abre la aplicación.
    </MessageScreen>
  );
}
