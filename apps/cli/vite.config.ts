import { defineConfig } from 'vite';

// One bundled file for Node: the workspace packages and the example recipes go inside it.
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    target: 'node20',
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'lens.mjs' } },
  },
  ssr: { noExternal: true },
});
