import { CircleAlert, Clock3, Search } from "lucide-react"

export type NoticeItem = {
  readonly historyNumber: string
  readonly message: string
  readonly partName: string
  readonly severity: "expired" | "warning"
}

type NoticeListProps = {
  readonly emptyMessage: string
  readonly items: readonly NoticeItem[]
  readonly loading?: boolean
  readonly title: string
}

function NoticeMessage({ message }: { readonly message: string }) {
  const match = /^(.*?)(최대 소비기한 \d+일 (?:지남|남음))$/u.exec(message)
  if (match === null) {
    return message
  }
  return (
    <>
      {match[1]}
      <span className="semantic-nowrap">{match[2]}</span>
    </>
  )
}

export function NoticeList({ emptyMessage, items, loading = false, title }: NoticeListProps) {
  return (
    <section className="notice-list">
      <header className="notice-header">
        <span>
          <Clock3 aria-hidden="true" />
          <h2>{title}</h2>
        </span>
        <strong className="notice-count">
          {items.length}
          <span className="sr-only">개</span>
        </strong>
      </header>
      {loading ? (
        <div className="notice-empty" aria-live="polite">
          <Clock3 className="spin" aria-hidden="true" />
          <p>이력번호를 확인하고 있습니다</p>
        </div>
      ) : items.length === 0 ? (
        <div className="notice-empty">
          <Search aria-hidden="true" />
          <p>{emptyMessage}</p>
        </div>
      ) : (
        <ul>
          {items.map((item) => {
            const Icon = item.severity === "expired" ? CircleAlert : Clock3
            return (
              <li data-severity={item.severity} key={`${item.partName}-${item.historyNumber}`}>
                <div className="notice-row">
                  <Icon aria-hidden="true" />
                  <span className="notice-identity">
                    <strong>
                      <NoticeMessage message={item.message} />
                    </strong>
                    <code>{item.historyNumber}</code>
                  </span>
                  <span
                    className="notice-severity status-badge"
                    data-tone={item.severity === "expired" ? "forbidden" : "warning"}
                  >
                    {item.severity === "expired" ? "기한 지남" : "교체 필요"}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
