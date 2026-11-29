import { defineConfig } from 'vite';

// BASE_PATH is set by the GitHub Pages workflow ("/chess-partner/"), since the site lives in a
// sub-folder there. Locally the app is served from "/".
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  server: {
    port: 5173,
    // Lets GitHub Codespaces' forwarded address (…app.github.dev) open the dev server.
    allowedHosts: ['.app.github.dev'],
  },
  build: { outDir: 'dist', target: 'es2022' },
});
