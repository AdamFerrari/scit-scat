import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the React app talks to the API through this proxy, so the browser
    // only ever sees one origin (matching production, where the server serves the app).
    // changeOrigin: false keeps the browser's Host header, so the server's same-origin checks
    // (Origin must match Host) see what they would see in production.
    proxy: {
      '/healthz': { target: apiTarget, changeOrigin: false },
      '/api': { target: apiTarget, changeOrigin: false },
      '/auth': { target: apiTarget, changeOrigin: false },
      '/socket.io': { target: apiTarget, ws: true, changeOrigin: false },
    },
  },
});
