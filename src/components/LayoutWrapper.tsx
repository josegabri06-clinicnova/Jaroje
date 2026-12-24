'use client';

import React from 'react';
import { usePathname } from 'next/navigation';

// Pantallas de gestión que en tablet/escritorio aprovechan el ancho extra (en móvil no cambia nada)
const WIDE_ROUTES = ['/panel', '/calendario', '/precios', '/analytics', '/finanzas', '/historial', '/inventario', '/equipo', '/mantenimiento', '/asistencia'];

export function LayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPublic = pathname?.startsWith('/public');

  if (isPublic) {
    return (
      <main className="flex-1 w-full min-h-screen bg-[#F6F5F2]">
        {children}
      </main>
    );
  }

  // Pantallas de gestión ya rediseñadas: en tablet u ordenador usan más ancho (en el móvil, igual que todas)
  const isWide = WIDE_ROUTES.some(route => pathname === route || pathname?.startsWith(route + '/'));

  // Recepción, Mantenimiento y Limpieza se usan en el móvil: sin margen aquí. Cada una reparte su ancho en porcentaje
  // (cabecera al 100%, contenido al 94%), así se adapta igual a cualquier tamaño de pantalla
  const margenes = pathname === '/staff' || pathname === '/recepcion' ? '' : 'pt-5 px-5';

  return (
    <main className={`flex-1 w-full max-w-md mx-auto pb-[calc(100px+env(safe-area-inset-bottom))] ${margenes} ${isWide ? 'md:max-w-5xl md:px-8' : ''}`}>
      {children}
    </main>
  );
}
