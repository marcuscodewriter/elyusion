import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // In dev, `/api/*` is proxied to the Elyusion server so you do not need CORS or VITE_API_URL locally.
  const apiTarget = env.DEV_API_PROXY || 'http://localhost:3004';

  return {
    plugins: [
      react(),
      // snarkjs / circomlibjs expect Buffer, process and a few node built-ins in the browser.
      nodePolyfills({
        protocolImports: true,
        globals: { Buffer: true, global: true, process: true },
        include: ['buffer', 'crypto', 'stream', 'util', 'events', 'string_decoder', 'path', 'assert', 'os', 'url'],
      }),
    ],
    define: { global: 'globalThis' },
    resolve: {
      dedupe: ['react', 'react-dom', 'wagmi', '@tanstack/react-query', 'viem'],
    },
    optimizeDeps: {
      include: ['buffer', 'wagmi', '@rainbow-me/rainbowkit', '@tanstack/react-query'],
    },
    server: {
      host: true,
      port: 3003,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
      },
    },
    build: {
      target: 'esnext',
      chunkSizeWarningLimit: 4000,
    },
  };
});
