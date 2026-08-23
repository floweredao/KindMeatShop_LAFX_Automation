import { z } from "zod"
import type { DesktopValidationRequest } from "./contracts.ts"

const RelativeLabelPathSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    const segments = value.split("/")
    return (
      value.toLocaleLowerCase("en-US").endsWith(".lafx") &&
      !value.includes("\\") &&
      !value.startsWith("/") &&
      !/^[A-Za-z]:/u.test(value) &&
      segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
    )
  })
const RelativeLabelPathsSchema = z.array(RelativeLabelPathSchema).check((context) => {
  if (new Set(context.value).size !== context.value.length) {
    context.issues.push({
      code: "custom",
      input: context.value,
      message: "Duplicate excluded label path",
    })
  }
})
const BulkValidationRequestSchema = z
  .strictObject({
    excludedLabelPaths: RelativeLabelPathsSchema,
    listedLabelFolder: z.string().trim().min(1),
    listedLabelPaths: RelativeLabelPathsSchema,
    mode: z.literal("bulk"),
  })
  .check((context) => {
    const listedPaths = new Set(context.value.listedLabelPaths)
    if (context.value.excludedLabelPaths.some((path) => !listedPaths.has(path))) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "Excluded label path was not in the displayed list",
      })
    }
  })

const DesktopValidationRequestSchema = z.discriminatedUnion("mode", [
  BulkValidationRequestSchema,
  z.strictObject({
    labelPath: z.string().trim().min(1),
    mode: z.literal("individual"),
  }),
])

const MeatWatchSystemIdSchema = z.string().trim().max(11)

export function parseDesktopValidationRequest(value: unknown): DesktopValidationRequest | null {
  const parsed = DesktopValidationRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseMeatWatchSystemId(value: unknown): string | null {
  const parsed = MeatWatchSystemIdSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
