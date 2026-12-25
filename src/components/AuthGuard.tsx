"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { logout, fetchServerSession, clearServerSessionCache, clearLegacyPinCopies, clearAllActiveEmployees, employeeModuleOf, type Role } from '@/lib/auth';
import { LogOut, Shield, Sparkles, KeyRound, Hammer, RefreshCw, Settings, Package, type LucideIcon } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

// Pide el PIN cuando un precio queda por debajo del mínimo (solo lo necesita el administrador)
const PricePinGate = dynamic(() => import('@/components/PricePinGate'), { ssr: false });

// Pide el código de empleado al entrar (solo Recepción, Limpieza y Mantenimiento lo descargan)
const EmployeeGate = dynamic(() => import('@/components/EmployeeGate'), { ssr: false });

// La campana (historial y avisos) solo la usa el administrador: se descarga aparte, después de pintar la página, y los demás
// perfiles nunca la descargan. Mientras llega se reserva su hueco para que la cabecera no salte.
const NotificationBell = dynamic(() => import('@/components/NotificationBell').then(m => m.NotificationBell), {
  ssr: false,
  loading: () => <div className="w-10 h-10" aria-hidden />,
});

const PUBLIC_ROUTES = ['/login'];

/** Insignia del perfil en la cabecera */
const ROLE_BADGES: Record<string, { label: string; className: string; Icon: LucideIcon }> = {
  admin: { label: 'Admin', className: 'bg-zinc-900 text-white', Icon: Shield },
  recepcion: { label: 'Recepción', className: 'bg-blue-50 text-blue-700', Icon: KeyRound },
  staff_limpieza: { label: 'Limpieza', className: 'bg-amber-50 text-amber-700', Icon: Sparkles },
  staff_mantenimiento: { label: 'Mantenimiento', className: 'bg-rose-50 text-rose-700', Icon: Hammer },
  staff_inventario: { label: 'Inventario', className: 'bg-emerald-50 text-emerald-700', Icon: Package },
};

const ICON_BUTTON = 'w-10 h-10 flex items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 active:scale-95 transition-transform disabled:opacity-60 cursor-pointer';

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

const HEADER = 'sticky top-0 z-30 w-full bg-white border-b border-amber-200';
const LOGO = <img src="/logo-jaroje.png" alt="Condominios Jaroje" width={54} height={36} className="h-9 w-auto" />;

/** Mientras arranca la aplicación: la cabecera y la silueta de una página. Va en el HTML, así se ve antes de que cargue el JavaScript */
function BootScreen() {
  return (
    <>
      <header className={HEADER}><div className="flex h-15 items-center px-4">{LOGO}</div></header>
      <div role="status" aria-label="Cargando" className="mx-auto w-full max-w-md space-y-4 px-5 pt-6 animate-pulse">
        <div className="h-8 w-44 rounded-lg bg-zinc-200/70" />
        <div className="grid grid-cols-3 gap-2">{[1, 2, 3].map(i => <div key={i} className="h-24 rounded-2xl border border-zinc-200/60 bg-white" />)}</div>
        {[1, 2, 3].map(i => <div key={i} className="h-28 rounded-2xl border border-zinc-200/60 bg-white" />)}
      </div>
    </>
  );
}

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
    if (path.startsWith('/public')) return;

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

  // Las páginas públicas se devuelven tal cual también al generarlas en el servidor: el huésped recibe el contenido ya en el HTML,
  // en lugar de una pantalla en blanco hasta que cargue el JavaScript
  if (pathname?.startsWith('/public')) return <>{children}</>;

  if (!checked) return pathname === '/login' ? <div className="fixed inset-0 bg-app" /> : <BootScreen />;

  return (
    <>
      <header className={HEADER}>
        <div className="flex h-15 items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2 min-w-0">
            {LOGO}
            {role && ROLE_BADGES[role] && (() => {
              const { label, className, Icon } = ROLE_BADGES[role];
              return (
                // El administrador tiene cinco botones: en móviles estrechos su etiqueta no cabe junto a ellos
                <span className={`${role === 'admin' ? 'max-[379px]:hidden ' : ''}inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${className}`}>
                  <Icon size={10} strokeWidth={2.5} />
                  {label}
                </span>
              );
            })()}
          </div>

          <div className="flex items-center gap-0.5">
            {/* Finanzas, campana, PIN de precios y Ajustes: solo administrador */}
            {role === 'admin' && (
              <>
                <Link href="/finanzas" className={`${ICON_BUTTON} text-[19px] font-black leading-none`} aria-label="Finanzas">
                  $
                </Link>
                <NotificationBell />
                <PricePinGate />
                <Link href="/ajustes" className={ICON_BUTTON} aria-label="Ajustes">
                  <Settings size={19} />
                </Link>
              </>
            )}
            {role && (
              <>
                <button onClick={handleRefresh} disabled={isRefreshing} className={ICON_BUTTON} aria-label="Actualizar datos">
                  <RefreshCw size={18} className={isRefreshing ? 'animate-spin' : ''} />
                </button>
                <button onClick={handleLogout} className={ICON_BUTTON} aria-label="Cerrar sesión">
                  <LogOut size={18} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>
      {children}
      {employeeModuleOf(role) && <EmployeeGate role={role} />}
    </>
  );
}

