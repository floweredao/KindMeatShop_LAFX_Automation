import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export function desktopConnectSource(development: boolean): string {
  return development
    ? "'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*"
    : "'none'"
}

const desktopViteConfig = defineConfig({
  base: "./",
  build: {
    emptyOutDir: true,
    outDir: "dist",
  },
  plugins: [
    react(),
    {
      name: "kindmeat-csp-connect-source",
      transformIndexHtml(html, context) {
        if (!html.includes("__KINDMEAT_CONNECT_SOURCE__")) {
          throw new Error("Renderer CSP connect-source placeholder is missing")
        }
        const transformed = html.replace(
          "__KINDMEAT_CONNECT_SOURCE__",
          desktopConnectSource(context.server !== undefined),
        )
        if (transformed.includes("__KINDMEAT_CONNECT_SOURCE__")) {
          throw new Error("Renderer CSP connect-source placeholder was not fully replaced")
        }
        return transformed
      },
    },
  ],
  root: import.meta.dirname,
})

// biome-ignore lint/style/noDefaultExport: Vite loads configuration from a default export.
export default desktopViteConfig
