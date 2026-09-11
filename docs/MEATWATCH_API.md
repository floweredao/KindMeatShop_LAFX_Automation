# MeatWatch 및 Mtrace 공식 조회오픈서비스 계약

검증 기준일: 2026-09-11

## 1차 자료

- [MeatWatch 오픈서비스 이용안내](https://www.meatwatch.go.kr/cs/wsm/selectWsrvIntrcnHtml.do)
- [시스템 오픈서비스 표준가이드 ZIP](https://www.meatwatch.go.kr/download/wsm/MTWCHOpenServiceGuide.zip)
  - SHA-256: `02b5ebc94fd4f9eee0019a182e90efd5adacac767b2c75f28c0ebad412e293f4`
  - 문서 개정 이력: 버전 1.1, 2025-05-21
- [REST 포함 공식 샘플 ZIP](https://www.meatwatch.go.kr/download/wsm/MTWCHOpenApiSample_v2.0.zip)
  - SHA-256: `91edf63f729ffafa35f04b116f0990e9b11765d5dd0f319e832947b9d8a63f52`
- [오픈서비스 신청 절차](https://meatwatch.go.kr/cs/cmu/inf/selectBeginerCssIntro.do)
- [축산물이력제(MTrace) 오픈API 안내](https://mtrace.go.kr/api/apiGuide.do)
- [축산물품질평가원 축산물통합이력정보 OpenAPI](https://www.data.go.kr/data/15058923/openapi.do)
- [축산물이력제 공개 이력조회](https://www.mtrace.go.kr/mtracesearch/mtraceSearchKr.do)

## 사용 계약

조회 인터페이스는 `IF-CS-001`이고, 공식 REST 샘플의 운영 호출 형식은 다음과 같다.

```text
GET https://www.meatwatch.go.kr/rest/selectDistbHistInfoWsrvDetail/{SYS_ID}/{DISTB_IDNTFC_NO}/list.do
```

프로그램은 도메인과 HTTPS 경로를 고정한다. 사용자 설정으로 호스트나 경로를 바꿀 수 없다. `SYS_ID`는 오픈서비스 신청 시 등록한 시스템 ID이며 공식 인터페이스 정의의 최대 길이인 11자를 적용한다.

이 REST 계약은 **수입축산물 전용**이다. 국내 번호는 공공데이터포털에서
`축산물품질평가원_축산물통합이력정보` OpenAPI 활용 신청 후 받은 일반 인증키를 사용하는
별도 조회로 분리한다.

- 12자리 `0...`: 국내 소
- 12자리 `1...`: 국내 돼지
- `L0...`·`LOT0...`: 국내 소 묶음번호
- `L1...`·`LOT1...`: 국내 돼지 묶음번호

프로그램은 이 번호를 수입 REST로 보내지 않고 다음 Mtrace OpenAPI만 사용한다.

```text
GET http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch
Accept: application/xml
Query: serviceKey={MTRACE_SERVICE_KEY}&traceNo={이력번호}&optionNo={3|9}
```

공공데이터포털의 `축산물품질평가원_축산물통합이력정보` OpenAPI 활용 신청 후 받은
일반 인증키를 설정에 입력한다. 이 API의 공식 요청변수 명세도 `serviceKey`를
`공공데이터포털에서 받은 인증키`로 정의한다. Mtrace 사이트의 `오픈서비스 인증키 받기`
화면에서 발급하는 API-KEY는 `api.mtrace.go.kr` 유통 신고 연계용이므로 이 조회 URL에서
사용할 수 없다. 입력값은 password 필드로 가리고 Electron main의 transactional 설정
파일에만 저장한다. Windows에서는 앱 사용자 데이터 폴더의 사용자 ACL을 따르며,
renderer 로그, QA 결과, 오류 메시지에는 값을 쓰지 않는다.

| 번호 종류 | `optionNo` | 필수 응답 |
| --- | --- | --- |
| 12자리 `0...` 소 개체 | `3` | 동일한 `cattleNo`, `butcheryYmd` |
| 12자리 `1...` 돼지 이력 | `3` | 동일한 `pigNo`, `butcheryYmd` |
| `L0...`·`LOT0...` 소 묶음 | `9` | 소 `cattleNo` 구성과 동일한 `lotNo` 또는 아래 축종·조회 유형 |
| `L1...`·`LOT1...` 돼지 묶음 | `9` | 돼지 `pigNo` 구성과 동일한 `lotNo` 또는 아래 축종·조회 유형 |

개체 응답은 `resultCode=00`과 유효한 `YYYYMMDD` 형식 `butcheryYmd`를 요구한다.
축종별 식별번호가 응답에 있으면 요청 번호와 정확히 일치해야 한다. 공식 `optionNo=3`
응답처럼 식별번호를 생략하면 `infoType=3`과 요청 축종에 맞는
`traceNoType=CATTLE|CATTLE_NO` 또는 `PIG|PIG_NO`가 각각 정확히 하나 있어야 한다.
묶음 응답은 `resultCode=00`과 한 축종의 중복 없는 구성 이력번호 1개 이상 100개 이하를
요구한다. 각 항목의 `lotNo`가 있으면 요청 묶음번호와 일치해야 한다. `lotNo`가 생략된
공식 응답은 `infoType=9`와 요청 축종에 맞는 `traceNoType=CATTLE|LOT_NO` 또는
`PIG|LOT_NO`가 각각 정확히 하나일 때만 허용한다. 빈 값이나 상충하는 묶음번호를
축종 정보로 대신 통과시키지 않는다. 모든 구성 번호를 `optionNo=3` 도축 정보로 다시 검증한 뒤
소비기한에는 **가장 이른 도축일**을 사용한다. 최신 후보 비교를 위해 묶음 구성 전체의
가장 늦은 도축일도 기간 종료일로 보존한다.
구성 번호 하나라도 조회·식별·날짜 검증에 실패하면 묶음 전체를 실패 처리한다.
Mtrace 게이트웨이는 한 번호의 전체 조회를 50초 안에 끝내며, 각 HTTP 요청은 남은 시간과
10초 중 짧은 쪽에서 취소한다. 상위 검증 세션의 60초 제한 뒤에 요청이 남지 않게 한다.

공식 data.go.kr 상세 명세가 게시한 서비스 URL은 HTTP만 제공한다. 프로젝트 소유자는
네트워크 도청·변조 위험을 인지하고 이 공식 HTTP 계약을 사용하도록 명시적으로 결정했다.
프로그램은 host나 경로를 설정으로 바꾸거나 비공식 proxy로 우회하지 않는다. 공개 이력조회
HTML은 도축일 교차 확인에만 사용할 수 있고 제품 데이터 연동에는 사용하지 않는다.
XML은 1MiB 응답 한도 안에서 DTD·ENTITY, 중복·상충 식별번호, 잘못된 날짜, 중복 묶음 구성,
소·돼지가 섞인 구성을 모두 거부한다.

MeatWatch 수입 응답에 필요한 필드는 다음과 같다.

| 공식 필드 | 현재 JSON 필드 | 용도 |
| --- | --- | --- |
| `RETURN_CODE` | `returnCode` | `"0"`만 성공 |
| `DISTB_IDNTFC_NO` | `distbIdntfcNo` | 요청 이력번호와 정확히 일치해야 함 |
| `BUTCHFROM_DT` | `butchfromDt` | 최대 소비기한 계산의 도축 시작일 |
| `BUTCHTO_DT` | `butchtoDt` | 도축 기간 구조 검증 |

표준가이드는 날짜 필드를 8자로 정의하지만 현재 공식 REST 응답은 `YYYY-MM-DD`를 반환한다. 어댑터는 공식 문서형 `YYYYMMDD`와 현재 응답형 `YYYY-MM-DD`만 허용한다.

## 실패 폐쇄 규칙

- MeatWatch 시스템 ID 없음: `unconfigured`
- MeatWatch 시스템 ID가 11자를 초과함: `contract_unverified`
- MeatWatch HTTP 401·403·404: `approval_pending`
- 국내 소·돼지·묶음번호: MeatWatch를 호출하지 않고 Mtrace로 직접 분기
- 공공데이터포털 인증키 없음: `unconfigured`
- 화면에서 복사한 인코딩 인증키가 300자를 초과하거나 디코딩한 서비스키가 공식
  100자 한도를 초과함: `contract_unverified`
- Mtrace HTTP 401·403·404, 표준 인증 오류, 또는 운영 응답
  `resultCode=99 / 등록되지 않은 서비스키`: `approval_pending`
- Mtrace 공식 샘플의 `optionNo=3` 조회가 실패하면 해당 source는 준비되지 않은 것으로 처리
- Mtrace `resultCode=03` 또는 `totalCount=0`: `unknown_record`
- 지원하지 않는 축종·번호 종류: `unsupported_domestic_record`
- 묶음 구성번호 누락·과다, 구성번호 조회 실패: 묶음 전체 실패
- 타임아웃: `timeout`
- 네트워크 또는 5xx: `network_failure`
- XML 손상, DTD·ENTITY, 성공코드 외 값, 요청·응답 이력번호 불일치, 잘못된 날짜:
  `malformed_response`

작업에 필요한 MeatWatch 또는 Mtrace 자체가 준비되지 않거나 조회 중 타임아웃·네트워크·
계약 오류가 발생하면 전체 작업을 출력 전에 중단한다. 준비 확인 후 특정 번호가
`unknown_record`로 확인된 경우에만 해당 파일을 제외하고 나머지를 계속 처리하며, 실패
결과에는 실제 조회 provider를 함께 기록한다.

데스크톱은 개별 선택·예외 파일 목록을 먼저 검증한 뒤 선택된 라벨만 XLSX에 매칭한다.
선택 밖의 상품 후보 충돌·이력번호·API는 조회나 채택 판단에 참여하지 않는다. 전부 제외하면
XLSX 매칭과 API 조회를 생략한다. 원본 폴더 전체의 파일 구성·해시와 비허용 바이트 변경
검사는 선택 범위와 무관하게 유지하며, 조회 중 선택 밖 원본이 변경되어도 출력을 차단한다.
기존 검토 토큰을 재검증할 때에도 해당 라벨의 조회 범위만 사용한다.

축종은 라벨의 제품 표시와 국내 개체·묶음번호의 소·돼지 구분을 먼저 대조한다.
내용에서 축종을 확인할 수 없을 때만 기존 폴더 규칙을 사용하며, 제품 표시와 번호의
축종이 상충하면 선택된 작업을 조회 전에 차단한다. 원산지에 따른 후보 필터를 새로
추가하지 않고 기존 별칭·원산지 연결 규칙을 유지한다.
XLSX·DB·정정 입력의 국내 번호도 같은 축종 대조를 거친다. 기존 원장에 저장한
XLSX 미연결 라벨의 식별값은 보존하며, 축종 판정 보강만으로 채택 기록을 초기화하지 않는다.

선택된 같은 라벨·상품에 속한 XLSX, LAFX 내부번호,
DB 채택 번호와 앱 정정 입력을 중복 없이 조회한다. 후보의 도축 시작일이 다른 모든
후보의 도축 종료일(종료일이 없으면 시작일)보다 뒤일 때만 최신 번호로 자동 채택한다.
동률·기간 겹침 때문에 최신 후보를 하나로 정할 수 없으면 작업을 중단하고 기존 DB 기준을
유지한다. 조회 실패나 상품·라벨 구조의 불일치도 자동 선택으로 우회하지 않는다.

실제 게시에 성공한 파일의 채택 번호와 기간만 원장에 확정한다. XLSX가 DB 번호와
같아지더라도 이 기록을 없애지 않아, 개별·제외 작업과 앱 재시작 뒤에도 이전 후보로
되돌아가지 않는다. 부분 출력과 출력 없는 작업은 선택 밖 라벨의 기존 이력 기준을
보존하며, 한 번도 선택하지 않은 라벨에 새 이력 기준을 임의 생성하지 않는다.
도축 기간 비교는 번호 선택에만 사용하며 소비기한은 계속 선택한
번호의 가장 이른 도축일로 계산한다. 영속 원장이 없는 코어 API 직접 호출은 데스크톱의
작업 간 DB 보호를 제공하지 않는다.

- 냉장: `min(가공일 + 6일, 도축 시작일 + 2년 - 7일)`
- 일반: `min(가공일 + 6개월, 도축 시작일 + 2년 - 7일)`
- 가공일이 도축일보다 빠르면 수정 금지

## 실제 계약 확인

공식 샘플의 `SYS_ID=test2000`, 이력번호 `803003009023`을 2026-07-30에 운영·테스트 REST 주소에서 조회했다. 두 주소 모두 HTTP 200, `returnCode="0"`, `butchfromDt="2013-11-27"`을 반환했다.

Mtrace 공개 화면은 2026-08-29에 API 결과 교차 확인용으로만 직접 확인했다. 돼지 이력번호
`130045702646`은 `PIG/PIG_NO`와 도축일 `2026-06-02`, 소 이력번호 `002191968126`은
`CATTLE/CATTLE_NO`와 도축일 `2026-02-04`를 반환했다. 공식 공개 묶음 샘플
`L01709271277007`의 두 구성 소 이력번호는 각각 `2017-09-20`, `2017-09-09`를 반환해
묶음에는 가장 이른 날짜를 적용해야 함을 교차 확인했다.
실매장 돼지 묶음번호 1건도 번호를 기록하지 않는 조건으로 확인했다. 공식
`pigLotNoSearch.do?lotNo=...` 페이지가 요청 묶음번호와 7개 구성 이력번호를 반환했고,
7개 개체 페이지 모두 같은 도축일을 반환했다. `cattleNo` 매개변수는 구성 결과가 없는
빈 조회 화면만 반환하므로 돼지 묶음에는 `lotNo`만 사용한다.

제품 연동 계약은 data.go.kr 데이터 `15058923`이 게시한 `traceNoSearch` URL과 요청·응답
필드를 기준으로 한다. 발급키가 없는 호출은 운영 OpenAPI의 인증 거부 응답까지 확인할 수
있지만 성공 조회는 증명하지 못한다. 실제 매장 공공데이터포털 일반 인증키의 성공 연결은
값을 로그나 명령행에 남기지 않는 아래 제품 probe와 Electron 설정 화면에서 확인한다.

2026-09-11 실제 인증 조회에서는 국내 개체 7건이 정상 해석됐고, 돼지 묶음 1건은
`resultCode=00`과 구성 7개를 반환하면서 각 항목의 `lotNo`를 생략했다. 각 항목에는
`infoType=9`, `traceNoType=PIG|LOT_NO`, `pigNo`, `butcheryYmd`가 있었다.
구성 7개를 `optionNo=3`으로 각각 조회한 결과도 모두 정상으로 확인했다. 인증키와
실제 매장 묶음번호·구성번호·개인정보가 담긴 원본 응답은 저장소에 기록하지 않는다.

제품 어댑터 자체의 재현 명령:

```bash
bun run qa:meatwatch:official
```

실제 매장 시스템 ID로 연결만 확인할 때는 값을 명령행 인자나 로그에 노출하지 않고 환경변수로 전달한다.

```bash
MEATWATCH_SYSTEM_ID='발급받은 시스템 ID' bun run qa:meatwatch:official
```

실제 매장 시스템 ID가 제공되기 전에는 공개 샘플 계약만 검증된 상태이며, 매장 데이터 조회 성공을 의미하지 않는다.

Mtrace 국내 이력 조회는 공공데이터포털에서 발급받은 키를 환경변수로만 전달해 확인한다.

```bash
read -rs "MTRACE_SERVICE_KEY?공공데이터포털 일반 인증키: "
export MTRACE_SERVICE_KEY
bun run qa:mtrace:official
unset MTRACE_SERVICE_KEY
```
