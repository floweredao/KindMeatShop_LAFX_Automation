import { readFile } from "node:fs/promises"

const rendererStyleLayers = [
  "tokens.css",
  "base.css",
  "primitives.css",
  "shell.css",
  "validation.css",
  "settings.css",
  "dialogs.css",
  "showcase.css",
] as const

export async function readRendererStyles(): Promise<string> {
  const layers = await Promise.all(
    rendererStyleLayers.map((layer) => readFile(`apps/desktop/src/styles/${layer}`, "utf8")),
  )
  return layers.join("\n")
}
