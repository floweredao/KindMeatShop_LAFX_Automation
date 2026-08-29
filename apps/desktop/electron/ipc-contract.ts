import path from "node:path"
import { z } from "zod"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import type { DesktopSourceConnectionRequest, DesktopValidationRequest } from "./contracts.ts"

const maximumIpcPathCharacters = 4096
const maximumRelativeLabelPathCharacters = 1024
const maximumValidationLabelPaths = 512
const AbsolutePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumIpcPathCharacters)
  .refine((value) => path.isAbsolute(value) || path.win32.isAbsolute(value))
const RelativeLabelPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumRelativeLabelPathCharacters)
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
const RelativeLabelPathsSchema = z
  .array(RelativeLabelPathSchema)
  .max(maximumValidationLabelPaths)
  .check((context) => {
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
    listedLabelFolder: AbsolutePathSchema,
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
    labelPath: AbsolutePathSchema,
    mode: z.literal("individual"),
  }),
])

const MeatWatchSystemIdSchema = z.string().trim().max(11)
const MtraceServiceKeySchema = z.string().trim().max(300)
const SourceConnectionRequestSchema = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("meatwatch_import"),
    systemId: MeatWatchSystemIdSchema,
  }),
  z.strictObject({
    serviceKey: MtraceServiceKeySchema,
    source: z.literal("mtrace_domestic"),
  }),
])
const ProductMappingBindingSchema = z.strictObject({
  label: z.strictObject({
    partName: z.string().trim().min(1).max(200),
    species: z.enum(["beef", "pork", "unknown"]),
  }),
  target: z.strictObject({
    category: z.string().trim().min(1).max(200),
    origin: z.string().trim().min(1).max(200),
    productName: z.string().trim().min(1).max(200),
  }),
})
const CompletionEntryIdSchema = z.uuid()

export function parseDesktopValidationRequest(value: unknown): DesktopValidationRequest | null {
  const parsed = DesktopValidationRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseMeatWatchSystemId(value: unknown): string | null {
  const parsed = MeatWatchSystemIdSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseSourceConnectionRequest(
  value: unknown,
): DesktopSourceConnectionRequest | null {
  const parsed = SourceConnectionRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseProductMappingBinding(value: unknown): ProductMappingBinding | null {
  const parsed = ProductMappingBindingSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseCompletionEntryId(value: unknown): string | null {
  const parsed = CompletionEntryIdSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
