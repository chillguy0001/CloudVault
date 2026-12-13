import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { publicConfig } from './scripts/config.mjs'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __CLOUDVAULT__: JSON.stringify(publicConfig(loadEnv(mode, '.', '')))
  }
}))
