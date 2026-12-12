"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { logout, fetchServerSession, clearServerSessionCache, clearLegacyPinCopies, clearAllActiveEmployees, employeeModuleOf } from '@/lib/auth';
import { LogOut, Shield, Sparkles, KeyRound, Hammer, RefreshCw, Settings, Package } from 'lucide-react';
import dynamic from 'next/dynamic';

// La campana (historial y avisos, ~1.300 líneas) solo la usa el administrador: se descarga aparte, después de pintar la página,
// y los demás perfiles nunca la descargan. Mientras llega se reserva su hueco para que la cabecera no salte.
// Pide el PIN cuando un precio queda por debajo del mínimo (solo lo necesita el administrador)
const PricePinGate = dynamic(() => import('@/components/PricePinGate'), { ssr: false });

// Pide el código de empleado al entrar (solo Recepción, Limpieza y Mantenimiento lo descargan)
const EmployeeGate = dynamic(() => import('@/components/EmployeeGate'), { ssr: false });

const NotificationBell = dynamic(() => import('@/components/NotificationBell').then(m => m.NotificationBell), {
  ssr: false,
  loading: () => <div className="w-9 h-9" aria-hidden />,
});

type Role = 'admin' | 'recepcion' | 'staff_limpieza' | 'staff_mantenimiento' | 'staff_inventario' | null;

const PUBLIC_ROUTES = ['/login'];

/** Insignia del perfil en la cabecera */
const ROLE_BADGES: Record<string, { label: string; className: string; Icon: typeof Shield }> = {
  admin: { label: 'Admin', className: 'bg-zinc-900 text-white', Icon: Shield },
  recepcion: { label: 'Recepción', className: 'bg-blue-50 text-blue-700', Icon: KeyRound },
  staff_limpieza: { label: 'Limpieza', className: 'bg-amber-50 text-amber-700', Icon: Sparkles },
  staff_mantenimiento: { label: 'Mantenimiento', className: 'bg-rose-50 text-rose-700', Icon: Hammer },
  staff_inventario: { label: 'Inventario', className: 'bg-emerald-50 text-emerald-700', Icon: Package },
};

const ICON_BUTTON = 'w-9 h-9 flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 active:scale-95 transition disabled:opacity-60 cursor-pointer';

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
        clearAllActiveEmployees();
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
      <header className="sticky top-0 z-30 w-full bg-white/95 border-b border-zinc-200/70">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/logo-jaroje.png" alt="Jaroje Condominios" className="h-[34px] w-auto object-contain" />
            {role && ROLE_BADGES[role] && (() => {
              const { label, className, Icon } = ROLE_BADGES[role];
              return (
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${className}`}>
                  <Icon size={10} strokeWidth={2.5} />
                  {label}
                </span>
              );
            })()}
          </div>

          <div className="flex items-center gap-0.5">
            {/* Copilot */}
            {role && role !== 'staff_mantenimiento' && role !== 'staff_limpieza' && role !== 'staff_inventario' && (
              <button onClick={() => window.dispatchEvent(new Event('open-copilot'))} className={ICON_BUTTON} aria-label="Abrir Copiloto">
                <Sparkles size={18} />
              </button>
            )}

            {/* Registro Rápido de Finanzas ($) — solo admin */}
            {role === 'admin' && (
              <button
                onClick={() => router.push('/finanzas?action=new_movement')}
                className={`${ICON_BUTTON} font-black text-[19px] leading-none`}
                aria-label="Registrar movimiento financiero"
              >
                $
              </button>
            )}

            {/* Campana — solo admin */}
            {role === 'admin' && <NotificationBell />}
            {role === 'admin' && <PricePinGate />}

            {/* Ajustes — solo admin */}
            {role === 'admin' && (
              <button onClick={() => router.push('/ajustes')} className={ICON_BUTTON} aria-label="Ir a Ajustes">
                <Settings size={18} />
              </button>
            )}

            {/* Refrescar datos */}
            {role && (
              <button onClick={handleRefresh} disabled={isRefreshing} className={ICON_BUTTON} aria-label="Refrescar datos">
                <RefreshCw size={17} className={isRefreshing ? 'animate-spin' : ''} />
              </button>
            )}

            {/* Cerrar sesión */}
            {role && (
              <button onClick={handleLogout} className={ICON_BUTTON} aria-label="Cerrar sesión">
                <LogOut size={18} />
              </button>
            )}
          </div>
        </div>
      </header>
      {children}
      {employeeModuleOf(role) && <EmployeeGate role={role} />}
    </>
  );
}

