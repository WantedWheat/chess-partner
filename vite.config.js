import { defineConfig } from 'vite';

// In development, Vite serves the app and forwards /api calls to the local server (server/index.js).
export default defineConfig({
  server: {
    port: 5173,
    // Lets GitHub Codespaces' forwarded address (…app.github.dev) open the dev server.
    allowedHosts: ['.app.github.dev'],
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  build: { outDir: 'dist', target: 'es2022' },
});
