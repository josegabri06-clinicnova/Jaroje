"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { logout, fetchServerSession, clearServerSessionCache, clearLegacyPinCopies } from '@/lib/auth';
import { LogOut, Shield, Wrench, Sparkles, KeyRound, Hammer, RefreshCw, Settings, Package } from 'lucide-react';
import dynamic from 'next/dynamic';

// La campana (historial y avisos, ~1.300 líneas) solo la usa el administrador: se descarga aparte, después de pintar la página,
// y los demás perfiles nunca la descargan. Mientras llega se reserva su hueco para que la cabecera no salte.
const NotificationBell = dynamic(() => import('@/components/NotificationBell').then(m => m.NotificationBell), {
  ssr: false,
  loading: () => <div className="w-9 h-9" aria-hidden />,
});

type Role = 'admin' | 'recepcion' | 'staff_limpieza' | 'staff_mantenimiento' | 'staff_inventario' | null;

const PUBLIC_ROUTES = ['/login'];

/** Pantalla de inicio de cada rol (también a donde se manda a un rol que entra en una ruta que no tiene) */
const homeOf = (r: Exclude<Role, null>) =>
  r === 'admin' || r === 'recepcion' ? '/calendario' : r === 'staff_inventario' ? '/inventario' : '/staff';

const PERMITTED_ROUTES: Record<string, string[]> = {
  admin: ['/'], // Admin has universal access
  recepcion: ['/recepcion', '/calendario', '/reservas', '/nueva', '/inventario'],
  staff_limpieza: ['/staff', '/calendario', '/inventario'],
  staff_mantenimiento: ['/staff', '/calendario', '/inventario'],
  staff_inventario: ['/inventario'], // solo la pantalla de inventario
};

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router   = useRouter();
  const pathname = usePathname();
  const [role, setRole]       = useState<Role>(null);
  const [checked, setChecked] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    const start = () => setIsRefreshing(true);
    const end = () => setIsRefreshing(false);
    window.addEventListener('refresh-start', start);
    window.addEventListener('refresh-end', end);
    return () => {
      window.removeEventListener('refresh-start', start);
      window.removeEventListener('refresh-end', end);
    };
  }, []);

  const handleRefresh = () => {
    window.dispatchEvent(new Event('refresh-data'));
  };

  useEffect(() => {
    let cancelled = false;
    clearLegacyPinCopies();
    const path = pathname || '';

    // Las páginas públicas (portal de venta, reserva del huésped…) abren al instante para cualquiera: no dependen de la sesión
    // del personal, y un móvil con sesión de personal abierta no debe ser redirigido al abrir el enlace de una plantilla de WhatsApp
    if (path.startsWith('/public')) {
      // El rol se lee de localStorage, que no existe al generar la página en el servidor: solo se puede decidir aquí, tras montar
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setChecked(true);
      return;
    }

    // Con un rol decide si se muestra la página o se redirige (al login, a su panel o fuera de una ruta que su rol no tiene)
    const apply = (r: Role) => {
      if (!r) {
        if (PUBLIC_ROUTES.includes(path)) setChecked(true);
        else router.replace('/login');
        return;
      }
      if (path === '/login') {
        router.replace(homeOf(r));
        return;
      }
      if (r !== 'admin' && !(PERMITTED_ROUTES[r] || []).some(prefix => path.startsWith(prefix))) {
        console.warn(`Acceso denegado a ${path} para el rol ${r}. Redirigiendo...`);
        router.replace(homeOf(r));
        return;
      }
      setChecked(true);
    };

    // Con la copia del rol de este dispositivo se pinta al instante, sin esperar al servidor: el middleware ya comprobó la cookie
    // antes de servir esta página (sin sesión válida nunca llega aquí). La consulta de abajo va detrás y solo corrige si algo cambió.
    // En /login se espera siempre al servidor: una copia antigua sin cookie provocaría un ir y venir entre /login y el panel.
    const stored = localStorage.getItem('jaroje_role') as Role;
    const paintedEarly = Boolean(stored) && path !== '/login';
    if (paintedEarly) {
      setRole(stored);
      apply(stored);
    }

    (async () => {
      // La fuente de verdad es la cookie de sesión del servidor; localStorage solo es una copia para pintar la interfaz.
      // Si el servidor no reconoce la sesión, se borra la copia: así nunca queda una pantalla en blanco ni un bucle con /login.
      // Sin red ('error') se mantiene la copia.
      const server = await fetchServerSession();
      if (cancelled) return;
      let current = stored;
      if (server.status === 'ok') {
        if (stored !== server.role) {
          localStorage.setItem('jaroje_role', server.role as string);
          current = server.role;
        }
      } else if (server.status === 'none' && stored) {
        localStorage.removeItem('jaroje_role');
        current = null;
      }
      if (paintedEarly && current === stored) return; // ya se pintó con el rol correcto
      setRole(current);
      apply(current);
    })();

    return () => { cancelled = true; };
  }, [pathname, router]);

  const handleLogout = async () => {
    await logout();
    clearServerSessionCache();
    router.replace('/login');
  };

  if (!checked) return <div className="fixed inset-0 bg-[#fafafa]" />;

  if (pathname?.startsWith('/public')) {
    return <>{children}</>;
  }

  return (
    <>
      <header className="px-4 py-3.5 sticky top-0 z-30 w-full flex items-center justify-between bg-white/95 border-b border-zinc-200/80 shadow-[0_1px_0_rgba(0,0,0,0.04)]">
        <div className="flex items-center gap-2.5">
          <img src="/logo-jaroje.png" alt="Jaroje Condominios" className="h-[38px] w-auto object-contain" />
        </div>
        
        <div className="flex items-center gap-2">
          {/* Badge de rol */}
          {role === 'admin' && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800">
              <Shield size={10} className="text-white" />
              <span className="text-[10px] font-bold text-white tracking-wide uppercase">Admin</span>
            </div>
          )}
          {role === 'recepcion' && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-600 border border-blue-700">
              <KeyRound size={10} className="text-white" />
              <span className="text-[10px] font-bold text-white tracking-wide uppercase">Recepción</span>
            </div>
          )}
          {role === 'staff_limpieza' && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500 border border-amber-600">
              <Sparkles size={10} className="text-white" />
              <span className="text-[10px] font-bold text-white tracking-wide uppercase">Limpieza</span>
            </div>
          )}
          {role === 'staff_inventario' && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-600 border border-emerald-700">
              <Package size={10} className="text-white" />
              <span className="text-[10px] font-bold text-white tracking-wide uppercase">Inventario</span>
            </div>
          )}
          {role === 'staff_mantenimiento' && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-600 border border-rose-700">
              <Hammer size={10} className="text-white" />
              <span className="text-[10px] font-bold text-white tracking-wide uppercase">Mantenimiento</span>
            </div>
          )}

          {/* Copilot */}
          {role && role !== 'staff_mantenimiento' && role !== 'staff_limpieza' && role !== 'staff_inventario' && (
            <button
              onClick={() => window.dispatchEvent(new Event('open-copilot'))}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-zinc-100 transition-colors"
              aria-label="Abrir Copiloto"
            >
              <Sparkles size={18} className="text-zinc-500" />
            </button>
          )}

          {/* Registro Rápido de Finanzas ($) — solo admin */}
          {role === 'admin' && (
            <button
              onClick={() => router.push('/finanzas?action=new_movement')}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-zinc-100 active:scale-95 transition-all text-zinc-500 hover:text-zinc-950 font-black text-[20px] leading-none cursor-pointer"
              aria-label="Registrar movimiento financiero"
            >
              $
            </button>
          )}

          {/* Campana — solo admin */}
          {role === 'admin' && <NotificationBell />}

          {/* Ajustes — solo admin */}
          {role === 'admin' && (
            <button
              onClick={() => router.push('/ajustes')}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-zinc-100 active:scale-95 transition-all text-zinc-500 hover:text-zinc-950 cursor-pointer"
              aria-label="Ir a Ajustes"
            >
              <Settings size={18} className="text-zinc-500" />
            </button>
          )}

          {/* Refresh button */}
          {role && (
            <button
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-zinc-100 active:scale-95 transition-all cursor-pointer"
              aria-label="Refrescar datos"
            >
              <RefreshCw size={17} className={`text-zinc-500 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          )}

          {/* Logout */}
          {role && (
            <button
              onClick={handleLogout}
              className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-zinc-100 transition-colors"
              aria-label="Cerrar sesión"
            >
              <LogOut size={18} strokeWidth={2} className="text-zinc-500" />
            </button>
          )}
        </div>
      </header>
      {children}
    </>
  );
}

