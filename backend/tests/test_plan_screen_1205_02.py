"""1205-02 계획 화면 고도화 · 화면 소스 대조 시험 (기존 관례: 파이썬으로 화면 파일 글을 확인한다 · 렌더 확인이 아님).
종목 · 값은 모두 가짜(TESTA)이거나 코드 구조만 본다."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FE = ROOT / "frontend"


def _src(rel: str) -> str:
    return (FE / rel).read_text(encoding="utf-8")


SIGNAL_WORDS = ["골든", "데드", "크로스", "교차", "정배열", "역배열"]
CHANGED = [
    "app/plans/new/page.tsx", "app/plans/[id]/page.tsx", "app/plans/page.tsx", "components/plans/WhyCards.tsx",
    "components/plans/WhenCard.tsx", "components/plans/ModeBand.tsx", "components/plans/planView.ts",
    "components/stock/NewPlanButton.tsx", "lib/candidate-labels.ts", "lib/plans.ts",
]


def test_s1_new_plan_button_opens_new_screen_without_creating():
    b = _src("components/stock/NewPlanButton.tsx")
    assert "/plans/new?symbol=" in b
    assert "plansApi.create" not in b                       # 빈 초안을 바로 만들지 않는다
    assert 'data-testid="open-plan-link"' in b              # 열린 계획이 있으면 「열린 계획 보기」 유지


def test_s2_new_page_prefill_label_ref_close_not_autofilled():
    n = _src("app/plans/new/page.tsx")
    assert 'sp.get("symbol")' in n and "종목 코드" in n and "종목 이름" not in n
    assert 'data-testid="ref-close"' in n and "자동으로 넣지 않으니" in n
    # 참고 종가(refPx)는 어떤 입력 칸 상태에도 들어가지 않는다
    for setter in ["setBuyWatch", "setBuyOrder", "setBudget", "setTp1Watch", "setTp1Order", "setQtyIn"]:
        assert not re.search(rf"{setter}\([^)]*refPx", n), setter
    assert "refPx" not in n[n.index("function buildParams"):n.index("const valKey")]   # 보내는 값에도 안 들어감


def test_s3_new_page_window_end_required_note_summary_kr():
    n = _src("app/plans/new/page.tsx")
    assert "진입 창 끝을 넣어 주십시오" in n and "7일 뒤로 넣기" in n and "sevenDaysLaterKst" in n
    # 진입 창 끝은 접힌 「더 입력하기」 밖에 있다
    assert n.index('data-testid="new-window-end"') < n.index('data-testid="new-more"')
    assert 'data-testid="in-window-end"' in n[:n.index('data-testid="new-more"')]
    assert "이 계획을 만드는 까닭" in n and "NOTE_MAX" in n and 'maxLength={NOTE_MAX}' in n
    assert "결과 발표 시각 (실적 · 임상 등 · 선택" in n
    assert 'data-testid="new-summary"' in n and "승인 전에는 주문 없음" in n
    assert "보관 초안" in n and "isKrSymbol(sym)" in n and "if (kr) return p" in n    # 국내는 가격 칸 없이 메모만
    assert "rationale" not in n
    # 참고 종가는 점검 목록 · 저장 전 요약에도 안 들어간다
    assert "refPx" not in n[n.index("const problems"):n.index("function buildParams")]
    assert "refPx" not in n[n.index("const summary"):n.index("const soft")]
    # 진입 창 끝만 넣어도 매수 마감이 같은 시각으로 함께 간다 (실행기는 매수 대기에서 매수 마감만 본다)
    assert "toKst(close) ?? toKst(windowEnd)" in n and "매수 마감 = 진입 창 끝" in n


def test_s4_detail_general_plan_cards_and_no_window_warning():
    d = _src("app/plans/[id]/page.tsx")
    assert "hasBioData(p, d.why)" in d and "GeneralReasonCard" in d and "GeneralPriceCard" in d and "GeneralRiskCard" in d
    assert 'data-testid="plan-summary"' in d and "planView" in d or "planSummary(p)" in d
    assert 'testid="no-entry-window"' in d and "NO_WINDOW_WARN" in d
    v = _src("components/plans/planView.ts")
    assert "진입 창 없음 · 매수 주문은 7일 뒤 만료되고, 계획은 매수 대기로 남습니다." in v
    assert "실전 계획 · 승인 전에는 주문 없음" in d
    # 시각 · 영어 약어는 쉬운 말로
    assert "easyText" in _src("components/plans/WhenCard.tsx") and '"1차 익절"' in v


def test_s5_detail_actions_and_cards_not_gated_by_bio():
    d = _src("app/plans/[id]/page.tsx")
    start = d.index("{bio ? (")
    end = d.index(") : (", start)
    end = d.index(")}", end) + 2
    after = d[end:]
    # 승인 · 정지 · 빠진 값 · 걸린 주문 칸은 일반 계획에서도 그대로 그려진다 (바이오 갈래 밖)
    for needle in ['data-testid="btn-approve"', 'data-testid="btn-stop"', 'data-testid="missing-values"', 'aria-label="다리 비교"',
                   'data-testid="legs-expected"' if False else 'testid="legs-expected"', 'testid="legs-actual"']:
        assert needle in after, needle
    assert "bio &&" not in d and d.count("bio ?") == 1
    assert 'p.state === "DRAFT" && missing.length > 0' in d                       # 빠진 값 조건 그대로
    assert "disabled={locked}" in d                                               # 승인 잠금 그대로
    assert 'data-testid="btn-fix-near-approve"' in d                              # 승인 단추 옆 고치기
    assert 'market={kr ? "KR" : "US"}' in d                                       # 국내 제목


def test_s6_yahoo_price_stays_login_only_and_wording():
    w = _src("components/plans/WhyCards.tsx")
    assert "야후 자료라 로그인한 관리자 화면에만" not in w and w.count("priceSourceText(") == 3     # 1205-02b · 로그인한 관리자에게 되풀이하지 않는다
    assert "/api/v1/stock/${encodeURIComponent(plan.symbol)}/quote" in w and "다시 로그인하면 보입니다" in w
    assert "선 이름은 그림 아래 범례에 있습니다" not in w
    assert "!!plan.approved_at" in w and "ASOF_NOTE" in w                         # 「승인한 날의 값」은 승인한 계획만
    stock = _src("app/stock/[ticker]/page.tsx")
    assert "PRICE_LOGIN_NOTE" in stock and 'data-testid="price-login-note"' in stock    # 종목 화면 비로그인 잠금 그대로
    assert "평균 매수가 기준" in w                                                 # 손절 기준 문구 하나


def test_s7_when_panel_hides_announce_rows_only():
    wc = _src("components/plans/WhenCard.tsx")
    assert 's.key !== "announce" && s.key !== "timestop"' in wc
    assert "entry_close" in wc and "window_open" in wc
    d = _src("app/plans/[id]/page.tsx")
    assert "{!noAnnounce && <Row" in d and d.count("{!noAnnounce && <Row") == 2


def test_s8_list_chips_band_ended_line_qty():
    pg = _src("app/plans/page.tsx")
    assert "SOURCE_CHIP" in pg and "값 빠짐" in pg and "row-ended-" in pg and "endedLine(p, kst)" in pg
    assert 'market={isKrSymbol(p.symbol) ? "KR" : "US"}' in pg
    v = _src("components/plans/planView.ts")
    assert 'manual: "직접 만듦"' in v and 'draft: "자동(바이오)"' in v
    band = _src("components/plans/ModeBand.tsx")
    assert "값이 채워진 초안" in band and "값 빠진 초안" in band and "승인 기다리는 초안" not in band
    assert "실행기 상태 (모든 계획 공통)" in v and "주문 가능" in v and "주문 불가" in v


def test_s9_candidate_labels_shared_and_clean():
    c = _src("lib/candidate-labels.ts")
    for key in ["crazy", "moonshot", "serenity", "meme"]:
        assert f"  {key}: {{" in c, key
    for word in ["Crazy 후보", "Moonshot 후보", "밈 워치"]:
        assert word in c                                   # 원래 이름은 괄호로 남는다
    assert "30" in c and "지난 자료" in _src("app/stock/[ticker]/page.tsx") and "지난 자료" in _src("components/plans/WhyCards.tsx")
    assert "candidateView" in _src("app/stock/[ticker]/page.tsx") and "candidateView" in _src("components/plans/WhyCards.tsx")
    assert "frontend/app/lab/page.tsx" in c and "docs/plans/" in c       # 근거 파일을 코드 주석에 적음


def test_s10_no_signal_words_or_commands_in_new_text():
    for rel in CHANGED + ["app/stock/[ticker]/page.tsx"]:
        t = _src(rel)
        for w in SIGNAL_WORDS:
            assert w not in t, (rel, w)
    c = _src("lib/candidate-labels.ts")
    for cmd in ["사십시오", "매수하십시오", "사세요", "파십시오", "추천"]:
        assert cmd not in c, cmd


def test_s11_versions():
    assert 'version="0.3.103"' in (ROOT / "backend/api/main.py").read_text(encoding="utf-8")
    assert '"version": "0.3.92"' in _src("package.json")


def test_s12_window_close_warning_only_before_buy_and_fix_sends_close():
    v = _src("components/plans/planView.ts")
    assert 'PRE_BUY_STATES = ["DRAFT", "APPROVED", "ENTRY_ARMED", "ENTRY_RETRY"]' in v
    assert "noEntryClose" in v and "NO_CLOSE_WARN" in v and "이 계획 정지" in v and "목록에서 빼기" in v
    d = _src("app/plans/[id]/page.tsx")
    assert "(noWindow || noClose)" in d and "windowWarnAction(p.state)" in d
    assert "values.entry_close_at" in d and "!p.params.entry_close_at" in d
    assert "공매도 · 소셜 언급 · 거래량" in _src("lib/candidate-labels.ts") and "온라인 언급 열기" not in _src("lib/candidate-labels.ts")


def test_s13_close_later_than_window_checked_and_warned():
    n = _src("app/plans/new/page.tsx")
    assert "매수 마감이 진입 창 끝보다 늦음" in n and "close > windowEnd" in n
    v = _src("components/plans/planView.ts")
    assert "closeAfterWindow" in v and "진입 창 끝보다 늦" in v
    assert "closeAfterWindow(p.params.entry_close_at, values.entry_window_end)" in _src("app/plans/[id]/page.tsx")


def test_s14_followup_1205_02b():
    d = _src("app/plans/[id]/page.tsx")
    # 1 · 고치기 단추는 열린 칸으로 스크롤 · 포커스 (맨 위로 보내지 않음)
    assert "scrollIntoView" in d and ".focus?.(" in d and "window.scrollTo" not in d and "ref={fixRef}" in d and "setFixTick" in d
    # 2 · 새 계획 화면은 필수 칸 문구 하나 · 「비워 두면」 문장 없음 / 고치기 칸은 「비어 있으면」 경고
    n = _src("app/plans/new/page.tsx")
    assert "필수 칸입니다" in n and "비워 두면 매수 주문이 7일" not in n
    assert "이 칸이 비어 있으면 매수 주문이 7일 뒤 만료" in d
    # 3 · 직접 만든 계획의 목록 한 줄은 메모 첫 줄
    pg = _src("app/plans/page.tsx")
    assert 'p.source === "manual" ?' in pg and "noteBriefLine(p)" in pg
    assert "직접 만든 계획 · 메모 없음" in _src("components/plans/WhyCards.tsx")
    # 4 · 접힌 종목 줄에도 칩
    assert "group-source-" in pg and "group-missing-" in pg
    # 5 · 계획 화면 가격 칸은 이미 로그인한 관리자에게 안내를 되풀이하지 않는다 (API 는 그대로 로그인 전용)
    w = _src("components/plans/WhyCards.tsx")
    assert "hideLiveNote" in w and "hideLiveNote" in _src("components/biotech/QuotePanel.tsx")
    assert "/api/v1/stock/${encodeURIComponent(plan.symbol)}/quote" in w
    # 6 · 분석가 의견은 화면에 보이는 값만 설명
    c = _src("lib/candidate-labels.ts")
    assert 'sig.summary.includes("15원칙 점수")' in c and 'sig.summary.includes("신뢰도")' in c
    # 7 · 초안의 현재가
    assert "승인 전이라 실행기가 아직 시세를 읽지 않습니다" in d
    # 8 · 손절 표기 한 가지
    v = _src("components/plans/planView.ts")
    assert "−3% · −5% · −7% (기본 규칙)" in v and "−3 · −5 · −7%" not in v


def test_s15_polish_1205_02c():
    d = _src("app/plans/[id]/page.tsx")
    # 1 · 두 「고치기」 단추가 같은 토글 (열려 있으면 「고치기 닫기」) + 매번 스크롤 · 포커스
    near = d[d.index('data-testid="btn-fix-near-approve"') - 260:d.index('data-testid="btn-fix-near-approve"') + 120]
    assert "setFixOpen((v) => !v)" in near and "setFixTick" in near and "고치기 닫기" in near
    # 2 · 비어 있음 경고는 따로 경고 모양
    assert 'data-testid="fx-window-warn"' in d and "text-warn" in d[d.index("fx-window-warn") - 200:d.index("fx-window-warn") + 100]
    # 3 · 목록 카드 현재가
    assert "승인 전이라 실행기가 아직 시세를 읽지 않습니다" in _src("app/plans/page.tsx")
    # 4 · 받지 못한 항목을 실제로 말한다
    w = _src("components/plans/WhyCards.tsx")
    assert "자료를 받지 않습니다" in w and "그 칸은 비어 있습니다" not in w and "onLoaded" in _src("components/biotech/QuotePanel.tsx")
    # 5 · 손절 값은 항목 단위로만 줄바꿈
    assert "whitespace-nowrap" in _src("app/plans/page.tsx") and 'stopVal.split(" · ")' in _src("app/plans/page.tsx")
    # 6 · 증권사 등급 쉬운 말 + 원문 괄호 · 모르는 값은 원문 그대로
    q = _src("lib/biotech-quote.ts")
    for g in ["시장 수익률 하회", "시장 수익률 상회", "적극 매수", "적극 매도"]:
        assert g in q, g
    assert "gradeKo(c.to_grade)" in q and ": raw;" in q
    # 7 · 두 시험 용어 뜻
    p = _src("lib/plans.ts")
    assert "토스에 실제 주문이 나갑니다" in p and "토스에 주문이 나가지 않고 가상으로만" in p
    assert "MODE_HINT" in d and "MODE_HINT" not in "" and "토스에 실제 주문이 나갑니다" in _src("app/plans/new/page.tsx") or "MODE_LABEL.test" in _src("app/plans/new/page.tsx")
    # 8 · 종목 화면에서 「오늘」 강조 없음
    nav = _src("components/layout/AppNav.tsx")
    assert 'pathname.startsWith("/stock/")' in nav and "NO_GROUP" in nav
    assert '"version": "0.3.92"' in _src("package.json")
