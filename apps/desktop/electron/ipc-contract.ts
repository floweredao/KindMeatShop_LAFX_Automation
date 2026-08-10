import { z } from "zod"
import type { DesktopValidationRequest } from "./contracts.ts"

const DesktopValidationRequestSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("bulk") }).strict(),
  z.object({ labelPath: z.string().trim().min(1), mode: z.literal("individual") }).strict(),
])

export function parseDesktopValidationRequest(value: unknown): DesktopValidationRequest | null {
  const parsed = DesktopValidationRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
