import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  // Bundle our workspace TS package; keep npm dependencies external so they
  // resolve from node_modules (native/optional deps stay intact).
  noExternal: ['@assembly/shared'],
});
