import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const desktopViteConfig = defineConfig({
  base: "./",
  build: {
    emptyOutDir: true,
    outDir: "dist",
  },
  plugins: [react()],
  root: import.meta.dirname,
})

// biome-ignore lint/style/noDefaultExport: Vite loads configuration from a default export.
export default desktopViteConfig
