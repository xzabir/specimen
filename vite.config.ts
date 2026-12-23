import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Two builds share this config and one output directory:
//   vite build                 -> the studio page (index.html) into dist/
//   vite build --mode library  -> dist/specimen.js, added alongside it
// `npm run build` runs both, then emits declarations into dist/ too, so
// GitHub Pages serves the studio from the same dist/ the package entry
// points at. base './' keeps asset paths relative, which is what a
// project page under /specimen/ needs.
export default defineConfig(({ mode }) => {
  const library = mode === 'library';
  return {
    base: './',
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: library
      ? {
          emptyOutDir: false,
          sourcemap: true,
          lib: {
            entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
            formats: ['es'],
            fileName: () => 'specimen.js',
          },
          rollupOptions: {
            // three is only needed by the Three.js exporter and the
            // example; whoever uses those brings their own copy.
            external: ['three'],
          },
        }
      : {
          sourcemap: true,
        },
    test: {
      environment: 'node',
      globals: true,
      include: ['test/**/*.test.ts'],
    },
  };
});
