# [Trading-Toss] 확인: 카카오 ISA 해지 뒤 토스증권 ISA 자동 제어가 되는가 (2026-12-06)

결론: 지금은 안 됩니다. 토스증권은 ISA를 아직 팔지 않습니다(2027년 상반기 출시 계획 · 기사). 토스 Open API도 「종합매매(BROKERAGE) 계좌만 지원」이라 ISA 가 나와도 바로 자동 주문이 된다는 근거가 없습니다.

| # | 확인한 것 | 결과 | 출처 (확인 2026-12-06) |
|---|---|---|---|
| 1 | 토스 Open API 계좌 유형 | 확인 — 목록은 BROKERAGE · OVERSEAS_DERIVATIVES · PENSION_SAVINGS · RESHORING_INVESTMENT 4개. 설명에 「현재는 BROKERAGE 만 지원합니다」. ISA 유형 없음 | https://openapi.tossinvest.com/openapi-docs/latest/openapi.json (v1.2.32) components.schemas.Account |
| 2 | 주문 거절 코드 | 확인 — account-restricted 「RIA·연금·종합매매, 매수·매도 제한 계좌 등」 | https://openapi.tossinvest.com/openapi-docs/overview.md |
| 3 | 토스증권 ISA 판매 | 확인(기사) — 2026-05-29 「ISA 출시 준비 중 · 시기 미정」, 2026 하반기 대표 연임 기사 「내년 상반기 ISA 출시 준비」, 2026-04 「주요 증권사 중 사실상 유일하게 ISA 없음」 | econovill.com idxno=741091 · stockhub.kr news_0998b2100f8f · twig24.com 2026-04-20 |
| 4 | 「토스에서 ISA 개설」 글 | 다름 — 토스 앱에서 한국투자증권 ISA 를 여는 제휴(2025-11)이고 토스증권 계좌가 아님 | biz.sbs.co.kr 20000270162 · economidaily.com 20251105145639702 |
| 5 | 카카오 ISA 해지 시점 | 확인(핵심설명서) — 의무 3년. 카카오 ISA 는 2025-11 출시라 지금 해지하면 의무 기간 안 해지 | kakaopaysec.com/downloadFile.do?id=11515 |
| 6 | 다른 증권사로 옮기기 | 확인(핵심설명서) — 현금화 뒤 전액 이전 · 가입 기간은 처음 가입일 기준 | 같은 설명서 |
| 7 | ISA 에 담을 수 있는 것 | 확인 — 국내 상장 주식 · ETF · ETN 만. 미국 주식 직접 매수 불가 | 같은 설명서 · Aside 조사 |
| 8 | 실제 내 토스 계좌 목록 조회 | 못 봄 — 하지 않음. 토스는 클라이언트당 유효 토큰 1개라, 이 맥에서 토큰을 새로 받으면 운영 서버 토큰이 바로 끊김 | 메모리 reference_toss_open_api (2026-11-15 faq.md 확인) |

추정 · 확인 방법
- 토스 ISA 가 나와도 Open API 가 ISA 계좌를 지원할지는 모름. PENSION_SAVINGS 처럼 목록에 올라간 뒤에도 「미지원」으로 남을 수 있음 → ISA 출시 뒤 openapi.json 의 accountType 설명과 changelog 를 다시 본다.
- 지금 해지할 때 세금(비과세분 추징 · 일반 과세 15.4% 로 추정)은 카카오페이 앱의 해지 예상 세금 화면이나 조문 원문으로 확인.
