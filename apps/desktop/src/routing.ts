export type RendererRoute =
  | { readonly kind: "showcase" }
  | { readonly kind: "product"; readonly scenario: "notices" | null }

export function resolveRendererRoute(
  pathname: string,
  search: string,
  desktopBridgeAvailable: boolean,
): RendererRoute {
  const parameters = new URLSearchParams(search)
  if (pathname.endsWith("/showcase") || parameters.get("showcase") === "1") {
    return { kind: "showcase" }
  }
  const scenario =
    !desktopBridgeAvailable && parameters.get("scenario") === "notices" ? "notices" : null
  return { kind: "product", scenario }
}
