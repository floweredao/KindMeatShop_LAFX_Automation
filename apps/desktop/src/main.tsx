import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { ProductApp } from "./ProductApp.tsx"
import { resolveRendererRoute } from "./routing.ts"
import { PrimitiveShowcase } from "./showcase/PrimitiveShowcase.tsx"
import "./styles/tokens.css"
import "./styles/base.css"
import "./styles/components.css"
import "./styles/responsive.css"
import "./styles/product.css"

if (import.meta.env.DEV && import.meta.env.VITE_DISABLE_REACT_DEVTOOLS !== "1") {
  void import("react-grab")
  void import("react-scan")
}

const rootElement = document.getElementById("root")
if (rootElement === null) {
  throw new Error("React root element is missing")
}

const requestedTheme = new URLSearchParams(window.location.search).get("theme")
if (requestedTheme === "light" || requestedTheme === "dark") {
  document.documentElement.setAttribute("data-theme", requestedTheme)
}

const route = resolveRendererRoute(
  window.location.pathname,
  window.location.search,
  window.kindMeatDesktop !== undefined,
)

createRoot(rootElement).render(
  <StrictMode>
    {route.kind === "showcase" ? (
      <PrimitiveShowcase />
    ) : route.scenario === "notices" ? (
      <ProductApp scenario="notices" />
    ) : (
      <ProductApp />
    )}
  </StrictMode>,
)
