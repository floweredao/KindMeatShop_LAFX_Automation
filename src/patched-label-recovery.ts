import { readdir } from "node:fs/promises"
import { join } from "node:path"

export type PatchedLabelRecoveryResult =
  | { readonly ok: true }
  | {
      readonly error: { readonly kind: "recovery_failed"; readonly recoveryPath: string }
      readonly ok: false
    }

function sessionSuffix(name: string, prefix: string, suffix = ""): string | null {
  if (!name.startsWith(prefix) || !name.endsWith(suffix)) {
    return null
  }
  const value = name.slice(prefix.length, suffix.length === 0 ? undefined : -suffix.length)
  return /^[A-Za-z0-9_-]{1,64}$/u.test(value) ? value : null
}

export function isManagedTransientEntryName(name: string, directoryName: string): boolean {
  return (
    sessionSuffix(name, `.${directoryName}.previous.`) !== null ||
    sessionSuffix(name, `.${directoryName}.`, ".tmp") !== null
  )
}

export async function recoverInterruptedPatchedLabelOutput(
  outputRoot: string,
  directoryName: string,
): Promise<PatchedLabelRecoveryResult> {
  const entries = await readdir(outputRoot, { withFileTypes: true })
  const interruptedEntry = entries
    .map((entry) => entry.name)
    .filter((name) => isManagedTransientEntryName(name, directoryName))
    .sort((left, right) => left.localeCompare(right))
    .at(0)
  if (interruptedEntry !== undefined) {
    return {
      ok: false,
      error: { kind: "recovery_failed", recoveryPath: join(outputRoot, interruptedEntry) },
    }
  }
  return { ok: true }
}
