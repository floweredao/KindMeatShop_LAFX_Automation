import { ClipboardCheck, Settings } from "lucide-react"
import type { ReactNode } from "react"

type AppShellProps = {
  readonly activeView: "settings" | "validation"
  readonly children: ReactNode
  readonly disabledViews?: readonly ("settings" | "validation")[]
  readonly onNavigate?: (view: "settings" | "validation") => void
  readonly status?: "api_required" | "connected" | "settings_required"
}

const statusCopy = {
  api_required: { detail: "MeatWatch 설정 확인 필요", title: "프로그램 준비됨" },
  connected: { detail: "MeatWatch 연결됨", title: "검증 준비됨" },
  settings_required: { detail: "파일 위치 설정 필요", title: "설정 필요" },
} as const

export function AppShell({
  activeView,
  children,
  disabledViews = [],
  onNavigate,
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
            <strong>친절정육점</strong>
            <small>라벨 안전관리</small>
          </span>
        </div>
        <nav className="nav-items">
          <button
            className="nav-item"
            data-active={activeView === "validation"}
            aria-current={activeView === "validation" ? "page" : undefined}
            type="button"
            disabled={disabledViews.includes("validation")}
            onClick={() => onNavigate?.("validation")}
          >
            <ClipboardCheck aria-hidden="true" />
            <span>검증</span>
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
      </aside>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
