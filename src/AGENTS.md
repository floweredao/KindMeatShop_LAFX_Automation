# CORE ENGINE KNOWLEDGE BASE

## OVERVIEW

Strict TypeScript engine for XLSX ingestion, label matching, MeatWatch lookup, constrained
LAFX editing, source revalidation, and transactional publication. No Electron or React.

## WHERE TO LOOK

| Concern | Files |
|---------|-------|
| Workflow spine | `validation-session.ts` |
| Selection and patch planning | `validation-plan.ts`, `validation-data.ts` |
| Inventory input | `xlsx-reader.ts`, `inventory-table.ts` |
| Label discovery and matching | `label-inventory.ts`, `label-matching.ts` |
| Expiry rules | `expiry-policy.ts`, `label-processing-policy.ts` |
| LAFX structure and edits | `lafx-binary.ts`, `lafx-inspection.ts`, `lafx-editable-fields.ts`, `lafx-copy-editor.ts` |
| Post-edit verification | `lafx-byte-audit.ts`, `patched-label-preparation.ts` |
| Safe publication | `patched-label-output.ts`, `patched-label-path-safety.ts`, `patched-label-swap.ts`, `patched-label-recovery.ts` |
| Same-folder replacement | `managed-label-publication.ts`, `managed-label-journal.ts` |
| Public surface | `index.ts` |

## PIPELINE

`scanLabelFolder` → `selectValidationLabels` → read/hash workbook → match every label XLSX-first
→ resolve verified embedded/DB fallback and printed shelf life → lookup routed unique history numbers → classify expiry
→ build patches → re-hash workbook and rescan labels → prepare/audit copies → publish.

`runValidationSession` is the orchestration boundary. Keep parsing, policy, binary editing,
and filesystem transitions in their focused modules rather than extending that function
with lower-level details.

## CONVENTIONS

- `index.ts` is a deliberate API contract. Binary, recovery, swap, integrity, and planning
  helpers remain internal unless a real external consumer requires them.
- Expected outcomes use readonly discriminated unions: `ok` at service boundaries, `kind`
  for variants, `cause` when preserving a lower-layer failure.
- Session-fatal errors and per-file failures are different contracts. A bad individual
  label may enter `failedFiles`; an unsafe session state blocks publication.
- `Temporal.PlainDate` carries business dates. Formatting to strings happens at adapters.
- `Buffer` is confined to binary/filesystem work; public edit inputs accept `Uint8Array`.
- Zod parses path/session/API boundaries. Interior functions receive already-typed values.
- Preserve explicit `.ts` imports and named exports when adding modules.

## ANTI-PATTERNS

- Do not select the first matching label field, heading, or inventory row. Non-unique means
  a typed failure.
- Do not edit bytes outside the located text spans or weaken `auditLafxBytes`.
- Do not publish using the initial scan as freshness proof. Workbook SHA-256 and label
  inventory are checked again immediately before output.
- Do not bypass `canonicalizePotentialPath` or overlap checks with lexical path comparisons.
- Do not turn recovery artifacts into automatic cleanup. Their presence reports
  `recovery_failed` with the preserved path.
- Do not truncate or unlink-first a live label. Managed overwrite requires a sealed before/after
  manifest, durable preimages, target-volume staging, and a DB-decided commit or rollback.
  Preserve unselected files and any unknown third-state bytes. Keep real development sources
  and internal template baselines immutable; legacy separate-output publication stays isolated.
- Do not move MeatWatch response tolerance beyond the formats pinned in
  `docs/MEATWATCH_API.md`.
