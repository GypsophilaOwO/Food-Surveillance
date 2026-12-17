import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/zrender')) return 'zrender'
          if (/node_modules\/echarts\/lib\/(chart|component)\//.test(id)) return 'echarts-charts'
          if (id.includes('node_modules/echarts')) return 'echarts'
          if (id.includes('node_modules/react') || id.includes('node_modules/react-router-dom')) {
            return 'react-vendor'
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8088',
        changeOrigin: true,
      },
    },
  },
})
