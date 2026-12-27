import { defineConfig } from 'vitest/config';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true, // for LUNA's web inspector; ua-builder pack leaves maps out
    target: 'es2022',
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'AddOn', fileName: () => 'main.js', cssFileName: 'main' },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
