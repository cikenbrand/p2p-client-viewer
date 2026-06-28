import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    proxy: {
      '/metered': {
        target: 'https://cikenbrand.metered.live',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/metered/, ''),
      },
    },
  },
})
