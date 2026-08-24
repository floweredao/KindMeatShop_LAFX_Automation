import { Check, LoaderCircle, ShieldCheck, TriangleAlert } from "lucide-react"

export type ActionState = "error" | "idle" | "loading" | "success"

type PrimaryActionButtonProps = {
  readonly disabled?: boolean
  readonly onClick?: () => void
  readonly state?: ActionState
}

const actionCopy: Record<ActionState, string> = {
  error: "다시 시도",
  idle: "라벨 검증 및 수정",
  loading: "검증 중입니다",
  success: "검증을 마쳤습니다",
}

function ActionIcon({ state }: { readonly state: ActionState }) {
  if (state === "loading") {
    return <LoaderCircle className="spin" aria-hidden="true" />
  }
  if (state === "success") {
    return <Check aria-hidden="true" />
  }
  if (state === "error") {
    return <TriangleAlert aria-hidden="true" />
  }
  return <ShieldCheck aria-hidden="true" />
}

export function PrimaryActionButton({
  disabled = false,
  onClick,
  state = "idle",
}: PrimaryActionButtonProps) {
  const busy = state === "loading"
  const completed = state === "success"

  return (
    <button
      className="primary-action"
      type="button"
      disabled={disabled || busy}
      aria-disabled={completed || undefined}
      aria-busy={busy}
      data-state={state}
      onClick={completed ? undefined : onClick}
    >
      <span className="action-label">
        <ActionIcon state={state} />
        {actionCopy[state]}
      </span>
    </button>
  )
}
