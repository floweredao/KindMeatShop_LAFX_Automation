import { copyFile } from "node:fs/promises"
import { FuseV1Options, flipFuses } from "@electron/fuses"
import { packagedFuseConfiguration } from "./harden-electron-fuses.mjs"

const [sourcePath, destinationPath] = process.argv.slice(2)
if (sourcePath === undefined || destinationPath === undefined) {
  throw new Error("Usage: prepare-electron-smoke-runtime.mjs <source-exe> <destination-exe>")
}

await copyFile(sourcePath, destinationPath)
await flipFuses(destinationPath, {
  ...packagedFuseConfiguration,
  [FuseV1Options.RunAsNode]: true,
})
console.log(`Prepared isolated Electron smoke runtime: ${destinationPath}`)
