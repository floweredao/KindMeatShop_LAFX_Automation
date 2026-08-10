import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

const desktopVitestConfig = defineConfig({
  plugins: [react()],
  root: import.meta.dirname,
  test: {
    environment: "jsdom",
    include: ["tests/**/*.vitest.ts", "tests/**/*.vitest.tsx"],
    setupFiles: ["tests/setup.ts"],
  },
})

// biome-ignore lint/style/noDefaultExport: Vitest loads configuration from a default export.
export default desktopVitestConfig
