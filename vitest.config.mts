import { defineConfig } from 'vitest/config';
import path from 'path';

// Pruebas automáticas (npm test). Solo cubren lógica que no necesita red ni base de datos: cálculos de dinero, permisos de la
// pasarela, sesiones y límites de intentos. Lo que habla con Supabase o Beds24 se simula dentro de cada prueba.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: path.resolve(import.meta.dirname, 'src') + '/' },
      // 'server-only' falla a propósito si se importa desde el navegador; en las pruebas (Node) no debe estorbar
      { find: /^server-only$/, replacement: path.resolve(import.meta.dirname, 'src/__tests__/stubs/server-only.ts') },
    ],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
