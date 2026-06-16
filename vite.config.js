import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Relative base so the built bundle works from any path (S3 bucket root,
  // CloudFront, or a sub-folder) without rewriting asset URLs.
  base: './',
  plugins: [vue(), tailwindcss()],
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
  },
})
