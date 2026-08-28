import { Temporal } from "@js-temporal/polyfill"

const MAXIMUM_EXPIRY_YEARS = 2
const COLD_PRACTICAL_EXPIRY_DAYS = 6
const STANDARD_PRACTICAL_EXPIRY_MONTHS = 6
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

export type ExpiryPolicy = "cold" | "standard"
export type ExpiryRejectionReason = "manufacturing_before_slaughter" | null

export type ExpiryWindow = {
  readonly manufacturingDate: Temporal.PlainDate
  readonly policy?: ExpiryPolicy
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

export function classifyExpiry(window: ExpiryWindow): ExpiryDecision {
  const practicalCandidate =
    window.policy === "cold"
      ? window.manufacturingDate.add({ days: COLD_PRACTICAL_EXPIRY_DAYS })
      : window.manufacturingDate.add(
          { months: STANDARD_PRACTICAL_EXPIRY_MONTHS },
          { overflow: "constrain" },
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
  const daysRemaining = window.manufacturingDate.until(maximumExpiry, {
    largestUnit: "day",
  }).days
  const replacementDeadline = window.manufacturingDate.add(
    { months: REPLACEMENT_WINDOW_MONTHS },
    { overflow: "constrain" },
  )
  const replacementStatus =
    daysRemaining < 0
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
