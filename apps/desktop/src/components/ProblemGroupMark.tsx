import { CircleHelp, FileWarning, Hash, RotateCw } from "lucide-react"
import type { ProblemGroup } from "../result-groups.ts"

const icons = {
  check_file: FileWarning,
  check_number: CircleHelp,
  new_number: Hash,
  retry_lookup: RotateCw,
} as const satisfies Record<ProblemGroup, unknown>

export function ProblemGroupMark({
  group,
  size = "large",
}: {
  readonly group: ProblemGroup
  readonly size?: "large" | "small"
}) {
  const Icon = icons[group]
  return (
    <span aria-hidden="true" className="problem-group-mark" data-group={group} data-size={size}>
      <Icon />
    </span>
  )
}
