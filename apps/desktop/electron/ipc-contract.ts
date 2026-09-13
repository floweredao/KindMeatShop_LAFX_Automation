import path from "node:path"
import { z } from "zod"
import { parseHistoryNumber } from "../../../src/inventory-table.ts"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import type {
  DesktopHistoryReviewDecision,
  DesktopSourceConnectionRequest,
  DesktopValidationRequest,
} from "./contracts.ts"
import { isAllowedRendererNavigation } from "./security-policy.ts"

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
const SupportedHistoryNumberSchema = z
  .string()
  .trim()
  .refine((value) => parseHistoryNumber(value) !== null)
const HistoryCorrectionSchema = z.strictObject({
  historyNumber: SupportedHistoryNumberSchema,
  relativePath: RelativeLabelPathSchema,
})
const HistoryChoiceSchema = z
  .strictObject({
    candidateHistoryNumbers: z.array(SupportedHistoryNumberSchema).min(2).max(64),
    historyNumber: SupportedHistoryNumberSchema,
    productMappingKey: z.string().trim().min(1).max(600),
    relativePath: RelativeLabelPathSchema,
  })
  .check((context) => {
    const candidates = context.value.candidateHistoryNumbers
    if (
      new Set(candidates).size !== candidates.length ||
      !candidates.includes(context.value.historyNumber)
    ) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "History choice must belong to its unique candidate set",
      })
    }
  })
const HistoryChoicesSchema = z
  .array(HistoryChoiceSchema)
  .min(1)
  .max(maximumValidationLabelPaths)
  .check((context) => {
    const paths = context.value.map((choice) => choice.relativePath)
    if (new Set(paths).size !== paths.length) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "Duplicate history choice path",
      })
    }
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
    historyChoices: HistoryChoicesSchema.optional(),
    historyCorrection: HistoryCorrectionSchema.optional(),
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
    if (
      context.value.historyCorrection !== undefined &&
      !listedPaths.has(context.value.historyCorrection.relativePath)
    ) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "Corrected label path was not in the displayed list",
      })
    }
    if (context.value.historyChoices?.some((choice) => !listedPaths.has(choice.relativePath))) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "History choice path was not in the displayed list",
      })
    }
  })

const DesktopValidationRequestSchema = z.discriminatedUnion("mode", [
  BulkValidationRequestSchema,
  z.strictObject({
    historyChoices: HistoryChoicesSchema.optional(),
    historyCorrection: HistoryCorrectionSchema.optional(),
    labelPath: AbsolutePathSchema,
    mode: z.literal("individual"),
  }),
])

const ProvenanceReviewTokenSchema = z.strictObject({
  candidateHistories: z.strictObject({
    current: SupportedHistoryNumberSchema.nullable(),
    xlsx: SupportedHistoryNumberSchema.nullable(),
  }),
  currentContentSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  productMappingKey: z.string().trim().min(1).max(600),
  reason: z.enum(["adoption_scope_changed", "novel_external_conflict", "xlsx_mapping_changed"]),
  relativePath: RelativeLabelPathSchema,
  workspaceId: z.string().regex(/^[0-9a-f]{32}$/u),
})
const HistoryReviewDecisionSchema = z.strictObject({
  choice: z.enum(["current", "xlsx"]),
  token: ProvenanceReviewTokenSchema,
})
const HistoryReviewDecisionsSchema = z
  .array(HistoryReviewDecisionSchema)
  .min(1)
  .max(maximumValidationLabelPaths)
  .check((context) => {
    const keys = context.value.map(({ token }) =>
      JSON.stringify([token.relativePath, token.workspaceId, token.currentContentSha256]),
    )
    if (new Set(keys).size !== keys.length) {
      context.issues.push({
        code: "custom",
        input: context.value,
        message: "Duplicate provenance review token",
      })
    }
  })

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
  if (!parsed.success) return null
  const request = parsed.data
  const choices =
    request.historyChoices === undefined ? {} : { historyChoices: request.historyChoices }
  if (request.mode === "bulk") {
    const bulk = {
      excludedLabelPaths: request.excludedLabelPaths,
      listedLabelFolder: request.listedLabelFolder,
      listedLabelPaths: request.listedLabelPaths,
      mode: request.mode,
      ...choices,
    }
    return request.historyCorrection === undefined
      ? bulk
      : { ...bulk, historyCorrection: request.historyCorrection }
  }
  const individual = { labelPath: request.labelPath, mode: request.mode, ...choices }
  return request.historyCorrection === undefined
    ? individual
    : { ...individual, historyCorrection: request.historyCorrection }
}

export function parseHistoryReviewDecisions(
  value: unknown,
): readonly [DesktopHistoryReviewDecision, ...DesktopHistoryReviewDecision[]] | null {
  const parsed = HistoryReviewDecisionsSchema.safeParse(value)
  if (!parsed.success) return null
  const [first, ...remaining] = parsed.data
  return first === undefined ? null : [first, ...remaining]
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

export function createTrustedIpcHandler(
  registrar: Pick<Electron.IpcMain, "handle">,
  localRendererUrl: string,
  developmentUrl: string | null,
) {
  return <Argument>(channel: string, handler: (argument: Argument) => unknown): void => {
    registrar.handle(channel, (event, argument: Argument) => {
      const frameUrl = event.senderFrame?.url
      if (
        frameUrl === undefined ||
        !isAllowedRendererNavigation(frameUrl, localRendererUrl, developmentUrl)
      ) {
        throw new Error("Rejected IPC request from an untrusted renderer")
      }
      return handler(argument)
    })
  }
}
