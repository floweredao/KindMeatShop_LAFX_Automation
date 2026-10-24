const usageDescriptors = new Set([
  "구이용",
  "수육용",
  "국거리용",
  "국거리",
  "불고기용",
  "찜용",
  "탕용",
  "찌개용",
  "볶음용",
  "샤브샤브용",
  "샤브용",
  "전골용",
  "장조림용",
  "스테이크용",
  "돈까스용",
  "돈가스용",
  "돈까스",
  "돈가스",
  "슬라이스",
  "슬라이스용",
  "다짐용",
  "덩어리용",
  "바베큐용",
  "불고기",
  "식당용",
  "육전용",
  "육포용",
  "제육용",
  "쪽갈비용",
  "큐브스테이크용",
  "통삼겹용",
  "숯불용",
  "에어프라이용",
  "에어프라이어용",
  "대패용",
])

/** Packaging names written before the cut name; they never identify the meat itself. */
const packagingPrefixes = new Set(["선물세트"])

export function isProductUsageDescriptor(value: string): boolean {
  return usageDescriptors.has(value.normalize("NFKC").trim())
}

/** Only bounded quantity/use annotations are disposable; identity qualifiers remain literal. */
export function stripProductAnnotations(value: string): string {
  let text = value.normalize("NFKC").trim()
  text = text.replace(/\(([^()]*)\)/gu, (whole: string, inner: string) =>
    isProductUsageDescriptor(inner) || /^\s*\d+(?:[.,]\d+)?\s*(?:kg|g)\s*$/iu.test(inner)
      ? " "
      : whole,
  )
  text = text.replace(/(?<![\d.,])\d+(?:[.,]\d+)?\s*(?:kg|g)(?=$|[\s()[\]])/giu, " ")
  text = text.replace(
    /(^|\s)([^\s()]+)(?=$|\s)/gu,
    (whole: string, prefix: string, word: string) =>
      isProductUsageDescriptor(word) ? prefix : whole,
  )
  text = text
    .trim()
    .replace(/^(\S+)\s+(?=\S)/u, (whole: string, word: string) =>
      packagingPrefixes.has(word) ? "" : whole,
    )
  return text.trim().replace(/\s+/gu, " ")
}

export function normalizedProductName(value: string): string {
  return stripProductAnnotations(value).replace(/\s+/gu, "").toLocaleLowerCase("ko-KR")
}

export function normalizedIdentityText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase("ko-KR")
}

const countryPattern =
  /오스트리아|오스트레일리아|뉴질랜드|네덜란드|아일랜드|대한민국|덴마크|스페인|멕시코|브라질|캐나다|우루과이|아르헨티나|파라과이|폴란드|프랑스|벨기에|헝가리|이탈리아|미국|호주|독일|칠레|영국|중국|일본|한국/gu

function origins(value: string): Set<string> {
  const text = normalizedIdentityText(value)
  const countries = [...text.matchAll(countryPattern)].map(([country]) =>
    country === "오스트레일리아" ? "호주" : /^(?:한국|대한민국)$/u.test(country) ? "국내" : country,
  )
  if (/국내|한우|한돈|육우/u.test(text) || /(?:^|[\s([])국산/u.test(value.normalize("NFKC")))
    countries.push("국내")
  return new Set(countries)
}

function declaredOrigins(value: string): Set<string> {
  return new Set(
    value.split(/[/,·]/u).flatMap((part) => {
      const known = origins(part)
      if (known.size > 0) return [...known]
      const text = normalizedIdentityText(part)
      return text === "" || /^(?:수입산?|외국산|미상|미표기|확인불가)$/u.test(text)
        ? []
        : [text.replace(/산$/u, "")]
    }),
  )
}

/** Absence of origin is not evidence of a country; known contradictions are never linkable. */
export function productOriginsCompatible(
  labelName: string,
  product: { readonly category: string; readonly productName: string; readonly origin: string },
  contentOrigin?: string,
): boolean {
  const labelOrigins = new Set([
    ...origins(labelName),
    ...(contentOrigin === undefined ? [] : declaredOrigins(contentOrigin)),
  ])
  const productText = `${product.origin} ${product.productName} ${product.category}`
  const productOrigins = new Set([...origins(productText), ...declaredOrigins(product.origin)])
  if (labelOrigins.size > 1 || productOrigins.size > 1) return false
  if (
    labelOrigins.size > 0 &&
    productOrigins.size > 0 &&
    ![...labelOrigins].some((origin) => productOrigins.has(origin))
  )
    return false
  if (labelOrigins.has("국내") && /수입/u.test(productText)) return false
  if (productOrigins.has("국내") && /수입/u.test(`${labelName} ${contentOrigin ?? ""}`))
    return false
  return true
}
