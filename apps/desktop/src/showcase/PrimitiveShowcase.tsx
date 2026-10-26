import { useEffect, useRef, useState } from "react"
import { type ActionState, PrimaryActionButton } from "../components/ActionButton.tsx"
import { AppShell } from "../components/AppShell.tsx"
import { ExclusionLabelList } from "../components/ExclusionLabelList.tsx"
import {
  ConfirmDialogPreview,
  InlineAlert,
  ProgressSteps,
  ToastPreview,
} from "../components/Feedback.tsx"
import { FileResultList } from "../components/FileResultList.tsx"
import { FileSettingField } from "../components/FileSettingField.tsx"
import { IndividualLabelPicker } from "../components/IndividualLabelPicker.tsx"
import { NoticeList } from "../components/NoticeList.tsx"
import { ReadinessGroup, ReadinessStep } from "../components/Readiness.tsx"
import { ConnectionBanner, StatusBadge } from "../components/Status.tsx"
import { ValidationModeTabs } from "../components/ValidationModeTabs.tsx"

const expiredItems = [
  {
    historyNumber: "L0287-240508-0012",
    message: "한우 등심 (1+등급)(L0287-240508-0012), 최대 소비기한 2일 지남",
    partName: "한우 등심 (1+등급)",
    severity: "expired" as const,
  },
  {
    historyNumber: "L0287-240506-0008",
    message: "한우 채끝 (1등급)(L0287-240506-0008), 최대 소비기한 32일 남음",
    partName: "한우 채끝 (1등급)",
    severity: "warning" as const,
  },
] as const

function TransitionActionExample() {
  const [state, setState] = useState<ActionState>("idle")
  const nextOutcome = useRef<"error" | "success">("success")
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
      }
    },
    [],
  )

  const runTransition = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
    }
    setState("loading")
    timer.current = window.setTimeout(() => {
      const outcome = nextOutcome.current
      setState(outcome)
      nextOutcome.current = outcome === "success" ? "error" : "success"
      timer.current = null
    }, 480)
  }

  return (
    <div className="transition-action-example">
      <PrimaryActionButton state={state} onClick={runTransition} />
      <small>누를 때마다 로딩 후 성공과 오류 상태를 번갈아 확인합니다.</small>
    </div>
  )
}

