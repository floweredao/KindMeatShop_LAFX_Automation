import { Columns2, Files, FileText, Settings } from "lucide-react"
import type { ReactNode } from "react"

export type AppView = "bulk" | "individual" | "settings"

type AppShellProps = {
  readonly activeView: AppView
  readonly children: ReactNode
  readonly disabledViews?: readonly AppView[]
  readonly onNavigate?: (view: AppView) => void
  readonly splitFolderAction?:
    | {
        readonly disabled: boolean
        readonly feedback: {
          readonly message: string
          readonly tone: "error" | "success"
        } | null
        readonly onOpen: () => void
        readonly opening: boolean
      }
    | undefined
  readonly status?: "api_required" | "connected" | "settings_required"
}

const statusCopy = {
  api_required: { detail: "MeatWatch 설정 확인 필요", title: "프로그램 준비됨" },
  connected: { detail: "수정 준비됨", title: "프로그램 준비됨" },
  settings_required: { detail: "파일 위치 설정 필요", title: "설정 필요" },
} as const

export function AppShell({
  activeView,
  children,
  disabledViews = [],
  onNavigate,
  splitFolderAction,
  status = "api_required",
}: AppShellProps) {
  const footerCopy = statusCopy[status]

  return (
    <div className="app-shell">
      <aside className="nav-rail" aria-label="주요 메뉴">
        <div className="brand-lockup">
          <span className="brand-mark">
            <img alt="친절정육점 로고" src="./brand/kind-meat-shop-original-square.png" />
          </span>
          <span>
            <strong>친절정육점 라벨 관리 프로그램</strong>
          </span>
        </div>
        <nav className="nav-items">
          <button
            className="nav-item"
            data-active={activeView === "bulk"}
            aria-current={activeView === "bulk" ? "page" : undefined}
            type="button"
            disabled={disabledViews.includes("bulk")}
            onClick={() => onNavigate?.("bulk")}
          >
            <Files aria-hidden="true" />
            <span>전체 라벨 수정</span>
          </button>
          <button
            className="nav-item"
            data-active={activeView === "individual"}
            aria-current={activeView === "individual" ? "page" : undefined}
            type="button"
            disabled={disabledViews.includes("individual")}
            onClick={() => onNavigate?.("individual")}
          >
            <FileText aria-hidden="true" />
            <span>개별 라벨 수정</span>
          </button>
          <button
            className="nav-item"
            data-active={activeView === "settings"}
            aria-current={activeView === "settings" ? "page" : undefined}
            type="button"
            disabled={disabledViews.includes("settings")}
            onClick={() => onNavigate?.("settings")}
          >
            <Settings aria-hidden="true" />
            <span>설정</span>
          </button>
        </nav>
        <div className="nav-bottom">
          {splitFolderAction === undefined ? null : (
            <>
              <button
                className="secondary-button split-folder-button nav-split-folder"
                disabled={splitFolderAction.disabled}
                onClick={splitFolderAction.onOpen}
                type="button"
              >
                <Columns2 aria-hidden="true" />
                <span>
                  {splitFolderAction.opening ? "폴더 여는 중" : "소고기·돼지고기 폴더 나란히 열기"}
                </span>
              </button>
              {splitFolderAction.feedback === null ? null : (
                <p
                  className="nav-split-folder-feedback"
                  data-tone={splitFolderAction.feedback.tone}
                  role="status"
                >
                  {splitFolderAction.feedback.message}
                </p>
              )}
            </>
          )}
          <div className="nav-footer" data-status={status}>
            <span className="connection-dot" aria-hidden="true" />
            <span>
              <strong>{footerCopy.title}</strong>
              <small>
                {status === "api_required" ? (
                  <>
                    MeatWatch 설정 <span className="semantic-nowrap">확인 필요</span>
                  </>
                ) : (
                  footerCopy.detail
                )}
              </small>
            </span>
          </div>
        </div>
      </aside>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
