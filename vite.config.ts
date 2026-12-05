import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es', plugins: () => [] },
  optimizeDeps: {
    include: ['pdf-lib', 'pako', 'jszip', 'xlsx', 'fflate', 'marked', 'turndown', 'docx'],
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  build: {
    commonjsOptions: {
      include: [/node_modules/],
      transformMixedEsModules: true,
    },
  },
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
})
