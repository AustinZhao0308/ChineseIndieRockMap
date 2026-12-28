import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        // Keep tree shaking, but share one icon module instead of shipping a
        // separate network request per shared glyph on first navigation.
        manualChunks(id) {
          if (id.includes("/node_modules/lucide-react/")) return "ui";
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    allowedHosts: ['indierockmap.top', 'www.indierockmap.top'],
  },
});
