import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [vue()],
  // Dedicated images use relative chunk URLs so lazy imports stay on their pinned release.
  base: process.env.VITE_ASSET_BASE ?? '/',
  // Host and container users must not share generated dependency-cache files.
  cacheDir: fileURLToPath(
    new URL(`./node_modules/.vite-${process.getuid?.() ?? 'local'}`, import.meta.url),
  ),
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/.well-known': 'http://127.0.0.1:3000',
      '/mcp': 'http://127.0.0.1:3000',
      '/api': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
    },
  },
});
