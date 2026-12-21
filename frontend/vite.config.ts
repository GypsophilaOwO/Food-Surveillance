import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: process.env.VITE_FOOD_PUBLIC === 'true' ? '/food/' : '/',
  plugins: [
    react(),
    {
      name: 'show-start-screen-before-css',
      apply: 'build',
      // Keep the entry stylesheet ahead of React rendering, but let the browser
      // paint the self-contained startup screen while the CSS is in transit.
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          const styles = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)
          if (!styles) return html
          for (const style of styles) html = html.replace(style, '')
          return html.replace('</body>', styles.join('\n') + '\n</body>')
        },
      },
    },
  ],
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
