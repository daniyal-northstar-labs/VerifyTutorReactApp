import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/auth': {
        target: 'https://api.siksha360.in/api/shiksha360-discovery',
        changeOrigin: true,
      },
    },
  },
})
