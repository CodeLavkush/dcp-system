import process from 'node:process';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backendUrl = (env.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');
  const apiBasePath = (env.VITE_API_BASE_URL || '/api/v1').replace(/\/+$/, '') || '/api/v1';

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      proxy: {
        [apiBasePath]: {
          target: backendUrl,
          changeOrigin: true,
          secure: backendUrl.startsWith('https://'),
        },
      },
    },
  };
});