import { useEffect, useEffectEvent } from 'react';

/** Vuelve a cargar la pantalla al pulsar "Actualizar datos" en la cabecera; su icono gira hasta que termina */
export function useRefresh(load: () => Promise<unknown>) {
  const refresh = useEffectEvent(async () => {
    window.dispatchEvent(new Event('refresh-start'));
    try {
      await load();
    } finally {
      window.dispatchEvent(new Event('refresh-end'));
    }
  });
  useEffect(() => {
    const onRefresh = () => { refresh(); };
    window.addEventListener('refresh-data', onRefresh);
    return () => window.removeEventListener('refresh-data', onRefresh);
  }, []);
}
