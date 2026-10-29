import { FilePlus2, Undo2 } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import type {
  DesktopTemplateCandidate,
  DesktopTemplateCandidateList,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"

const candidateReasons = {
  changed: "날짜·이력번호 말고 문구·그림이 바뀌었거나 칸을 넣고 뺀 라벨",
  new: "처음 등록한 뒤 새로 넣은 라벨",
} as const

type Feedback = { readonly message: string; readonly tone: "error" | "success" }
type Confirmation =
  | { readonly kind: "register"; readonly labels: readonly DesktopTemplateCandidate[] }
  | { readonly kind: "undo"; readonly relativePaths: readonly string[] }

function ConfirmDialog({
  confirmation,
  pending,
  onCancel,
  onConfirm,
}: {
  readonly confirmation: Confirmation
  readonly pending: boolean
  readonly onCancel: () => void
  readonly onConfirm: () => void
}) {
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    dialog.showModal()
    cancelRef.current?.focus()
  }, [])
  const register = confirmation.kind === "register"
  const paths = register
    ? confirmation.labels.map((label) => label.relativePath)
    : confirmation.relativePaths
  const added = register ? confirmation.labels.filter((label) => label.kind === "new").length : 0
  return (
    <dialog
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className="result-details-dialog"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id={titleId}>{register ? "새 기준으로 등록할까요?" : "마지막 등록을 되돌릴까요?"}</h2>
          <p id={descriptionId}>
            {register
              ? `새 라벨 ${added}개, 디자인을 바꾼 라벨 ${paths.length - added}개를 기준에 등록합니다. 등록 전 기준은 그대로 보관하고, 언제든 마지막 등록을 되돌릴 수 있습니다.`
              : `라벨 ${paths.length}개를 등록 전 기준으로 되돌립니다. 라벨 파일은 바꾸지 않으며, 이 라벨들은 다시 수정 제외됩니다.`}
          </p>
        </div>
      </header>
      <div className="result-details-content">
        <ul className="settings-list">
          {paths.map((path) => (
            <li className="settings-row" key={path}>
              <span className="settings-row-text">
                <strong className="settings-path">{path}</strong>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <footer className="dialog-actions">
        <button
          className="secondary-button"
          disabled={pending}
          onClick={onCancel}
          ref={cancelRef}
          type="button"
        >
          취소
        </button>
        <button
          aria-busy={pending}
          className="product-primary-button dialog-primary"
          disabled={pending}
          onClick={onConfirm}
          type="button"
        >
          {pending ? "처리 중입니다" : register ? "등록" : "되돌리기"}
        </button>
      </footer>
    </dialog>
  )
}

export function TemplateRegistrationSettings({
  api,
  disabled,
  labelFolder,
  onBusyChange,
}: {
  readonly api: KindMeatDesktopApi
  readonly disabled: boolean
  readonly labelFolder: string
  readonly onBusyChange: (busy: boolean) => void
}) {
  const headingId = useId()
  const [listing, setListing] = useState<DesktopTemplateCandidateList | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    if (api.listTemplateCandidates === undefined) return
    try {
      const next = await api.listTemplateCandidates()
      if (requestId.current !== id) return
      setListing(next)
      setSelected(
        new Set(next.kind === "ready" ? next.candidates.map((item) => item.relativePath) : []),
      )
    } catch {
      if (requestId.current === id)
        setListing({ kind: "unavailable", message: "등록할 라벨 목록을 불러오지 못했습니다." })
    }
  }, [api])

  useEffect(() => {
    setListing(null)
    setFeedback(null)
    if (labelFolder.trim() !== "") void load()
    return () => {
      requestId.current += 1
    }
  }, [labelFolder, load])

  async function confirm() {
    if (confirmation === null || pending) return
    setPending(true)
    onBusyChange(true)
    try {
      const result =
        confirmation.kind === "register"
          ? await api.registerTemplateLabels?.({
              labels: confirmation.labels.map(({ relativePath, sha256 }) => ({
                relativePath,
                sha256,
              })),
            })
          : await api.undoTemplateRegistration?.()
      if (result === undefined) return
      setFeedback({
        message: result.message,
        tone: result.kind === "blocked" ? "error" : "success",
      })
      setConfirmation(null)
      await load()
    } catch {
      setFeedback({
        message: "등록 결과를 확인하지 못했습니다. 목록을 다시 확인하세요.",
        tone: "error",
      })
      setConfirmation(null)
    } finally {
      setPending(false)
      onBusyChange(false)
    }
  }

  if (api.listTemplateCandidates === undefined || labelFolder.trim() === "") return null
  const candidates = listing?.kind === "ready" ? listing.candidates : []
  const chosen = candidates.filter((item) => selected.has(item.relativePath))
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <header className="settings-section-header">
        <h2 id={headingId}>새 라벨·디자인 변경 등록</h2>
        <p>
          새로 넣은 라벨은 다음 작업에서 저절로 기준에 등록하고 수정합니다. 여기서는 미리 등록하거나
          마지막 등록을 되돌릴 수 있습니다. 등록 전 기준은 그대로 보관합니다.
        </p>
      </header>
      {feedback === null ? null : (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      )}
      {listing?.kind === "unavailable" ? (
        <div className="settings-panel">
          <p className="settings-message">{listing.message}</p>
        </div>
      ) : (
        <div className="settings-panel">
          {listing === null ? (
            <p className="settings-message" role="status">
              등록할 라벨을 확인하고 있습니다.
            </p>
          ) : candidates.length === 0 ? (
            <p className="settings-message">등록할 새 라벨이나 디자인을 바꾼 라벨이 없습니다.</p>
          ) : (
            <ul className="settings-list" aria-label="기준에 등록할 라벨">
              {candidates.map((candidate) => (
                <li className="settings-row" key={candidate.relativePath}>
                  <FilePlus2 aria-hidden="true" className="settings-row-icon" />
                  <span className="settings-row-text">
                    <label>
                      <input
                        checked={selected.has(candidate.relativePath)}
                        disabled={disabled || pending}
                        onChange={(event) => {
                          const next = new Set(selected)
                          if (event.target.checked) next.add(candidate.relativePath)
                          else next.delete(candidate.relativePath)
                          setSelected(next)
                        }}
                        type="checkbox"
                      />{" "}
                      {candidate.relativePath}
                    </label>
                    <small>{candidateReasons[candidate.kind]}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {candidates.length === 0 ? null : (
            <div className="settings-row">
              <span className="settings-row-text">
                <small>선택한 라벨 {chosen.length}개</small>
              </span>
              <button
                className="secondary-button"
                disabled={disabled || pending || chosen.length === 0}
                onClick={() => {
                  setFeedback(null)
                  setConfirmation({ kind: "register", labels: chosen })
                }}
                type="button"
              >
                선택한 라벨 기준에 등록
              </button>
            </div>
          )}
          {listing?.kind === "ready" && listing.lastRegistration !== null ? (
            <div className="settings-row">
              <Undo2 aria-hidden="true" className="settings-row-icon" />
              <span className="settings-row-text">
                <strong>마지막 등록</strong>
                <small>
                  {new Date(listing.lastRegistration.registeredAt).toLocaleString("ko-KR")} · 라벨{" "}
                  {listing.lastRegistration.relativePaths.length}개
                </small>
              </span>
              <button
                className="secondary-button"
                disabled={disabled || pending || api.undoTemplateRegistration === undefined}
                onClick={() => {
                  if (listing.kind !== "ready" || listing.lastRegistration === null) return
                  setFeedback(null)
                  setConfirmation({
                    kind: "undo",
                    relativePaths: listing.lastRegistration.relativePaths,
                  })
                }}
                type="button"
              >
                마지막 등록 되돌리기
              </button>
            </div>
          ) : null}
        </div>
      )}
      {confirmation === null ? null : (
        <ConfirmDialog
          confirmation={confirmation}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => void confirm()}
          pending={pending}
        />
      )}
    </section>
  )
}
