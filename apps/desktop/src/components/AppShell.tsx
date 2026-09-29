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

const navigation = [
  { icon: Files, label: "전체 라벨 수정", view: "bulk" },
  { icon: FileText, label: "개별 라벨 수정", view: "individual" },
  { icon: Settings, label: "설정", view: "settings" },
] as const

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
      <aside className="command-bar nav-rail" aria-label="주요 메뉴">
        <div className="brand-lockup">
          <span className="brand-mark">
            <img alt="친절정육점 로고" src="./brand/kind-meat-shop-original-square.png" />
          </span>
          <span className="brand-name">
            <strong>친절정육점 라벨 관리 프로그램</strong>
            <small aria-hidden="true">Label Workbench</small>
          </span>
        </div>
        <nav className="nav-items">
          {navigation.map(({ icon: Icon, label, view }) => (
            <button
              className="nav-item"
              data-active={activeView === view}
              aria-current={activeView === view ? "page" : undefined}
              disabled={disabledViews.includes(view)}
              key={view}
              onClick={() => onNavigate?.(view)}
              type="button"
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="nav-bottom">
          {splitFolderAction === undefined ? null : (
            <div className="nav-split-folder-group">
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
            </div>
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
