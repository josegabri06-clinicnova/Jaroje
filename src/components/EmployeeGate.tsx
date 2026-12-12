'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import EmployeeModal from '@/components/EmployeeModal';
import {
  EMPLOYEE_EVENT,
  employeeModuleOf,
  getActiveEmployee,
  getRole,
  logout,
  peekActiveEmployee,
  type Role,
} from '@/lib/auth';

/** Cada cuánto se mira, con la app abierta y sin tocar, si la firma ya caducó */
const CHECK_EVERY_MS = 60_000;
/** Como mucho una renovación por este intervalo mientras se usa la pantalla */
const TOUCH_EVERY_MS = 30_000;

/**
 * Pide el código de empleado nada más entrar, en cualquier pantalla, a Recepción, Limpieza y Mantenimiento.
 * La firma es para saber quién hizo cada cosa; el acceso lo sigue decidiendo el PIN del perfil y la cookie del servidor.
 */
export default function EmployeeGate({ role }: { role: Role }) {
  const moduleName = employeeModuleOf(role);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  // Abre si falta la firma y cierra si el perfil ya no es este. No cierra por haber firmado: eso lo hace el propio cuadro
  // al terminar su animación.
  const check = useCallback(() => {
    if (!moduleName || employeeModuleOf(getRole()) !== moduleName) setOpen(false);
    else if (!peekActiveEmployee(moduleName)) setOpen(true);
  }, [moduleName]);

  // Al entrar y en cada cambio de pantalla (diferido un instante: el estado no se cambia dentro del propio efecto)
  useEffect(() => {
    const now = setTimeout(check, 0);
    return () => clearTimeout(now);
  }, [check, pathname]);

  useEffect(() => {
    if (!moduleName) return;
    let lastTouch = 0;
    // Usar la pantalla mantiene viva la firma; la que ya caducó no revive (getActiveEmployee la borra)
    const touch = () => {
      if (Date.now() - lastTouch < TOUCH_EVERY_MS || employeeModuleOf(getRole()) !== moduleName) return;
      lastTouch = Date.now();
      if (!getActiveEmployee(moduleName)) setOpen(true);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    // Firmado desde otra pestaña: aquí se cierra
    const onStorage = () => {
      if (peekActiveEmployee(moduleName)) setOpen(false);
      else check();
    };
    const interval = setInterval(onVisible, CHECK_EVERY_MS);
    window.addEventListener(EMPLOYEE_EVENT, check);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener(EMPLOYEE_EVENT, check);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pointerdown', touch, true);
      window.removeEventListener('keydown', touch, true);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [moduleName, check]);

  if (!moduleName) return null;

  return (
    <EmployeeModal
      isOpen={open}
      module={moduleName}
      onClose={() => setOpen(false)}
      onExit={async () => {
        await logout();
        setOpen(false);
        router.replace('/login');
      }}
    />
  );
}
