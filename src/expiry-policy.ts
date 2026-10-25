import { Temporal } from "@js-temporal/polyfill"
import type { PrintedDuration } from "./printed-duration.ts"

const MAXIMUM_EXPIRY_YEARS = 2
const MAXIMUM_EXPIRY_SAFETY_DAYS = 7
const REPLACEMENT_WINDOW_MONTHS = 3

export const EXPIRY_STATUS = {
  forbidden: "forbidden",
  normal: "normal",
  warning: "warning",
} as const

export const EXPIRY_REPLACEMENT_STATUS = {
  expired: "expired",
  none: "none",
  soon: "soon",
} as const

export type ExpiryStatus = (typeof EXPIRY_STATUS)[keyof typeof EXPIRY_STATUS]
export type ExpiryReplacementStatus =
  (typeof EXPIRY_REPLACEMENT_STATUS)[keyof typeof EXPIRY_REPLACEMENT_STATUS]

export type ExpiryRejectionReason = "manufacturing_before_slaughter" | null

/**
 * Where a printed period ends relative to the corresponding day after packaging. Store labels
 * use both: `day_before` counts packaging as day one (7 days -> +6), `same_day` does not (+7).
 */
export type PeriodEnd = "day_before" | "same_day"

export type ExpiryWindow = {
  readonly manufacturingDate: Temporal.PlainDate
  /** The label's own period end; labels whose dates show no rule use `day_before`. */
  readonly periodEnd?: PeriodEnd
  readonly printedDuration: PrintedDuration
  readonly slaughterStartDate: Temporal.PlainDate
}

export type ExpiryDecision = {
  readonly daysRemaining: number
  readonly maximumExpiry: Temporal.PlainDate
  readonly practicalExpiry: Temporal.PlainDate
  readonly rejectionReason: ExpiryRejectionReason
  readonly replacementStatus: ExpiryReplacementStatus
  readonly status: ExpiryStatus
  readonly writable: boolean
}

/**
 * Store labels end a month period the day before the corresponding calendar day
 * (05.13 + 6 months -> 11.12); without a corresponding day it ends on the month's last day.
 */
function monthPeriodEnd(start: Temporal.PlainDate, months: number): Temporal.PlainDate {
  const corresponding = start.add({ months }, { overflow: "constrain" })
  return corresponding.day === start.day ? corresponding.subtract({ days: 1 }) : corresponding
}

export function printedPeriodEnd(
  start: Temporal.PlainDate,
  duration: PrintedDuration,
  periodEnd: PeriodEnd,
): Temporal.PlainDate {
  if (duration.unit === "days")
    return start.add({ days: periodEnd === "day_before" ? duration.value - 1 : duration.value })
  return periodEnd === "day_before"
    ? monthPeriodEnd(start, duration.value)
    : start.add({ months: duration.value }, { overflow: "constrain" })
}

export function classifyExpiry(window: ExpiryWindow): ExpiryDecision {
  const practicalCandidate = printedPeriodEnd(
    window.manufacturingDate,
    window.printedDuration,
    window.periodEnd ?? "day_before",
  )
  const maximumExpiry = window.slaughterStartDate.add(
    { years: MAXIMUM_EXPIRY_YEARS },
    { overflow: "constrain" },
  )
  const maximumSafeExpiry = maximumExpiry.subtract({ days: MAXIMUM_EXPIRY_SAFETY_DAYS })
  const practicalExpiry =
    Temporal.PlainDate.compare(practicalCandidate, maximumSafeExpiry) <= 0
      ? practicalCandidate
      : maximumSafeExpiry
  // Days are counted to the last date a label may carry, so a positive count is still writable.
  const daysRemaining = window.manufacturingDate.until(maximumSafeExpiry, {
    largestUnit: "day",
  }).days
  const replacementDeadline = window.manufacturingDate.add(
    { months: REPLACEMENT_WINDOW_MONTHS },
    { overflow: "constrain" },
  )
  const replacementStatus =
    daysRemaining <= 0
      ? EXPIRY_REPLACEMENT_STATUS.expired
      : Temporal.PlainDate.compare(maximumExpiry, replacementDeadline) <= 0
        ? EXPIRY_REPLACEMENT_STATUS.soon
        : EXPIRY_REPLACEMENT_STATUS.none
  const rejectionReason =
    Temporal.PlainDate.compare(window.manufacturingDate, window.slaughterStartDate) < 0
      ? "manufacturing_before_slaughter"
      : null
  const writable =
    rejectionReason === null &&
    Temporal.PlainDate.compare(practicalExpiry, window.manufacturingDate) > 0
  const status = !writable
    ? EXPIRY_STATUS.forbidden
    : replacementStatus === EXPIRY_REPLACEMENT_STATUS.soon
      ? EXPIRY_STATUS.warning
      : EXPIRY_STATUS.normal

  return {
    daysRemaining,
    maximumExpiry,
    practicalExpiry,
    rejectionReason,
    replacementStatus,
    status,
    writable,
  }
}
