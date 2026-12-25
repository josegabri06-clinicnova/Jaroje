"use client";

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { CalendarDays, ClipboardList, Home, Plus } from 'lucide-react';
import { usePathname } from 'next/navigation';

export function BottomNav() {
  const [role, setRole]                 = useState<string | null>('loading');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    setRole(localStorage.getItem('jaroje_role'));
  }, [pathname]);

  // Hide nav when virtual keyboard appears OR when any panel/sheet is open
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        setKeyboardOpen(true);
      }
    };
    const onFocusOut = () => setKeyboardOpen(false);

    // Also watch for panel-open class on body
    const observer = new MutationObserver(() => {
      setKeyboardOpen(document.body.classList.contains('panel-open'));
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      observer.disconnect();
    };
  }, []);

  if (role === 'loading' || role === 'staff_inventario' || pathname === '/login' || keyboardOpen || pathname?.startsWith('/public')) return null;

  // Limpieza y mantenimiento: su panel y el calendario. Recepción y administración, además, reservas y crear una nueva.
  const isStaff = role === 'staff_limpieza' || role === 'staff_mantenimiento';
  const homePath = isStaff ? '/staff' : role === 'recepcion' ? '/recepcion' : '/panel';
  const items = [
    { href: homePath, Icon: Home, label: 'Panel' },
    { href: '/calendario', Icon: CalendarDays, label: 'Calendario' },
    ...(isStaff ? [] : [
      { href: '/reservas', Icon: ClipboardList, label: 'Reservas' },
      { href: '/nueva', Icon: Plus, label: 'Nueva' },
    ]),
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-amber-200 pb-safe">
      <div className={`flex items-center max-w-md mx-auto px-2 pt-1.5 pb-2 ${isStaff ? 'justify-center gap-16' : 'justify-around'}`}>
        {items.map(({ href, Icon, label }) => {
          const active = pathname === href;
          return (
            <Link key={href} href={href} aria-current={active ? 'page' : undefined} className="flex flex-col items-center gap-0.5 px-3 py-1">
              <span className={`flex items-center justify-center w-14 h-8 rounded-full ${active ? 'bg-amber-100 text-brand' : 'text-zinc-500'}`}>
                <Icon size={21} strokeWidth={active ? 2.4 : 2} />
              </span>
              <span className={`text-[11px] ${active ? 'text-brand font-bold' : 'text-zinc-500 font-semibold'}`}>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
