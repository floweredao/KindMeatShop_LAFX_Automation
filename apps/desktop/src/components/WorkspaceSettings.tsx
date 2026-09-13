import { useState } from "react"
import type {
  DesktopProductLinkPrompt,
  DesktopSnapshot,
  DesktopWorkspaceSnapshot,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"

export function WorkspaceSettings({
  workspace,
  api,
  disabled,
  onSnapshot,
  onEditLink,
}: {
  readonly workspace: DesktopWorkspaceSnapshot | undefined
  readonly api: KindMeatDesktopApi
  readonly disabled: boolean
  readonly onSnapshot: (snapshot: DesktopSnapshot) => void
  readonly onEditLink: (mapping: DesktopProductLinkPrompt) => void
}) {
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; tone: "error" | "success" } | null>(
    null,
  )
  async function action(operation: () => Promise<void>) {
    setPending(true)
    setFeedback(null)
    try {
      await operation()
    } catch {
      setFeedback({
        message: "작업공간 설정을 변경하지 못했습니다. 라벨 폴더와 XLSX를 확인하세요.",
        tone: "error",
      })
    } finally {
      setPending(false)
    }
  }
  if (workspace === undefined) return null
  return (
    <section className="settings-panel" aria-labelledby="workspace-settings-title">
      <header>
        <h2 id="workspace-settings-title">작업공간 · 상품 연결</h2>
        <p>예외 파일과 명시적 상품 연결은 이 작업공간에만 저장됩니다.</p>
      </header>
      {feedback === null ? null : (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      )}
      {workspace.kind === "unavailable" ? (
        <p>{workspace.message}</p>
      ) : (
        <>
          <p>
            작업공간 ID: <code>{workspace.workspaceId}</code>
          </p>
          <p>{workspace.labelFolder}</p>
          <h3>저장된 상품 연결</h3>
          {workspace.productLinks.length === 0 ? (
            <p>저장된 상품 연결이 없습니다.</p>
          ) : (
            <ul className="mapping-candidate-list">
              {workspace.productLinks.map((link) => (
                <li key={link.label.relativePath}>
                  <strong>{link.label.relativePath}</strong>
                  <p>
                    {link.target.category} · {link.target.productName} · {link.target.origin}
                  </p>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={disabled || pending || api.getProductLinkCandidates === undefined}
                    onClick={() =>
                      void action(async () => {
                        if (api.getProductLinkCandidates !== undefined)
                          onEditLink(await api.getProductLinkCandidates(link.label.relativePath))
                      })
                    }
                  >
                    연결 변경
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={disabled || pending || api.removeProductLink === undefined}
                    onClick={() =>
                      void action(async () => {
                        if (api.removeProductLink !== undefined)
                          onSnapshot(await api.removeProductLink(link.label.relativePath))
                      })
                    }
                  >
                    연결 해제
                  </button>
                </li>
              ))}
            </ul>
          )}
          {workspace.legacyMappings.length === 0 ? null : (
            <>
              <h3>이전 방식 연결 · 자동 적용 안 됨</h3>
              <p>이 연결은 재사용하지 않습니다. 검증 화면에서 현재 XLSX 상품을 다시 선택하세요.</p>
              <ul>
                {workspace.legacyMappings.map((mapping) => (
                  <li key={`${mapping.label.species}:${mapping.label.partName}`}>
                    <span>
                      {mapping.label.partName} → {mapping.target.productName} ·{" "}
                      {mapping.target.origin}
                    </span>
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={disabled || pending}
                      onClick={() =>
                        void action(async () => {
                          if (api.removeLegacyMapping !== undefined)
                            onSnapshot(await api.removeLegacyMapping(mapping.label))
                        })
                      }
                    >
                      이전 연결 삭제
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {workspace.migration.available && workspace.migration.previousWorkspace !== null ? (
            <>
              <h3>이전 작업공간 이력 이어가기</h3>
              <p>
                검증 후에만 작업공간 ID와 호환 이력을 유지합니다. 실패하면 기존 이력은 그대로
                남습니다.
              </p>
              <p>이전: {workspace.migration.previousWorkspace.labelFolder}</p>
              {(["relocation", "template_revision"] as const).map((mode) => (
                <button
                  className="secondary-button"
                  type="button"
                  key={mode}
                  disabled={disabled || pending}
                  onClick={() =>
                    void action(async () => {
                      if (
                        api.migrateWorkspace === undefined ||
                        workspace.migration.previousWorkspace === null
                      )
                        return
                      const result = await api.migrateWorkspace({
                        fromWorkspaceId: workspace.migration.previousWorkspace.workspaceId,
                        mode,
                      })
                      setFeedback({
                        message:
                          result.message +
                          (result.kind === "blocked" && result.relativePaths !== undefined
                            ? ` ${result.relativePaths.join(", ")}`
                            : ""),
                        tone: result.kind === "migrated" ? "success" : "error",
                      })
                      if (result.kind === "migrated") onSnapshot(await api.getSnapshot())
                    })
                  }
                >
                  {mode === "relocation" ? "동일 원본 이동 검증" : "수정된 템플릿 호환성 검증"}
                </button>
              ))}
            </>
          ) : null}
        </>
      )}
    </section>
  )
}
