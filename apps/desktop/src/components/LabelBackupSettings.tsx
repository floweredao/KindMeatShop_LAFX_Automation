import { History } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import type {
  DesktopLabelBackup,
  DesktopLabelBackupList,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"
import { type BackupFeedback, LabelBackupRestoreDialog } from "./LabelBackupRestoreDialog.tsx"

export type LabelBackupSettingsProps = {
  readonly api: KindMeatDesktopApi
  readonly disabled: boolean
  readonly labelFolder: string
  readonly onBusyChange: (busy: boolean) => void
  readonly onRestored: () => Promise<void>
}

export function LabelBackupSettings({
  api,
  disabled,
  labelFolder,
  onBusyChange,
  onRestored,
}: LabelBackupSettingsProps) {
  const headingId = useId()
  const [listing, setListing] = useState<DesktopLabelBackupList | null>(null)
  const [selected, setSelected] = useState<DesktopLabelBackup | null>(null)
  const [relativePath, setRelativePath] = useState("")
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<BackupFeedback | null>(null)
  const requestId = useRef(0)
  const restoring = useRef(false)
  const invokerRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const dialogWasOpen = useRef(false)
  const load = useCallback(async () => {
    const id = ++requestId.current
    if (api.listLabelBackups === undefined) return undefined
    try {
      const next = await api.listLabelBackups()
      if (requestId.current !== id) return undefined
      setListing(next)
      return next
    } catch {
      if (requestId.current === id)
        setListing({ kind: "unavailable", message: "백업 목록을 불러오지 못했습니다." })
      return undefined
    }
  }, [api])

  useEffect(() => {
    setListing(null)
    setSelected(null)
    setFeedback(null)
    if (labelFolder.trim() !== "") void load()
    return () => {
      requestId.current += 1
    }
  }, [labelFolder, load])

  useEffect(() => {
    if (selected === null) {
      if (dialogWasOpen.current) {
        const target = invokerRef.current?.isConnected ? invokerRef.current : headingRef.current
        target?.focus()
        dialogWasOpen.current = false
      }
      return
    }
    dialogWasOpen.current = true
  }, [selected])

  async function restore() {
    if (
      restoring.current ||
      disabled ||
      selected === null ||
      listing?.kind !== "ready" ||
      api.restoreLabelBackup === undefined
    )
      return
    restoring.current = true
    setPending(true)
    onBusyChange(true)
    setFeedback(null)
    try {
      const result = await api.restoreLabelBackup({
        backupId: selected.backupId,
        expectedAuthorityRevision: listing.authorityRevision,
        scope: relativePath === "" ? { kind: "folder" } : { kind: "label", relativePath },
      })
      if (result.kind === "blocked") {
        setFeedback({ message: result.message, tone: "error" })
      } else {
        setFeedback({ message: result.message, tone: "success" })
        try {
          await onRestored()
        } catch {
          setFeedback({
            message: "복원은 완료됐지만 화면을 갱신하지 못했습니다. 앱을 다시 열어 확인하세요.",
            tone: "error",
          })
        }
      }
      await load()
      if (result.kind === "restored") setSelected(null)
    } catch {
      setFeedback({
        message:
          "복원 결과를 확인하지 못했습니다. 다시 실행하기 전에 앱에서 복구 상태를 확인하세요.",
        tone: "error",
      })
    } finally {
      restoring.current = false
      setPending(false)
      onBusyChange(false)
    }
  }

  if (api.listLabelBackups === undefined || labelFolder.trim() === "") return null
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <header className="settings-section-header">
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>
          자동 백업
        </h2>
        <p>
          라벨을 바꾸기 전에 파일과 이력 기록을 함께 보관합니다. 백업 폴더를 지정할 필요가 없습니다.
        </p>
      </header>
      {feedback === null || selected !== null ? null : (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      )}
      {listing?.kind === "unavailable" ? (
        <InlineAlert tone="error">{listing.message}</InlineAlert>
      ) : (
        <div className="settings-panel">
          {listing === null ? (
            <p className="settings-message" role="status">
              백업 목록을 불러오고 있습니다.
            </p>
          ) : null}
          {listing?.kind === "ready" && listing.backups.length === 0 ? (
            <p className="settings-message">
              아직 저장된 백업이 없습니다. 라벨을 수정하면 자동으로 보관합니다.
            </p>
          ) : null}
          {listing?.kind === "ready" && listing.backups.length > 0 ? (
            <ul className="settings-list">
              {listing.backups.map((backup) => (
                <li className="settings-row" key={backup.backupId}>
                  <History aria-hidden="true" className="settings-row-icon" />
                  <span className="settings-row-text">
                    <strong className="backup-time">
                      {new Date(backup.createdAt).toLocaleString("ko-KR")}
                    </strong>
                    <small>
                      {backup.reason === "restore"
                        ? "복원 전"
                        : backup.reason === "migration"
                          ? "라벨 폴더 전환 전"
                          : "라벨 수정 전"}{" "}
                      · 라벨 {backup.relativePaths.length}개
                    </small>
                  </span>
                  <button
                    className="secondary-button"
                    disabled={disabled || pending || api.restoreLabelBackup === undefined}
                    onClick={(event) => {
                      invokerRef.current = event.currentTarget
                      setRelativePath("")
                      setFeedback(null)
                      setPending(true)
                      void load().then((next) => {
                        setPending(false)
                        if (next?.kind !== "ready") return
                        const current = next.backups.find(
                          (item) => item.backupId === backup.backupId,
                        )
                        if (current === undefined)
                          setFeedback({
                            message: "백업 목록이 바뀌었습니다. 다시 선택하세요.",
                            tone: "error",
                          })
                        else setSelected(current)
                      })
                    }}
                    type="button"
                  >
                    복원 선택
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {selected === null ? null : (
        <LabelBackupRestoreDialog
          backup={selected}
          disabled={disabled}
          feedback={feedback}
          onCancel={() => setSelected(null)}
          onRestore={() => void restore()}
          onScopeChange={setRelativePath}
          pending={pending}
          relativePath={relativePath}
        />
      )}
    </section>
  )
}
