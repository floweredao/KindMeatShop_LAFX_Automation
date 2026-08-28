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

프로그램은 이 번호를 수입 REST로 보내지 않는다. 국내 번호의 자동 검증은 별도 가입·승인과
인증키가 필요한 MTrace 공식 오픈API 계약을 확보한 뒤 구현해야 한다.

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
- 국내 소·돼지·묶음번호: 수입 REST를 호출하지 않고 `unsupported_domestic_record`
- 응답코드 `-102` 또는 `-401`: `unknown_record`
- 타임아웃: `timeout`
- 네트워크 또는 5xx: `network_failure`
- JSON 손상, 성공코드 외 값, 요청·응답 이력번호 불일치, 잘못된 날짜, 시작일 이후의 종료일: `malformed_response`

`unknown_record`는 해당 라벨만 `MeatWatch 미등록`으로 결과 ledger에 기록하고 출력에서
제외한다. 나머지 실패는 검증 세션 전체를 라벨 출력 전에 중단한다.

정확한 `냉장` 경로의 라벨은 XLSX 상품 매칭에서 제외한다. LAFX에 기록된 기존
`이력번호` 또는 `이력번호(묶음번호)` 값을 직접 읽어 MeatWatch/MTrace를 조회하고,
조회가 성공한 파일만 기존 번호를 보존한 채 가공일과 냉장 6일 소비기한을 수정한다.
번호가 없거나 잘못됐으면 `invalid_history_number`, 미등록이면
`history_number_not_registered`, 조회 실패면 `history_lookup_failed`로 해당 파일을
출력에서 제외한다. 냉장이 아닌 라벨 중 XLSX 이력번호가 없거나 상품 매칭이 되지 않아
날짜만 수정하는 경우에도 같은 기존 라벨 이력번호 검증을 적용한다.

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
