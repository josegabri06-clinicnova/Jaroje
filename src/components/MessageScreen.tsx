import type { ReactNode } from 'react';

/** Pantalla completa con un mensaje y qué hacer (página que no existe, error inesperado), con el sol del logo */
export function MessageScreen({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
      <img src="/logo-jaroje.png" alt="Condominios Jaroje" width={119} height={80} className="h-20 w-auto" />
      <h1 className="font-display text-[30px] leading-tight text-zinc-900">{title}</h1>
      <p className="max-w-sm text-[15px] font-medium leading-relaxed text-zinc-600">{children}</p>
      {action}
    </div>
  );
}

export const messageActionClass = 'mt-2 inline-flex items-center justify-center rounded-2xl bg-brand px-6 py-3.5 text-[15px] font-bold text-white cursor-pointer active:scale-[0.98] transition-transform';
