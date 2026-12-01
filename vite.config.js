import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react()],
  root: 'src/frontend',
  base: './',
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    host: 'localhost',
    // Same-origin API in dev, matching the production web build
    proxy: Object.fromEntries(
      ['/api', '/uploads', '/webhook'].map((p) => [p, process.env.BACKEND_URL || 'http://127.0.0.1:3001'])
    ),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/frontend'),
    },
  },
})
