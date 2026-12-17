import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

const realRoot = fs.realpathSync(path.resolve(__dirname))

export default defineConfig({
  root: realRoot,
  base: './',
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      '@': path.resolve(realRoot, 'src'),
    },
  },
  server: {
    port: 5173,
  },
  build: {
    outDir: path.resolve(realRoot, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-query': ['@tanstack/react-query'],
          'vendor-charts': ['recharts'],
          'vendor-ui': ['lucide-react', 'clsx', 'tailwind-merge'],
          'vendor-emoji': ['emoji-picker-react'],
        },
      },
    },
  },
})
