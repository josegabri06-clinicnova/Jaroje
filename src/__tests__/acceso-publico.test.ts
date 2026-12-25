import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const status = async (path: string) => (await proxy(new NextRequest(`https://jaroje.test${path}`))).status;

describe('qué se puede leer sin iniciar sesión', () => {
  it('el archivo para instalar la app', async () => {
    expect(await status('/manifest.json')).toBe(200);
  });

  it('pero ningún otro .json', async () => {
    expect(await status('/otro.json')).toBe(307);
    expect(await status('/api/reservas/manifest.json')).toBe(401);
  });
});