export function PrimitiveShowcase() {
  const [showcaseEvent, setShowcaseEvent] = useState<string | null>(null)

  return (
    <AppShell
      activeView="bulk"
      disabledViews={["settings"]}
      onNavigate={() => setShowcaseEvent("현재 검증 화면이 선택되어 있습니다.")}
    >
      <div className="showcase-page">
        <header className="page-heading">
          <h1>프리미티브 쇼케이스</h1>
          <p className="page-description">
            실제 화면을 조립하기 전에 모든 상태와 긴 한국어 문장을 확인합니다.
          </p>
          {showcaseEvent === null ? null : (
            <p className="showcase-event" role="status" aria-live="polite">
              {showcaseEvent}
            </p>
          )}
        </header>

        <section className="showcase-section" aria-labelledby="actions-heading">
          <h2 id="actions-heading">주요 동작</h2>
          <div className="showcase-row">
            <TransitionActionExample />
            <PrimaryActionButton state="loading" />
            <PrimaryActionButton
              state="success"
              onClick={() => setShowcaseEvent("완료 결과 확인 요청을 확인했습니다.")}
            />
            <PrimaryActionButton
              state="error"
              onClick={() => setShowcaseEvent("검증 다시 시도 요청을 확인했습니다.")}
            />
            <div className="disabled-action-example">
              <PrimaryActionButton disabled />
              <small>MeatWatch API를 연결하면 이 버튼을 사용할 수 있습니다.</small>
            </div>
          </div>
        </section>

        <section className="showcase-section" aria-labelledby="mode-heading">
          <h2 id="mode-heading">수정 범위와 파일 내역</h2>
          <ValidationModeTabs
            mode="bulk"
            onChange={() => setShowcaseEvent("수정 범위를 선택했습니다.")}
          />
          <IndividualLabelPicker
            onChoose={() => setShowcaseEvent("개별 라벨 선택 요청을 확인했습니다.")}
            path=""
          />
          <IndividualLabelPicker
            onChoose={() => setShowcaseEvent("개별 라벨 다시 선택 요청을 확인했습니다.")}
            path="D:\\KindMeat\\Labels\\냉장\\한우등심500g.lafx"
          />
          <ExclusionLabelList
            excludedRelativePaths={["냉장/한우등심500g.lafx"]}
            onChoose={() => setShowcaseEvent("예외 파일 선택 창을 열었습니다.")}
            onRemove={() => setShowcaseEvent("예외 파일 선택을 해제했습니다.")}
            state={{
              kind: "loaded",
              labelFolder: "D:\\KindMeat\\Labels",
              relativePaths: ["냉장/한우등심500g.lafx", "돼지고기/수입삼겹살500g(구이용).lafx"],
            }}
          />
          <FileResultList
            failedFiles={[
              { relativePath: "돼지고기/항정살500g.lafx", reason: "editable_fields_not_unique" },
              { relativePath: "소고기/한우안심500g.lafx", reason: "label_not_registered" },
              { relativePath: "소고기/한우등심500g.lafx", reason: "label_not_registered" },
            ]}
            historySources={[
              { relativePath: "돼지고기/수입삼겹살500g(구이용).lafx", source: "xlsx" },
              { relativePath: "돼지고기/가브리살500g(구이용).lafx", source: "embedded" },
            ]}
            modifiedFiles={[
              "돼지고기/수입삼겹살500g(구이용).lafx",
              "돼지고기/가브리살500g(구이용).lafx",
            ]}
          />
        </section>

        <section className="showcase-section" aria-labelledby="badges-heading">
          <h2 id="badges-heading">상태 배지</h2>
          <div className="showcase-row">
            <StatusBadge tone="ready">준비됨</StatusBadge>
            <StatusBadge tone="blocked">연결 필요</StatusBadge>
            <StatusBadge tone="forbidden">금지</StatusBadge>
            <StatusBadge tone="warning">경고</StatusBadge>
            <StatusBadge tone="neutral">확인 중</StatusBadge>
            <StatusBadge tone="info">공식 조회</StatusBadge>
          </div>
          <div className="showcase-row showcase-label-row">
            <StatusBadge tone="ready">검증 완료</StatusBadge>
            <strong>한우 안심 500g</strong>
            <span className="showcase-chip-field">
              <small>이력번호</small>
              <code className="history-chip">002093745581</code>
            </span>
            <span className="showcase-chip-field">
              <small>도축일</small>
              <time className="history-chip" dateTime="2026-09-24">
                2026.09.24
              </time>
            </span>
          </div>
        </section>

        <section className="showcase-section" aria-labelledby="connection-heading">
          <h2 id="connection-heading">연결 상태</h2>
          <ConnectionBanner mode="unconfigured" source="meatwatch_import" />
          <ConnectionBanner mode="approval_pending" source="meatwatch_import" />
          <ConnectionBanner mode="contract_unverified" source="meatwatch_import" />
          <ConnectionBanner mode="unchecked" source="mtrace_domestic" />
          <ConnectionBanner mode="checking" source="mtrace_domestic" />
          <ConnectionBanner mode="connected" source="mtrace_domestic" />
        </section>

        <ReadinessGroup>
          <ReadinessStep
            kind="folder"
            label="라벨 폴더"
            detail="D:\\KindMeat\\Labels"
            state="selected"
          />
          <ReadinessStep
            kind="folder"
            label="라벨 폴더"
            detail="D:\\KindMeat\\Labels"
            state="ready"
          />
          <ReadinessStep
            kind="workbook"
            label="이력번호 XLSX"
            detail="수입축산물_이력번호.xlsx"
            state="ready"
          />
          <ReadinessStep
            kind="api"
            label="MeatWatch API"
            detail="승인된 연결 정보가 없습니다"
            state="required"
          />
          <ReadinessStep
            kind="workbook"
            label="이력번호 XLSX"
            detail="선택한 파일을 읽을 수 없습니다"
            state="invalid"
          />
        </ReadinessGroup>

        <section className="showcase-section" aria-labelledby="files-heading">
          <h2 id="files-heading">파일 선택</h2>
          <div className="file-field-grid">
            <FileSettingField
              kind="folder"
              label="라벨 폴더"
              path=""
              state="empty"
              onChoose={() => setShowcaseEvent("라벨 폴더 선택 요청을 확인했습니다.")}
            />
            <FileSettingField
              kind="folder"
              label="라벨 폴더"
              path="D:\\KindMeat\\Labels"
              state="selected"
              onChoose={() => setShowcaseEvent("라벨 폴더 다시 선택 요청을 확인했습니다.")}
            />
            <FileSettingField
              kind="workbook"
              label="이력번호 XLSX"
              path="수입축산물_이력번호.xlsx"
              state="changed"
              onChoose={() => setShowcaseEvent("XLSX 다시 선택 요청을 확인했습니다.")}
            />
            <FileSettingField
              kind="workbook"
              label="이력번호 XLSX"
              path="D:\\Old\\이력번호.xlsx"
              state="unreadable"
              onChoose={() =>
                setShowcaseEvent("읽을 수 없는 XLSX의 다시 선택 요청을 확인했습니다.")
              }
            />
            <FileSettingField
              kind="folder"
              label="출력 폴더"
              path="D:\\KindMeat\\Output"
              state="selected"
              onChoose={() => setShowcaseEvent("출력 폴더 다시 선택 요청을 확인했습니다.")}
            />
          </div>
        </section>

        <section className="showcase-section" aria-labelledby="feedback-heading">
          <h2 id="feedback-heading">알림과 진행 상태</h2>
          <div className="feedback-grid">
            <InlineAlert tone="info">원본 LAFX 파일은 읽기만 합니다.</InlineAlert>
            <InlineAlert tone="warning">경고 이력번호 1개를 확인하세요.</InlineAlert>
            <InlineAlert tone="error">XLSX 열 이름을 찾지 못했습니다.</InlineAlert>
            <InlineAlert tone="success">검증된 라벨 데이터가 준비되었습니다.</InlineAlert>
          </div>
          <ProgressSteps
            steps={[
              { label: "파일 확인", state: "complete" },
              { label: "이력번호 조회", state: "current" },
              { label: "소비기한 계산", state: "pending" },
              { label: "데이터 생성", state: "failed" },
            ]}
          />
        </section>

        <div className="notice-grid">
          <NoticeList
            title="바꿔야 할 이력번호"
            items={expiredItems}
            emptyMessage="바꿔야 할 이력번호가 없습니다"
          />
          <NoticeList title="바꿔야 할 이력번호" items={[]} emptyMessage="등록된 경고가 없습니다" />
          <NoticeList
            title="바꿔야 할 이력번호"
            items={[]}
            loading
            emptyMessage="등록된 경고가 없습니다"
          />
        </div>

        <section className="showcase-section" aria-labelledby="overlay-heading">
          <h2 id="overlay-heading">확인과 완료 피드백</h2>
          <div className="overlay-grid">
            <ConfirmDialogPreview />
            <div className="toast-stack">
              <ToastPreview tone="success" message="설정을 저장했습니다." />
              <ToastPreview tone="error" message="출력 파일을 만들지 못했습니다." />
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  )
}
