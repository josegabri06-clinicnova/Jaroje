'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// El copiloto (chat con IA) casi nunca se abre: no se descarga con la página, sino la primera vez que se pulsa su botón de la
// cabecera (evento 'open-copilot'). Desde entonces queda cargado y funciona igual que antes.
const CopilotWidget = dynamic(() => import('@/components/CopilotWidget'), { ssr: false });

export function LazyCopilot() {
  const [wanted, setWanted] = useState(false);

  useEffect(() => {
    if (wanted) return;
    const open = () => setWanted(true);
    window.addEventListener('open-copilot', open);
    return () => window.removeEventListener('open-copilot', open);
  }, [wanted]);

  return wanted ? <CopilotWidget defaultOpen /> : null;
}
