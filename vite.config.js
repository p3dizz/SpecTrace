import { defineConfig } from 'vite';

export default defineConfig({
  base: '/SpecTrace/',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    host: true,
    port: 5173,
  },
});
