import { Check, LoaderCircle, RefreshCw, X } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import type { DesktopLedgerLabelMap, KindMeatDesktopApi } from "../../electron/contracts.ts"
import { labelDisplayName } from "../label-exceptions.ts"
import { InlineAlert } from "./Feedback.tsx"

type ReadyMap = Extract<DesktopLedgerLabelMap, { readonly kind: "ready" }>
type Product = ReadyMap["products"][number]

const boxHeight = 36
const boxGap = 10

function productKey(product: Product): string {
  const { category, origin, productName } = product.identity
  return `${category}\u0000${productName}\u0000${origin}`
}

/** Curves from the product box's right edge to each label box, sized from the fixed row grid. */
function Connections({ count }: { readonly count: number }) {
  const height = count * boxHeight + (count - 1) * boxGap
  const middle = height / 2
  return (
    <svg
      aria-hidden="true"
      className="ledger-map-lines"
      height={height}
      preserveAspectRatio="none"
      style={{ blockSize: height }}
      viewBox={`0 0 100 ${height}`}
    >
      {Array.from(
        { length: count },
        (_, index) => index * (boxHeight + boxGap) + boxHeight / 2,
      ).map((y) => (
        <path
          d={`M0 ${middle} C50 ${middle} 50 ${y} 100 ${y}`}
          key={y}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

type LedgerLabelMapDialogProps = {
  readonly api: KindMeatDesktopApi
  readonly onClose: () => void
  readonly onLink: (relativePath: string) => void
}

export function LedgerLabelMapDialog({ api, onClose, onLink }: LedgerLabelMapDialogProps) {
  const titleId = useId()
  const categoryId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [map, setMap] = useState<DesktopLedgerLabelMap | null>(null)
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [category, setCategory] = useState("")
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  // Only the newest request may update the map; unmount also bumps it to drop late answers.
  const latestRequest = useRef(0)

  const reload = useCallback(() => {
    const load = api.getLedgerLabelMap
    if (load === undefined) {
      setMap({ kind: "unavailable", message: "데스크톱 앱에서만 연결을 볼 수 있어요." })
      return
    }
    latestRequest.current += 1
    const request = latestRequest.current
    setRefreshing(true)
    load()
      .then((next) => {
        if (latestRequest.current !== request) return
        setMap(next)
        setRefreshing(false)
      })
      .catch(() => {
        if (latestRequest.current !== request) return
        setMap({
          kind: "unavailable",
          message: "연결을 불러오지 못했어요. 새로고침을 눌러 다시 시도해 주세요.",
        })
        setRefreshing(false)
      })
  }, [api])

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog !== null && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal()
      else dialog.setAttribute("open", "")
    }
    reload()
    // Coming back from Excel focuses the app window: pick up the edited 관리대장.
    window.addEventListener("focus", reload)
    return () => {
      window.removeEventListener("focus", reload)
      latestRequest.current += 1
    }
  }, [reload])

  const ready = map?.kind === "ready" ? map : null
  const categories =
    ready === null ? [] : [...new Set(ready.products.map((p) => p.identity.category))]
  // A reload can drop the chosen 품목; fall back to all instead of an empty, unlabelled filter.
  const activeCategory = categories.includes(category) ? category : ""
  const inCategory = (product: Product) =>
    activeCategory === "" || product.identity.category === activeCategory
  const products = (ready?.products ?? []).filter(inCategory)
  const linked = products.filter((product) => product.relativePaths.length > 0)
  const missingProducts = products.filter((product) => product.relativePaths.length === 0)
  const unlinkedLabels = ready?.unlinkedLabels ?? []
  const linkedLabelCount = new Set(linked.flatMap((product) => product.relativePaths)).size
  const labelTotal = linkedLabelCount + unlinkedLabels.length

  return (
    <dialog
      aria-labelledby={titleId}
      className="result-details-dialog ledger-map-dialog"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      ref={dialogRef}
    >
      <header className="result-details-header ledger-map-header">
        <div>
          <h2 id={titleId}>관리대장 ↔ 라벨 연결</h2>
          <p>
            {activeCategory === "" ? "모든 품목" : activeCategory} · 줄을 누르면 연결이 강조돼요
          </p>
        </div>
        <button aria-busy={refreshing} className="secondary-button" onClick={reload} type="button">
          {refreshing ? (
            <LoaderCircle aria-hidden="true" className="spin" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          새로고침
        </button>
        <button className="secondary-button" onClick={onClose} type="button">
          닫기
        </button>
      </header>
      <div className="result-details-content">
        {map === null ? (
          <p role="status">연결을 불러오고 있어요.</p>
        ) : map.kind === "unavailable" ? (
          <InlineAlert tone="info">{map.message}</InlineAlert>
        ) : (
          <>
            {refreshing ? <p role="status">최신 관리대장으로 다시 불러오고 있어요.</p> : null}
            <div className="ledger-map-toolbar">
              <fieldset className="result-filter">
                <legend className="sr-only">보기</legend>
                <button
                  aria-pressed={!onlyMissing}
                  className="result-filter-chip"
                  onClick={() => setOnlyMissing(false)}
                  type="button"
                >
                  전체
                </button>
                <button
                  aria-pressed={onlyMissing}
                  className="result-filter-chip"
                  onClick={() => setOnlyMissing(true)}
                  type="button"
                >
                  연결 없음만 <strong>{missingProducts.length + unlinkedLabels.length}</strong>
                </button>
              </fieldset>
              {categories.length > 1 ? (
                <label className="ledger-map-category" htmlFor={categoryId}>
                  <span>품목</span>
                  <select
                    id={categoryId}
                    onChange={(event) => setCategory(event.target.value)}
                    value={activeCategory}
                  >
                    <option value="">전체</option>
                    {categories.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <p className="ledger-map-counts">
                <span>
                  <strong>{linkedLabelCount}</strong> /{labelTotal} 라벨 연결
                </span>
                <span>
                  <strong>{linked.length}</strong> /{products.length} 관리대장 줄
                </span>
              </p>
              <p className="ledger-map-legend">
                <span data-kind="linked">
                  <span aria-hidden="true" className="ledger-map-swatch" />
                  <Check aria-hidden="true" />
                  연결됨
                </span>
                <span data-kind="missing">
                  <span aria-hidden="true" className="ledger-map-swatch" />
                  <X aria-hidden="true" />
                  연결 없음
                </span>
              </p>
            </div>
            <div className="ledger-map" data-highlighting={highlighted !== null}>
              <div className="ledger-map-columns" aria-hidden="true">
                <span>관리대장 상품명</span>
                <span />
                <span>라벨 파일 이름</span>
              </div>
              <ul aria-label="관리대장 상품과 연결된 라벨" className="ledger-map-rows">
                {(onlyMissing ? [] : linked).map((product) => {
                  const key = productKey(product)
                  return (
                    <li className="ledger-map-row" data-highlighted={highlighted === key} key={key}>
                      <button
                        aria-pressed={highlighted === key}
                        className="ledger-map-box"
                        data-kind="linked"
                        onClick={() => setHighlighted(highlighted === key ? null : key)}
                        type="button"
                      >
                        <strong>{product.identity.productName}</strong>
                        <small>
                          <Check aria-hidden="true" />
                          라벨 {product.relativePaths.length}개 · {product.identity.origin}
                        </small>
                      </button>
                      <Connections count={product.relativePaths.length} />
                      <ul
                        aria-label={`${product.identity.productName}에 연결된 라벨`}
                        className="ledger-map-labels"
                      >
                        {product.relativePaths.map((relativePath) => (
                          <li className="ledger-map-box" data-kind="linked" key={relativePath}>
                            {labelDisplayName(relativePath)}
                          </li>
                        ))}
                      </ul>
                    </li>
                  )
                })}
                {missingProducts.map((product) => (
                  <li className="ledger-map-row" data-missing="product" key={productKey(product)}>
                    <span className="ledger-map-box" data-kind="missing">
                      <strong>{product.identity.productName}</strong>
                      <small>
                        <X aria-hidden="true" />
                        연결된 라벨 없음 · {product.identity.origin}
                      </small>
                    </span>
                  </li>
                ))}
                {unlinkedLabels.map((label) => (
                  <li className="ledger-map-row" data-missing="label" key={label.relativePath}>
                    <button
                      className="ledger-map-box"
                      data-kind="missing"
                      onClick={() => onLink(label.relativePath)}
                      type="button"
                    >
                      <strong>{labelDisplayName(label.relativePath)}</strong>
                      <small>
                        <X aria-hidden="true" />
                        {label.reason === "multiple_products"
                          ? "관리대장 상품이 여러 개 · 연결하기"
                          : "관리대장에 없음 · 연결하기"}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
              {onlyMissing && missingProducts.length + unlinkedLabels.length === 0 ? (
                <p className="result-ledger-empty">연결이 빠진 상품과 라벨이 없어요.</p>
              ) : null}
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}
