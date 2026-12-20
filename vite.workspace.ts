import {defineConfig} from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"

export default defineConfig({
  plugins:[react(),tailwind()],
  publicDir:false,
  build:{
    outDir:"custom_addons/mep_core/static/workspace",
    rollupOptions:{
      input:"src/workspace/main.tsx",
      output:{entryFileNames:"app.js",assetFileNames:"app.[ext]"}
    },
    cssCodeSplit:false
  }
})
