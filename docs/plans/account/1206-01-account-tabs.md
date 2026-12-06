# [Trading-Toss] 1206-01 「내 계좌」 계좌별 탭 나누기 (㉠ ①)

승인: 2026-12-06 사용자 「1206-01 ㉠ ①  - 단, VIP 감시 탭은 정체성이 애매모호 해진다. 이 탭에 대해서 좀 더 고도화 방안을 제시하시오.」
앞 검토: Fable 1206-01e 조건부 GO (막음 A·B·C 반영) · 질의 파일 docs/plans/biotech/fable-bundles/2026-12-06-1206-01e-split-proposal.md (커밋 안 됨)
공개 저장소 — 금액 · 보유 구성 · 계좌번호는 이 문서 · 코드 · 시험 · PR 글에 쓰지 않는다.

## 탭 (화면 안 MergedTabs · 위쪽 메뉴 AppNav 는 바꾸지 않음 · 막음 A)
| 탭 | 주소 | 들어가는 것 |
|---|---|---|
| 1억 모으기 | /account | 1억 진척 · 예상 도달 · 계좌별 자산 · 묶음 비중(두 계좌 합) · 묶음 고르기 · 권고 · 비로그인 안내 한 줄 |
| 토스증권 | /account?view=toss | 토스 링크 · TossSummary · 보유 표 · PositionPlans(#plan) · 실주문 안전 · 미국 주소 확인 |
| 카카오 ISA | /account?view=isa | 더 넣을 돈 · 의무 기간 · ISA 보유 종목 표(새로 · 최신 캡처 · 기준일) · 캡처 올리기 · 최근 캡처 |
| VIP 감시 | /account?view=vip | 이번 PR 에서는 그대로 (고도화 제안은 따로 결정) |

## 서버 (막음 B · DB 변경 없음)
- 요약 응답에 ISA 최신 스냅샷 종목 줄(이름 · 수량 · 평균가 · 평가금액 · 손익 · 묶음)을 더한다. require_sniper_token 그대로. 서버 0.3.100 → 0.3.101 · 시험은 지어낸 값만.

## 링크 (막음 C)
- `/account#plan` 을 쓰는 곳(frontend/app/page.tsx · next.config.mjs redirect)을 `/account?view=toss#plan` 으로 바꾸고 PositionPlans 의 #plan 처리가 탭 전환 뒤에도 동작하는지 본다. 텔레그램 · 서버 글 안 `/account` 링크도 찾아 맞춘다.

## 권고 반영
- 세 탭은 같은 queryKey(account/sprint/summary) 하나를 쓴다(토스 조회 횟수를 늘리지 않음).
- 탭마다 관리자 로그인 줄. 화면 0.3.88 → 0.3.89. 375px 좌우 넘침 0.

## 순서
구현(작업 폴더 따로) → 시험 · tsc → PR → Fable 병합 검토 → 사용자 「1206-01 #N 승인」 → 병합 · 배포 → Aside 점검.
