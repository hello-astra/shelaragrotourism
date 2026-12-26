import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/worker.ts', 'src/vercel.ts', 'src/cli/create-admin.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  splitting: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ['@hms/shared'],
});
