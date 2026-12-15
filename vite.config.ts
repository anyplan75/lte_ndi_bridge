import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  root: path.join(__dirname, 'src/renderer'),
  base: './',
  build: {
    outDir: path.join(__dirname, 'out/renderer'),
    emptyOutDir: true,
    sourcemap: false,
    minify: 'esbuild',
    // 프로덕션 번들에서 console.* 제거
    esbuild: {
      drop: ['console', 'debugger'],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
