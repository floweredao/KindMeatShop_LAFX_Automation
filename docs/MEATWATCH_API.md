# MeatWatch 공식 조회오픈서비스 계약

검증 기준일: 2026-07-30

## 1차 자료

- [MeatWatch 오픈서비스 이용안내](https://www.meatwatch.go.kr/cs/wsm/selectWsrvIntrcnHtml.do)
- [시스템 오픈서비스 표준가이드 ZIP](https://www.meatwatch.go.kr/download/wsm/MTWCHOpenServiceGuide.zip)
  - SHA-256: `02b5ebc94fd4f9eee0019a182e90efd5adacac767b2c75f28c0ebad412e293f4`
  - 문서 개정 이력: 버전 1.1, 2025-05-21
- [REST 포함 공식 샘플 ZIP](https://www.meatwatch.go.kr/download/wsm/MTWCHOpenApiSample_v2.0.zip)
  - SHA-256: `91edf63f729ffafa35f04b116f0990e9b11765d5dd0f319e832947b9d8a63f52`
- [오픈서비스 신청 절차](https://meatwatch.go.kr/cs/cmu/inf/selectBeginerCssIntro.do)
- [축산물이력제(MTrace) 오픈API 안내](https://mtrace.go.kr/api/apiGuide.do)

## 사용 계약

조회 인터페이스는 `IF-CS-001`이고, 공식 REST 샘플의 운영 호출 형식은 다음과 같다.

```text
GET https://www.meatwatch.go.kr/rest/selectDistbHistInfoWsrvDetail/{SYS_ID}/{DISTB_IDNTFC_NO}/list.do
```

프로그램은 도메인과 HTTPS 경로를 고정한다. 사용자 설정으로 호스트나 경로를 바꿀 수 없다. `SYS_ID`는 오픈서비스 신청 시 등록한 시스템 ID이며 공식 인터페이스 정의의 최대 길이인 11자를 적용한다.

이 REST 계약은 **수입축산물 전용**이다. MeatWatch 소비자 조회 화면은 국내 번호를 다음
MTrace 조회로 분기하지만, 이 화면 내부 endpoint는 외부 프로그램용 API 계약이 아니다.

- 12자리 `0...`: 국내 소
- 12자리 `1...`: 국내 돼지
- `L0...`·`LOT0...`: 국내 소 묶음번호
- `L1...`·`LOT1...`: 국내 돼지 묶음번호

프로그램은 이 번호를 수입 REST로 보내지 않고, 설정된 Mtrace 공식 오픈API로 직접
조회한다. 수입 번호는 MeatWatch만 사용하며 한 API의 미등록 응답을 다른 API로
재시도하지 않는다.

Mtrace 공식 서비스 URL은 공공데이터포털이 `http://data.ekape.or.kr/...`로만 제공한다.
HTTPS 공식 주소와 승인된 보안 중계 경로가 없음을 확인했으며, 프로젝트 소유자는 이
공식 HTTP 전송의 네트워크 도청·변조 위험을 인지하고도 현업 처리를 계속하도록
명시적으로 결정했다. 프로그램은 임의의 비공식 host나 범용 proxy로 우회하지 않는다.

필요한 응답 필드는 다음과 같다.

| 공식 필드 | 현재 JSON 필드 | 용도 |
| --- | --- | --- |
| `RETURN_CODE` | `returnCode` | `"0"`만 성공 |
| `DISTB_IDNTFC_NO` | `distbIdntfcNo` | 요청 이력번호와 정확히 일치해야 함 |
| `BUTCHFROM_DT` | `butchfromDt` | 최대 소비기한 계산의 도축 시작일 |
| `BUTCHTO_DT` | `butchtoDt` | 도축 기간 구조 검증 |

표준가이드는 날짜 필드를 8자로 정의하지만 현재 공식 REST 응답은 `YYYY-MM-DD`를 반환한다. 어댑터는 공식 문서형 `YYYYMMDD`와 현재 응답형 `YYYY-MM-DD`만 허용한다.

## 실패 폐쇄 규칙

- 시스템 ID 없음: `unconfigured`
- 시스템 ID가 11자를 초과함: `contract_unverified`
- HTTP 401·403·404: `approval_pending`
- 국내 소·돼지·묶음번호: MeatWatch를 호출하지 않고 Mtrace로 직접 분기
- Mtrace 인증키가 있더라도 공식 샘플 조회가 실패하면 해당 source는 준비되지 않은 것으로 처리
- 응답코드 `-102` 또는 `-401`: `unknown_record`
- 타임아웃: `timeout`
- 네트워크 또는 5xx: `network_failure`
- JSON 손상, 성공코드 외 값, 요청·응답 이력번호 불일치, 잘못된 날짜, 시작일 이후의 종료일: `malformed_response`

작업에 필요한 MeatWatch 또는 Mtrace 자체가 준비되지 않거나 조회 중 타임아웃·네트워크·
계약 오류가 발생하면 전체 작업을 출력 전에 중단한다. 준비 확인 후 특정 번호가
`unknown_record`로 확인된 경우에만 해당 파일을 제외하고 나머지를 계속 처리하며, 실패
결과에는 실제 조회 provider를 함께 기록한다.

모든 라벨은 XLSX 상품 매칭을 먼저 시도한다. 후보가 없거나 선택된 XLSX 행의 이력번호가
비어 있을 때만 LAFX의 `이력번호` 또는 `이력번호(묶음번호)`를 사용한다. 어떤 출처든
선택된 번호는 provider API 검증과 도축일 계산을 통과해야 한다.

- 냉장: `min(가공일 + 6일, 도축 시작일 + 2년 - 7일)`
- 일반: `min(가공일 + 6개월, 도축 시작일 + 2년 - 7일)`
- 가공일이 도축일보다 빠르면 수정 금지

## 실제 공개 샘플 확인

공식 샘플의 `SYS_ID=test2000`, 이력번호 `803003009023`을 2026-07-30에 운영·테스트 REST 주소에서 조회했다. 두 주소 모두 HTTP 200, `returnCode="0"`, `butchfromDt="2013-11-27"`을 반환했다.

제품 어댑터 자체의 재현 명령:

```bash
bun run qa:meatwatch:official
```

실제 매장 시스템 ID로 연결만 확인할 때는 값을 명령행 인자나 로그에 노출하지 않고 환경변수로 전달한다.

```bash
MEATWATCH_SYSTEM_ID='발급받은 시스템 ID' bun run qa:meatwatch:official
```

실제 매장 시스템 ID가 제공되기 전에는 공개 샘플 계약만 검증된 상태이며, 매장 데이터 조회 성공을 의미하지 않는다.

Mtrace 인증키의 실제 승인·응답 계약은 키를 로그나 명령행 인자에 남기지 않고 환경변수로
전달해 다음 명령으로 확인한다.

```bash
MTRACE_SERVICE_KEY='발급받은 일반 인증키' bun run qa:mtrace:official
```
