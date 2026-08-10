import type { KindMeatDesktopApi } from "../electron/contracts.ts"

declare global {
  interface Window {
    readonly kindMeatDesktop?: KindMeatDesktopApi
  }
}
