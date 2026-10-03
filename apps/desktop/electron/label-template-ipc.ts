import { z } from "zod"
import type {
  DesktopTemplateCandidateList,
  DesktopTemplateRegistrationRequest,
  DesktopTemplateRegistrationResult,
} from "./contracts.ts"
import { parseRelativeLabelPath } from "./ipc-contract.ts"
import {
  ManagedLabelError,
  type ManagedLabelStore,
  managedBlocked,
} from "./managed-label-backups.ts"
import {
  listTemplateCandidates,
  registerTemplateLabels,
  undoTemplateRegistration,
} from "./managed-label-templates.ts"

const RegistrationRequestSchema = z.strictObject({
  labels: z
    .array(
      z.strictObject({
        relativePath: z
          .string()
          .max(1024)
          .refine((value) => parseRelativeLabelPath(value) === value),
        sha256: z.string().regex(/^[0-9a-f]{64}$/u),
      }),
    )
    .min(1)
    .max(512),
})

export function parseTemplateRegistrationRequest(
  value: unknown,
): DesktopTemplateRegistrationRequest | null {
  const parsed = RegistrationRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const friendlyReasons: Readonly<Record<string, string>> = {
  template_candidates_changed: "등록할 라벨 목록이 바뀌었습니다. 목록을 다시 확인한 뒤 등록하세요.",
  template_registration_missing: "되돌릴 등록이 없습니다.",
  previous_template_unavailable:
    "이전 기준 라벨을 찾을 수 없어 되돌리지 않았습니다. 앱 데이터 폴더를 확인하세요.",
}

function templateBlocked(error: unknown): DesktopTemplateRegistrationResult {
  if (error instanceof ManagedLabelError && friendlyReasons[error.reason] !== undefined)
    return { kind: "blocked", reason: error.reason, message: friendlyReasons[error.reason] ?? "" }
  return managedBlocked(error)
}

export async function listTemplateCandidateResult(
  store: ManagedLabelStore | null,
): Promise<DesktopTemplateCandidateList> {
  if (store === null)
    return {
      kind: "unavailable",
      message: "라벨 수정을 한 번 마친 뒤에 새 라벨과 바뀐 디자인을 확인할 수 있습니다.",
    }
  if (store.activeUnavailable === true)
    return { kind: "unavailable", message: "라벨 폴더를 찾을 수 없습니다. 설정을 확인하세요." }
  try {
    const last = store.ledger.getLatestTemplateVersion(store.workspaceId)
    return {
      kind: "ready",
      candidates: await listTemplateCandidates(store),
      lastRegistration:
        last === null || last.originalRoot !== store.templateRoot
          ? null
          : {
              registeredAt: last.createdAt,
              relativePaths: last.labels.map((label) => label.relativePath),
            },
    }
  } catch (error) {
    return { kind: "unavailable", message: templateBlocked(error).message }
  }
}

export async function registerTemplateResult(
  store: ManagedLabelStore,
  request: DesktopTemplateRegistrationRequest,
): Promise<DesktopTemplateRegistrationResult> {
  try {
    const registered = await registerTemplateLabels(store, request.labels)
    return {
      kind: "registered",
      relativePaths: registered.map((label) => label.relativePath),
      message: `라벨 ${registered.length}개를 기준에 등록했습니다. 다음 전체 수정부터 수정합니다.`,
    }
  } catch (error) {
    return templateBlocked(error)
  }
}

export async function undoTemplateResult(
  store: ManagedLabelStore,
): Promise<DesktopTemplateRegistrationResult> {
  try {
    const paths = await undoTemplateRegistration(store)
    return {
      kind: "undone",
      relativePaths: paths,
      message: `마지막 등록을 되돌렸습니다. 라벨 ${paths.length}개는 다시 수정 제외됩니다.`,
    }
  } catch (error) {
    return templateBlocked(error)
  }
}
