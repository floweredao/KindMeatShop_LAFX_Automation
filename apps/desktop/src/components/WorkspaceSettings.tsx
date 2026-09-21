import { useId, useState } from "react"
import type {
  DesktopProductLinkPrompt,
  DesktopSnapshot,
  DesktopWorkspaceSnapshot,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { InlineAlert } from "./Feedback.tsx"

export function WorkspaceSettings({
  workspace,
  api,
  disabled,
  labelPaths = [],
  onSnapshot,
  onEditLink,
}: {
  readonly workspace: DesktopWorkspaceSnapshot | undefined
  readonly api: KindMeatDesktopApi
  readonly disabled: boolean
  readonly labelPaths?: readonly string[]
  readonly onSnapshot: (snapshot: DesktopSnapshot) => void
  readonly onEditLink: (mapping: DesktopProductLinkPrompt) => void
}) {
  const labelPickerId = useId()
  const [selectedPath, setSelectedPath] = useState("")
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
        message: "상품 연결을 변경하지 못했습니다. 라벨 폴더와 XLSX를 확인하세요.",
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
        <h2 id="workspace-settings-title">엑셀 상품 연결</h2>
        <p>
          이름이 다른 같은 상품을 연결할 때 사용합니다. 연결하지 않은 라벨은 기존 번호를 검증합니다.
        </p>
      </header>
      {feedback === null ? null : (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      )}
      {workspace.kind === "unavailable" ? (
        <p>{workspace.message}</p>
      ) : (
        <>
          <p>{formatDisplayPath(workspace.labelFolder)}</p>
          <label className="history-field" htmlFor={labelPickerId}>
            <span>연결할 라벨</span>
            <select
              id={labelPickerId}
              disabled={disabled || pending || labelPaths.length === 0}
              value={labelPaths.includes(selectedPath) ? selectedPath : ""}
              onChange={(event) => setSelectedPath(event.target.value)}
            >
              <option value="">라벨을 선택하세요</option>
              {labelPaths.map((relativePath) => (
                <option key={relativePath} value={relativePath}>
                  {relativePath}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary-button"
            type="button"
            disabled={
              disabled ||
              pending ||
              !labelPaths.includes(selectedPath) ||
              api.getProductLinkCandidates === undefined
            }
            onClick={() =>
              void action(async () => {
                if (api.getProductLinkCandidates !== undefined)
                  onEditLink(await api.getProductLinkCandidates(selectedPath))
              })
            }
          >
            엑셀 상품 연결
          </button>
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
              <p>
                이 연결은 자동 적용하지 않습니다. 위에서 라벨과 현재 XLSX 상품을 다시 연결하세요.
              </p>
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
        </>
      )}
    </section>
  )
}
