import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the React app talks to the API through this proxy, so the browser
    // only ever sees one origin (matching production, where the server serves the app).
    proxy: {
      '/healthz': apiTarget,
      '/api': apiTarget,
      '/auth': apiTarget,
      '/socket.io': { target: apiTarget, ws: true },
    },
  },
});
