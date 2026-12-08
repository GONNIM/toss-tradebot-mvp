"""1206-01 · 내 계좌 · 1억-Sprint 1단계 계산 (검산 · 도달 기간 · 묶음 비중 · 규칙 위반 · 권고 문구 · 주간 점검).

원칙:
- 계산은 순수 함수 (DB · 외부 호출 없음)로 두고, DB 읽기 · 쓰기는 아래 별도 함수가 한다 (시험은 지어낸 값으로 순수 함수를 부른다).
- 권고 칸은 규칙 계산(목표 비중 − 지금 비중)과 고정 문구로만 만든다. 모델이 글을 짓지 않는다 (Fable 권고 3).
- 숫자 · 진척 % 를 서버 로그에 쓰지 않는다 (Fable 권고 8). 텔레그램 본문에는 금액 · 명령형 문장이 없다.
- 공개 저장소: 실제 계좌 금액 · 종목 구성을 이 파일에 쓰지 않는다. 비율 기본값은 묶음 이름만 쓴다 (상품 이름 없음).
- 모든 계산 결과는 근거(식 · 가정 · 기준 시각)와 「추정 · 보장 아님」을 같이 낸다 (Fable 막음 4).
"""
from __future__ import annotations

import json
import logging
import math
from datetime import date, datetime, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import select

KST = ZoneInfo("Asia/Seoul")
logger = logging.getLogger(__name__)

UNCLASSIFIED = "미분류"
ESTIMATE_NOTE = "추정 · 보장 아님"
# 합계(토스 보유 + ISA 캡처)에 들어가지 않아 비중을 잴 수 없는 묶음 · 지시 문장을 내지 않는다
UNMEASURABLE_BUCKETS = ("현금",)
TOSS_FAIL_NOTE = "토스 보유 조회에 실패해 합계가 불완전합니다. 진척 · 도달 · 비중 · 권고는 내지 않습니다."
STALE_CAPTURE_DAYS = 14

# 공격형 목표 비중 기본값 (묶음 이름만 · 합 100) · 사용자 결정 12/06 ㉠ · sprint_settings 에서 바꿀 수 있다
DEFAULT_TARGET_WEIGHTS: dict[str, float] = {
    "미국 대형 성장 지수": 40.0,
    "미국 전체 지수": 20.0,
    "국내 대표지수": 15.0,
    "국내 반도체": 10.0,
    "단기채": 10.0,
    "현금": 5.0,
}
# 「목표 밖」 묶음 고르기 목록 · 일부러 넓고 일반적인 이름만 둔다 (실제 보유 구성을 드러내지 않음 · Fable 권고 1)
# 목표 밖 판정은 이 목록이 아니라 「목표 비중 표에 없거나 0 인 묶음」으로 계산한다.
GENERIC_BUCKETS = ("커버드콜", "업종 테마", "코스닥", "국내 배당", "중장기채", "리츠",
                   "해외 개별주", "국내 개별주", "원자재", "기타")
UNCLASSIFIED_GATE_DEFAULT = 10.0   # 미분류 비중이 이 값 이상이면 묶음 줄 · 비중 카드 보류 (사용자 결정 전 Claude 가 정해 둔 값 · 설정 칸)
DEFAULTS: dict[str, Any] = {
    "goal_amount": 100_000_000,
    "monthly_plan": 0,
    "target_weights": DEFAULT_TARGET_WEIGHTS,
    "max_single_pct": 15.0,     # 한 종목 상한 (총 자산 대비 %)
    "max_bucket_pct": 25.0,     # 한 위험 묶음 상한
    "loss_flag_pct": -30.0,     # 이 손익률 이하면 월 점검 표시
    "rates_pct": [4.0, 8.0, 12.0],
    "unclassified_gate_pct": UNCLASSIFIED_GATE_DEFAULT,
}
REBALANCE_ORDER = "갈아타기 순서(고정 규칙): ① 겹치는 종목 정리 → ② 커버드콜형 정리 → ③ 낙폭 큰 업종 정리 · 한 번에 하지 않고 4주로 나눕니다."
REBALANCE_NOTE = "종목을 지목한 권고는 운용사 공시 확인 전이라 「추정」입니다. 세무 문장은 「추정 · 조문 미확인」입니다."
ADVICE_HEAD = "AI 검토 의견 · 세무사 · 투자자문사의 의견이 아님 · 추정 · 보장 아님"


# ─── 검산 (막음 2 · 3) ────────────────────────────────────────────────────────

def verify_preview(p: dict) -> dict:
    """읽은(또는 손으로 고친) 미리보기를 4가지로 검산한다. 하나라도 실패면 ok False (저장 거부).

    ① 종목 평가금액 합 = 앱 총액 (±1원)  ② 손익 합 = 앱 손익 (종목 수 × 1원)
    ③ 누적 납입 + 납입 가능 = 한도 (±1원)  ④ 줄마다 평균가 × 수량 + 손익 ≒ 평가금액 (±0.5% 또는 ±10원 중 큰 값)
    """
    rows = p.get("holdings") or []
    n = len(rows)
    checks: list[dict] = []

    def _add(key: str, label: str, ok: bool, detail: str) -> None:
        checks.append({"key": key, "label": label, "ok": ok, "detail": detail})

    values = [r.get("value") for r in rows]
    tv = p.get("total_value")
    if n == 0 or tv is None or any(v is None for v in values):
        _add("value_sum", "종목 평가금액 합 = 앱 총액", False, "비어 있는 칸이 있어 계산하지 못했습니다.")
    else:
        diff = sum(values) - tv
        _add("value_sum", "종목 평가금액 합 = 앱 총액", abs(diff) <= 1.0,
             f"차이 {diff:+,.0f}원 (허용 ±1원)")

    pnls = [r.get("pnl") for r in rows]
    tp = p.get("total_pnl")
    if n == 0 or tp is None or any(v is None for v in pnls):
        _add("pnl_sum", "종목 손익 합 = 앱 손익", False, "비어 있는 칸이 있어 계산하지 못했습니다.")
    else:
        diff = sum(pnls) - tp
        _add("pnl_sum", "종목 손익 합 = 앱 손익", abs(diff) <= n * 1.0,
             f"차이 {diff:+,.0f}원 (허용 ±{n}원 = 종목 수 × 1원)")

    pt, pr, lt = p.get("paid_total"), p.get("paid_room"), p.get("limit_total")
    if pt is None or pr is None or lt is None:
        _add("limit", "누적 납입 + 납입 가능 = 한도", False, "비어 있는 칸이 있어 계산하지 못했습니다.")
    else:
        diff = pt + pr - lt
        _add("limit", "누적 납입 + 납입 가능 = 한도", abs(diff) <= 1.0, f"차이 {diff:+,.0f}원 (허용 ±1원)")

    bad_rows: list[str] = []
    for i, r in enumerate(rows, 1):
        q, a, pl, v = r.get("qty"), r.get("avg_price"), r.get("pnl"), r.get("value")
        label = r.get("name") or f"{i}번째 줄"
        if None in (q, a, pl, v):
            bad_rows.append(f"{label} (빈 칸)")
            continue
        tol = max(abs(v) * 0.005, 10.0)
        if abs(a * q + pl - v) > tol:
            bad_rows.append(f"{label} (차이 {a * q + pl - v:+,.0f}원 · 허용 ±{tol:,.0f}원)")
    if n == 0:
        _add("rows", "줄마다 평균가 × 수량 + 손익 ≒ 평가금액", False, "종목 줄이 없습니다.")
    else:
        _add("rows", "줄마다 평균가 × 수량 + 손익 ≒ 평가금액", not bad_rows,
             "모든 줄이 맞습니다." if not bad_rows else "맞지 않는 줄: " + " · ".join(bad_rows))
    return {"ok": all(c["ok"] for c in checks), "checks": checks}


def parse_as_of(p: dict) -> Optional[datetime]:
    t = p.get("as_of")
    if not isinstance(t, str):
        return None
    t = t.strip().replace("T", " ")
    for fmt, n in (("%Y-%m-%d %H:%M", 16), ("%Y-%m-%d", 10)):
        try:
            return datetime.strptime(t[:n], fmt)
        except ValueError:
            continue
    return None


def parse_day(s: Optional[str]) -> Optional[date]:
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


# ─── 도달 기간 (막음 4) ───────────────────────────────────────────────────────

def monthly_rate(annual_pct: float) -> float:
    """연 실효 수익률 → 월 수익률 = (1 + 연)^(1/12) − 1 (1206-01 · 이전 「연 ÷ 12」는 실효 연 수익률을 부풀렸다)."""
    return (1.0 + annual_pct / 100.0) ** (1.0 / 12.0) - 1.0


def months_to_goal(current: float, monthly: float, annual_pct: float, goal: float, cap_months: int = 1200) -> Optional[int]:
    """월 복리 (월 수익률 = 연 실효에서 환산) · 매달 말에 monthly 를 넣는다고 가정 · 도달까지 개월 수. 100년 안에 못 닿으면 None."""
    if goal <= 0:
        return 0
    if current >= goal:
        return 0
    r = monthly_rate(annual_pct)
    v = float(current)
    for m in range(1, cap_months + 1):
        v = v * (1 + r) + monthly
        if v >= goal:
            return m
    return None


def required_monthly(current: float, goal: float, annual_pct: float, months: int) -> int:
    """N 개월 안에 goal 에 닿으려면 매달 말 넣어야 하는 돈 (원 · 올림). months_to_goal 과 같은 월 수익률 · 같은 시점(매달 말).
    식: (목표 − 지금 × (1+r)^N) × r ÷ ((1+r)^N − 1) · r = 0 이면 (목표 − 지금) ÷ N. 화면 TS 식(frontend/lib/sprint.ts)과 같은 값이어야 한다."""
    if months <= 0 or current >= goal:
        return 0
    r = monthly_rate(annual_pct)
    if r == 0:
        need = (goal - current) / months
    else:
        g = (1 + r) ** months
        need = (goal - current * g) * r / (g - 1)
    return max(0, math.ceil(need - 1e-9))


def add_months(d: date, months: int) -> date:
    y, m0 = divmod(d.month - 1 + months, 12)
    year, month = d.year + y, m0 + 1
    day = min(d.day, [31, 29 if (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1])
    return date(year, month, day)


def build_projection(total: float, monthly: float, goal: float, rates: list[float], today: date, as_of: str) -> list[dict]:
    out = []
    for rate in rates:
        m = months_to_goal(total, monthly, rate, goal)
        out.append({
            "rate_pct": rate,
            "months": m,
            "date": add_months(today, m).isoformat() if m is not None else None,
            "formula": "매달 말 [지금 자산 × (1 + 월 수익률) + 매달 넣을 돈] 을 목표 금액에 닿을 때까지 되풀이 · 월 수익률 = (1 + 연 실효 수익률)^(1/12) − 1",
            "assumption": f"연 실효 {rate:g}% 는 가정이며 예상이 아닙니다 · 월 복리 · 매달 넣을 돈 고정 · 세금 · 수수료 제외",
            "as_of": as_of,
            "note": ESTIMATE_NOTE,
        })
    return out


REQUIRED_YEARS = (3, 5, 10)


def build_required_monthly(total: float, goal: float, rates: list[float], as_of: str) -> dict:
    """「N년 안에 닿으려면 매달 얼마」 표 · 0% 선 포함(손실 없는 해만 그리지 않기 · Fable 권고 4). 월 납입이 미정이어도 항상 계산한다."""
    rs = [0.0] + [float(r) for r in rates if float(r) != 0.0]
    rows = [{"years": y, "rate_pct": r, "monthly": required_monthly(total, goal, r, y * 12)} for y in REQUIRED_YEARS for r in rs]
    return {"rows": rows,
            "formula": "필요한 매달 금액 = (목표 − 지금 자산 × (1+월 수익률)^개월) × 월 수익률 ÷ ((1+월 수익률)^개월 − 1) · 월 수익률 = (1 + 연 실효 수익률)^(1/12) − 1 · 연 0% 는 (목표 − 지금) ÷ 개월",
            "assumption": "연 수익률은 가정이며 예상이 아닙니다 · 매달 말 넣음 · 세금 · 수수료 제외 · 손실이 나는 해는 계산에 넣지 않았습니다(연 0% 가 가장 낮은 가정)",
            "as_of": as_of, "note": ESTIMATE_NOTE}


# ─── 묶음 비중 · 규칙 위반 · 권고 (막음 4 · 권고 3 · 4) ─────────────────────────────

def classify(name: str, mapping: dict[str, dict]) -> tuple[str, Optional[str]]:
    """(목표 비중 묶음, 위험 묶음) · 표에 없으면 (미분류, None). 모델이 분류하지 않는다."""
    row = mapping.get(name)
    if not row or not row.get("bucket"):
        return UNCLASSIFIED, None
    return row["bucket"], (row.get("risk_group") or None)


def bucket_weights(positions: list[dict], mapping: dict[str, dict], total: float) -> list[dict]:
    sums: dict[str, float] = {}
    for p in positions:
        b, _ = classify(p["name"], mapping)
        sums[b] = sums.get(b, 0.0) + p["value"]
    return [{"bucket": b, "value": v, "pct": round(v / total * 100, 2) if total > 0 else None}
            for b, v in sorted(sums.items(), key=lambda kv: -kv[1])]


def rule_violations(positions: list[dict], mapping: dict[str, dict], total: float, cfg: dict, basis_name: str = "보유 평가") -> dict:
    """한 종목 · 한 묶음 · 큰 손실 규칙. 미분류 종목이 있으면 묶음 규칙은 보류로 표시한다. 분모 이름(basis_name)을 문구에 그대로 적는다."""
    single_cap, bucket_cap, loss_flag = cfg["max_single_pct"], cfg["max_bucket_pct"], cfg["loss_flag_pct"]
    items: list[dict] = []
    pending: list[str] = []
    if total <= 0:
        return {"violations": [], "pending": ["총 자산을 계산하지 못해 판정을 보류합니다."]}
    for p in positions:
        pct = p["value"] / total * 100
        if pct > single_cap:
            items.append({"rule": "single", "title": "한 종목 비중 초과", "subject": p["name"], "value_pct": round(pct, 2),
                          "limit_pct": single_cap, "detail": f"{p['name']} {pct:.1f}% > 한 종목 상한 {single_cap:g}% (분모: {basis_name})"})
        pl = p.get("pnl_pct")
        if pl is not None and pl <= loss_flag:
            items.append({"rule": "loss", "title": "큰 손실 종목 월 점검", "subject": p["name"], "value_pct": round(pl, 2),
                          "limit_pct": loss_flag, "detail": f"{p['name']} 손익률 {pl:.1f}% ≤ {loss_flag:g}% · 이번 달 점검 대상"})
    unclassified = [p["name"] for p in positions if classify(p["name"], mapping)[0] == UNCLASSIFIED]
    risk_missing = [p["name"] for p in positions if classify(p["name"], mapping)[0] != UNCLASSIFIED
                    and classify(p["name"], mapping)[1] is None]
    groups: dict[str, float] = {}
    for p in positions:
        _, g = classify(p["name"], mapping)
        if g:
            groups[g] = groups.get(g, 0.0) + p["value"]
    for g, v in groups.items():
        pct = v / total * 100
        if pct > bucket_cap:
            items.append({"rule": "bucket", "title": "한 위험 묶음 비중 초과", "subject": g, "value_pct": round(pct, 2),
                          "limit_pct": bucket_cap, "detail": f"「{g}」 {pct:.1f}% > 한 묶음 상한 {bucket_cap:g}% (분모: {basis_name})"})
    if unclassified:
        pending.append(f"묶음 표에 없는 종목 {len(unclassified)}개가 있어 한 묶음 규칙은 보류입니다.")
    if risk_missing:
        pending.append(f"위험 묶음이 비어 있는 종목 {len(risk_missing)}개가 있어 한 묶음 규칙은 보류입니다.")
    return {"violations": items, "pending": pending}


def is_off_target(bucket: str, target: dict[str, float]) -> bool:
    """「목표 밖」 = 목표 비중 표에 없거나 0 인 묶음 (미분류 · 현금 제외). 고정 이름이 아니라 표로 계산한다."""
    return bucket != UNCLASSIFIED and bucket not in UNMEASURABLE_BUCKETS and float(target.get(bucket, 0) or 0) <= 0


def selectable_buckets(target: dict[str, float]) -> list[str]:
    """묶음 표에서 고를 수 있는 이름 = 목표 비중 묶음 + 일반 「목표 밖」 목록 + 미분류."""
    return list(dict.fromkeys([*target.keys(), *GENERIC_BUCKETS, UNCLASSIFIED]))


OVER_TEXT = "목표보다 {d:.1f}%p 많습니다 · 줄이는 쪽입니다(4주로 나눔)."
OFF_TEXT = "목표에 없는 묶음 {c:.1f}% · 줄이는 쪽입니다(4주로 나눔)."
NEW_MONEY_NOTE = "새로 넣을 돈은 부족한 묶음에 먼저 넣는 쪽입니다. 그래도 넘치는 묶음은 줄이는 쪽입니다."
NO_MONEY_NOTE = ("매달 넣을 돈이 정해지지 않아 새 돈은 쓰지 않습니다. 넘친 묶음 · 목표 밖 묶음에서 부족한 묶음으로 옮기는 쪽으로 봅니다. "
                 "계좌 사이 이동은 ISA 납입 한도 · 세금 때문에 그대로 되지 않을 수 있습니다 · 세금 계산 안 함 · 추정.")


def build_advice(weights: list[dict], target: dict[str, float], has_unclassified: bool, *, unclassified_pct: Optional[float] = None,
                 gate_pct: float = UNCLASSIFIED_GATE_DEFAULT, monthly: float = 0.0, basis_name: str = "보유 평가",
                 cash_ok: bool = False) -> dict:
    """목표 비중 − 지금 비중 · 고정 문구. 주문 단추 없음 · 종목을 지어내지 않는다.
    미분류 두 단계: ≥ 문턱이면 줄 전체 보류 · 0 < 미분류 < 문턱이면 「적습니다」는 부족분 > 미분류 일 때만 · 줄마다 흔들림 폭을 적는다."""
    cur = {w["bucket"]: (w["pct"] or 0.0) for w in weights}
    u = float(unclassified_pct if unclassified_pct is not None else cur.get(UNCLASSIFIED, 0.0))
    head = {"head": ADVICE_HEAD, "order": REBALANCE_ORDER, "note": REBALANCE_NOTE, "unclassified_pct": round(u, 1), "gate_pct": gate_pct,
            "formula": f"차이 = 지금 비중 − 목표 비중 · 분모: {basis_name} · ISA 예수금은 빠져 있습니다"}
    if u >= gate_pct and weights:
        return {**head, "lines": [], "suppressed": True, "withheld": 0, "new_money_note": None,
                "extra": [f"묶음 표에 없는 종목이 {u:.1f}%라 묶음 비교를 보류합니다(문턱 {gate_pct:g}%). 「종목 → 묶음」 표를 먼저 채우십시오."]}
    uncertain = f" · 미분류 {u:.1f}% 때문에 최대 {u:.1f}%p 달라질 수 있음" if u > 0 else ""
    lines: list[dict] = []
    withheld = 0
    for b, tgt in target.items():
        if b not in UNMEASURABLE_BUCKETS and float(tgt or 0) <= 0:
            continue   # 목표 0 인 묶음은 아래 「목표 밖」 줄이 맡는다
        if b in UNMEASURABLE_BUCKETS:
            if cash_ok:
                c = cur.get(b, 0.0)
                diff = round(c - tgt, 1)
                note = "목표보다 많습니다" if diff >= 1.0 else "목표와 비교하지 않습니다(ISA 예수금이 빠져 적게 보일 수 있음)"
                lines.append({"bucket": b, "kind": "cash", "current_pct": round(c, 1), "target_pct": tgt, "diff_pct": diff,
                              "text": f"토스 현금만 {c:.1f}% · ISA 예수금 빠짐 · {note}"})
            else:
                lines.append({"bucket": b, "kind": "cash", "current_pct": None, "target_pct": tgt, "diff_pct": None,
                              "text": f"잴 수 없음({b}은 합계에 없음)"})
            continue
        c = cur.get(b, 0.0)
        diff = round(c - tgt, 1)
        if abs(diff) < 1.0:
            action = "목표에 가깝습니다."
        elif diff > 0:
            action = OVER_TEXT.format(d=diff)
        else:
            if u > 0 and abs(diff) <= u:   # 미분류가 부족분을 모두 채울 수 있어 방향을 알 수 없다
                withheld += 1
                continue
            action = f"목표보다 {abs(diff):.1f}%p 적습니다."
            if monthly > 0:
                action += " 새로 넣을 돈은 이 묶음에 먼저 넣는 쪽입니다."
        lines.append({"bucket": b, "kind": "target", "current_pct": round(c, 1), "target_pct": tgt, "diff_pct": diff, "text": action + uncertain})
    for b, c in cur.items():   # 목표 밖 묶음 (목표 표에 없거나 0)
        if b in target and float(target.get(b) or 0) > 0:
            continue
        if not is_off_target(b, target) or c <= 0:
            continue
        lines.append({"bucket": b, "kind": "off_target", "current_pct": round(c, 1), "target_pct": 0.0, "diff_pct": round(c, 1),
                      "text": OFF_TEXT.format(c=c) + uncertain})
    extra = []
    if has_unclassified or u > 0:
        extra.append("묶음 표에 없는 종목이 있어 비중 비교가 부정확합니다. 「종목 → 묶음」 표를 먼저 채우십시오.")
    return {**head, "lines": lines, "suppressed": False, "withheld": withheld, "extra": extra,
            "new_money_note": NEW_MONEY_NOTE if monthly > 0 else NO_MONEY_NOTE}


def build_concentration(positions: list[dict], mapping: dict[str, dict], denominator: float) -> Optional[dict]:
    """상위 1 · 상위 5 종목 비중과 위험 묶음별 합 (이름 기준 · 두 계좌 같은 종목 합산은 하지 않음). 위험 묶음이 빈 종목이 있으면 합은 보류."""
    if denominator <= 0 or not positions:
        return None
    vals = sorted((p["value"] for p in positions), reverse=True)
    groups: dict[str, float] = {}
    missing = 0
    for p in positions:
        bucket, g = classify(p["name"], mapping)
        if bucket == UNCLASSIFIED or not g:
            missing += 1
        elif g:
            groups[g] = groups.get(g, 0.0) + p["value"]
    pending = missing > 0
    return {
        "top1_pct": round(vals[0] / denominator * 100, 1), "top5_pct": round(sum(vals[:5]) / denominator * 100, 1),
        "risk_groups": None if pending else [{"group": g, "pct": round(v / denominator * 100, 1)}
                                             for g, v in sorted(groups.items(), key=lambda kv: -kv[1])],
        "risk_groups_pending": pending,
        "pending_note": f"위험 묶음이 비어 있거나 미분류인 종목 {missing}개가 있어 위험 묶음별 합은 보류합니다." if pending else None,
        "note": "종목 이름 기준 · 두 계좌에 나뉜 같은 종목은 합치지 않음 · ETF 속 겹침은 보지 않음 · 추정 · 보장 아님",
    }


# ─── 합계 요약 (순수 함수) ─────────────────────────────────────────────────────

def isa_year_status(snap: Optional[dict], today: date) -> dict:
    """올해 더 넣을 돈 카드 · 캡처 뒤 해가 바뀌었으면 값을 내지 않는다 (막음 5)."""
    if not snap:
        return {"state": "none", "text": "ISA 캡처가 아직 없습니다."}
    cap = snap["captured_at"]
    base = cap.strftime("%Y-%m-%d")
    if cap.year != today.year:
        return {"state": "stale_year", "captured_on": base, "text": "새 캡처 필요",
                "detail": f"캡처({base}) 뒤 해가 바뀌어 납입 한도가 달라졌을 수 있습니다."}
    return {"state": "ok", "captured_on": base, "paid_room": snap["paid_room"], "paid_total": snap["paid_total"],
            "limit_total": snap["limit_total"], "text": "앱 값 그대로 · 캡처 기준일 표시",
            "detail": f"캡처 {base} 기준 앱 값입니다. 해가 바뀌면 새 캡처가 필요합니다."}


def isa_lock_status(snap: Optional[dict], today: date) -> dict:
    if not snap or not snap.get("lock_end"):
        return {"state": "none", "text": "의무 기간 끝나는 날을 캡처에서 읽지 못했습니다."}
    left = (snap["lock_end"] - today).days
    return {"state": "ok", "lock_end": snap["lock_end"].isoformat(), "days_left": left,
            "text": f"의무 기간 끝 {snap['lock_end'].isoformat()} · 남은 날 {max(left, 0)}일" if left >= 0 else "의무 기간이 지났습니다.",
            "note": "앱 값 그대로 · 세금 계산은 하지 않습니다 (추정 · 조문 미확인)."}


TOSS_CASH_FAIL_NOTE = "토스 현금 제외 (주문 가능 금액을 읽지 못했습니다)"


def compute_summary(*, cfg: dict, toss_items: Optional[list[dict]], toss_as_of: Optional[datetime],
                    isa_snapshot: Optional[dict], isa_holdings: list[dict], mapping: dict[str, dict],
                    today: date, toss_cash: Optional[float] = None) -> dict:
    """토스(없을 수 있음) + ISA 스냅샷(없을 수 있음) + 설정 → 요약. toss_items 는 [{name, value, pnl_pct}] (원화).
    toss_cash = 토스 주문 가능 금액(원화 환산). None 이면 읽기 실패 · 합계에서 빼고 칸에 밝힌다."""
    positions: list[dict] = []
    toss_total = sum(i["value"] for i in toss_items) if toss_items is not None else None
    for i in toss_items or []:
        positions.append({"name": i["name"], "value": i["value"], "pnl_pct": i.get("pnl_pct"), "source": "toss"})
    isa_total = isa_snapshot["total_value"] if isa_snapshot else None
    for h in isa_holdings:
        if h.get("value") is None:
            continue
        cost = h["value"] - (h.get("pnl") or 0)
        pl = (h["pnl"] / cost * 100) if (h.get("pnl") is not None and cost > 0) else None
        positions.append({"name": h["name"], "value": h["value"], "pnl_pct": pl, "source": "isa"})
    cash_ok = toss_cash is not None
    toss_ok = toss_items is not None
    holdings_total = (toss_total or 0.0) + (isa_total or 0.0)
    cash_in = (toss_cash or 0.0) if (cash_ok and toss_ok) else 0.0
    total = holdings_total + (toss_cash or 0.0)                  # 진척 · 도달 합계 (토스 현금 포함)
    denominator = holdings_total + cash_in                       # 비중 · 규칙의 분모 = 보유 평가 + 토스 주문 가능 현금(조회 성공 때)
    includes_cash = cash_in > 0 or (cash_ok and toss_ok)
    basis_name = "보유 평가 + 토스 주문 가능 현금" if includes_cash else "보유 평가(토스 현금 제외)"
    weights_basis = {"name": basis_name, "value": denominator, "includes_cash": includes_cash,
                     "cash_note": "토스 현금만 · ISA 예수금 빠짐" if includes_cash else TOSS_CASH_FAIL_NOTE + " · ISA 예수금 빠짐",
                     "text": f"비중 = 평가금액 ÷ ({basis_name}) · ISA 예수금 빠짐 · 추정 · 보장 아님"}
    goal = float(cfg["goal_amount"])
    monthly = float(cfg["monthly_plan"])
    gate = float(cfg.get("unclassified_gate_pct", UNCLASSIFIED_GATE_DEFAULT))
    toss_txt = toss_as_of.strftime("%Y-%m-%d %H:%M") if toss_as_of else "없음"
    isa_txt = isa_snapshot["captured_at"].strftime("%Y-%m-%d %H:%M") if isa_snapshot else "없음"
    basis = f"토스 {toss_txt} · ISA 캡처 {isa_txt} (원천마다 시각이 다름)"
    target = cfg["target_weights"]
    if toss_ok:
        weights = bucket_weights(positions, mapping, denominator)
        if includes_cash and denominator > 0:   # 토스 현금은 「현금」 묶음에 더한다 (규칙 판정 대상 종목은 아님)
            cash_pct = round(cash_in / denominator * 100, 2)
            hit = next((w for w in weights if w["bucket"] == "현금"), None)
            if hit:
                hit["value"] += cash_in
                hit["pct"] = round(hit["value"] / denominator * 100, 2)
            else:
                weights.append({"bucket": "현금", "value": cash_in, "pct": cash_pct})
            weights.sort(key=lambda w: -w["value"])
        rules = rule_violations(positions, mapping, denominator, cfg, basis_name)
    else:   # 토스 조회 실패 · ISA 만의 합계로 비중 · 규칙을 내지 않는다
        weights = []
        rules = {"violations": [], "pending": [TOSS_FAIL_NOTE]}
    has_unclassified = any(w["bucket"] == UNCLASSIFIED for w in weights)
    unclassified_pct = next((w["pct"] or 0.0 for w in weights if w["bucket"] == UNCLASSIFIED), 0.0)
    cap_age = (today - isa_snapshot["captured_at"].date()).days if isa_snapshot else None
    if toss_ok:
        advice = build_advice(weights, target, has_unclassified, unclassified_pct=unclassified_pct, gate_pct=gate, monthly=monthly,
                              basis_name=basis_name, cash_ok=includes_cash)
    else:
        advice = {**build_advice([], {}, False), "extra": [TOSS_FAIL_NOTE], "new_money_note": None}
    isa_paid = isa_snapshot.get("paid_total") if isa_snapshot else None
    return {
        "goal_amount": goal, "monthly_plan": monthly,
        "total": total,
        "progress": {
            "pct": round(total / goal * 100, 2) if (goal > 0 and toss_ok) else None,
            "formula": "진척 % = (토스 보유 평가 + 토스 주문 가능 현금 + ISA 캡처 평가 합계) ÷ 목표 금액 × 100",
            "assumption": "ISA 예수금(현금)은 캡처에 없어 합계에서 빠집니다." + ("" if cash_ok or not toss_ok else " " + TOSS_CASH_FAIL_NOTE + "."),
            "as_of": basis, "note": ESTIMATE_NOTE,
        },
        "partial": not toss_ok,
        "partial_note": None if toss_ok else TOSS_FAIL_NOTE,
        "projection": build_projection(total, monthly, goal, list(cfg["rates_pct"]), today, basis) if toss_ok else [],
        "required_monthly": build_required_monthly(total, goal, list(cfg["rates_pct"]), basis) if toss_ok else None,
        "weights_basis": weights_basis,
        "unclassified_pct": round(unclassified_pct, 1),
        "unclassified_gate": {"gate_pct": gate, "suppressed": bool(toss_ok and has_unclassified and unclassified_pct >= gate)},
        "off_target_buckets": [w["bucket"] for w in weights if is_off_target(w["bucket"], target) and (w["pct"] or 0) > 0],
        "concentration": build_concentration(positions, mapping, denominator) if toss_ok else None,
        # ISA 납입 원금 대비 평가 · 「손익」이 아니다 (예수금 · 출금 · 분배금 미반영) · 영웅 숫자 · 지금 할 일에 쓰지 않는다
        "isa_vs_paid": ({"paid_total": isa_paid, "value": isa_total, "diff": isa_total - isa_paid, "as_of": isa_txt,
                         "label": "ISA 납입 원금 대비 평가",
                         "note": "ISA 예수금 빠짐 · 출금 · 분배금 미반영 · 손익이 아닌 참고 값 · 추정 · 보장 아님"}
                        if (isa_snapshot and isa_paid is not None and isa_total is not None) else None),
        "accounts": {
            "toss": {"total": toss_total, "sum": (toss_total + toss_cash) if (toss_total is not None and cash_ok) else toss_total,
                     "cash": toss_cash, "cash_ok": cash_ok,
                     "cash_note": None if (cash_ok or not toss_ok) else TOSS_CASH_FAIL_NOTE, "as_of": toss_as_of.strftime("%Y-%m-%d %H:%M") if toss_as_of else None,
                     "ok": toss_items is not None},
            "isa": {"total": isa_total, "as_of": isa_snapshot["captured_at"].strftime("%Y-%m-%d %H:%M") if isa_snapshot else None,
                    "snapshot_id": isa_snapshot["id"] if isa_snapshot else None, "age_days": cap_age,
                    "stale": cap_age is not None and cap_age > STALE_CAPTURE_DAYS},
        },
        # 1206-01 · ISA 탭 종목 표 — 최신 캡처 종목 줄 그대로 (DB 변경 없음 · 캡처 기준 시각은 accounts.isa.as_of)
        "isa_holdings": [{"name": h["name"], "qty": h.get("qty"), "avg_price": h.get("avg_price"), "value": h.get("value"),
                          "pnl": h.get("pnl"), "bucket": h.get("bucket") or classify(h["name"], mapping)[0]}
                         for h in isa_holdings],
        "isa_room": isa_year_status(isa_snapshot, today),
        "isa_lock": isa_lock_status(isa_snapshot, today),
        "weights": weights, "rules": rules,
        # 1206-01 ㉡ ① · 주간 점검용 손실 종목 수 (토스 + ISA · 개수만 · 금액 없음)
        "loss_count": sum(1 for p in positions if p.get("pnl_pct") is not None and p["pnl_pct"] < 0),
        "advice": advice,
        "unclassified": sorted({p["name"] for p in positions if classify(p["name"], mapping)[0] == UNCLASSIFIED}),
    }


# ─── DB 읽기 · 쓰기 ───────────────────────────────────────────────────────────

async def load_settings(session) -> dict:
    from backend.services.models import SprintSetting

    cfg = {k: (dict(v) if isinstance(v, dict) else list(v) if isinstance(v, list) else v) for k, v in DEFAULTS.items()}
    for row in (await session.execute(select(SprintSetting))).scalars().all():
        if row.key in cfg:
            try:
                cfg[row.key] = json.loads(row.value)
            except ValueError:
                pass
    return cfg


async def save_setting(session, key: str, value: Any) -> None:
    from backend.services.models import SprintSetting

    row = await session.get(SprintSetting, key)
    text = json.dumps(value, ensure_ascii=False)
    if row is None:
        session.add(SprintSetting(key=key, value=text))
    else:
        row.value = text
        row.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)


async def load_bucket_map(session) -> dict[str, dict]:
    from backend.services.models import SprintBucketMap

    return {r.name: {"bucket": r.bucket, "risk_group": r.risk_group}
            for r in (await session.execute(select(SprintBucketMap))).scalars().all()}


async def latest_snapshot(session) -> tuple[Optional[dict], list[dict]]:
    from backend.services.models import IsaSnapshot, IsaSnapshotHolding

    snap = (await session.execute(
        select(IsaSnapshot).where(IsaSnapshot.deleted_at.is_(None)).order_by(IsaSnapshot.captured_at.desc(), IsaSnapshot.id.desc()).limit(1)
    )).scalar_one_or_none()
    if snap is None:
        return None, []
    rows = (await session.execute(select(IsaSnapshotHolding).where(IsaSnapshotHolding.snapshot_id == snap.id)
                                  .order_by(IsaSnapshotHolding.id))).scalars().all()
    d = {c: getattr(snap, c) for c in ("id", "captured_at", "kind", "joined_on", "lock_end", "paid_total", "paid_room",
                                      "limit_total", "total_value", "total_pnl")}
    return d, [{"name": r.name, "code": r.code, "qty": r.qty, "avg_price": r.avg_price, "value": r.value,
                "pnl": r.pnl, "bucket": r.bucket, "hand_edited": r.hand_edited} for r in rows]


async def save_snapshot(session, p: dict) -> int:
    """검산 통과분만 부른다 (호출 측이 verify_preview 로 거른다). 새 스냅샷 id."""
    from backend.services.models import IsaSnapshot, IsaSnapshotHolding

    cap = parse_as_of(p)
    if cap is None:
        raise ValueError("기준 시각을 알 수 없습니다.")
    snap = IsaSnapshot(
        captured_at=cap, kind=p.get("kind"), joined_on=parse_day(p.get("joined_on")), lock_end=parse_day(p.get("lock_end")),
        paid_total=p.get("paid_total"), paid_room=p.get("paid_room"), limit_total=p.get("limit_total"),
        total_value=p["total_value"], total_pnl=p.get("total_pnl"), source="capture",
    )
    session.add(snap)
    await session.flush()
    mapping = await load_bucket_map(session)
    for h in p.get("holdings") or []:
        session.add(IsaSnapshotHolding(
            snapshot_id=snap.id, name=h["name"], code=h.get("code"), qty=h.get("qty"), avg_price=h.get("avg_price"),
            value=h.get("value"), pnl=h.get("pnl"), bucket=classify(h["name"], mapping)[0],
            hand_edited=bool(h.get("hand_edited")),
        ))
    return snap.id


async def mark_deleted(session, snapshot_id: int) -> bool:
    from backend.services.models import IsaSnapshot

    row = await session.get(IsaSnapshot, snapshot_id)
    if row is None or row.deleted_at is not None:
        return False
    row.deleted_at = datetime.now(timezone.utc).replace(tzinfo=None)
    return True


async def reserve_read(session, today_kst: date, limit: int) -> bool:
    """하루 읽기 횟수를 하나 올린다 (시도 기준 · 실패해도 센다). 상한이면 False."""
    from backend.services.models import SprintReadLog

    row = await session.get(SprintReadLog, today_kst)
    if row is None:
        session.add(SprintReadLog(day=today_kst, count=1))
        return True
    if row.count >= limit:
        return False
    row.count += 1
    return True


async def fetch_toss_items(client=None) -> tuple[Optional[list[dict]], Optional[datetime]]:
    """기존 /account/holdings 와 같은 원천(토스 보유 조회 + 환율)으로 원화 평가 목록을 만든다. 실패하면 (None, None)."""
    import asyncio

    from backend.services import fx, real_holdings

    try:
        if client is None:
            from backend.execution.brokers.toss_client import get_toss_client

            client = get_toss_client()
        raw = await asyncio.to_thread(client.holdings)
        rows = real_holdings.parse_items(raw)
        quote = await asyncio.to_thread(fx.usd_krw, client)
    except Exception as exc:  # noqa: BLE001 · 내용을 쓰지 않는다
        logger.warning("[sprint] 토스 보유 조회 실패 · %s", type(exc).__name__)
        return None, None
    items = []
    for r in rows:
        if r.market_value is None:
            continue
        rate = 1.0 if r.currency == "KRW" else quote.rate
        items.append({"name": r.name or r.symbol, "value": round(r.market_value * rate, 0), "pnl_pct": r.pnl_pct})
    return items, datetime.now(timezone.utc).astimezone(KST).replace(tzinfo=None)


async def fetch_toss_cash(client=None) -> Optional[float]:
    """토스 주문 가능 금액(원화 + 달러 × 참고 환율) · /toss-account 와 같은 읽기(buying_power · fx.usd_krw). 실패하면 None."""
    import asyncio

    from backend.services import fx

    try:
        if client is None:
            from backend.execution.brokers.toss_client import get_toss_client

            client = get_toss_client()
        krw = await asyncio.to_thread(client.buying_power, currency="KRW")
        usd = await asyncio.to_thread(client.buying_power, currency="USD")
        krw_v = _num((krw or {}).get("cashBuyingPower"))
        usd_v = _num((usd or {}).get("cashBuyingPower"))
        if krw_v is None and usd_v is None:
            return None
        rate = (await asyncio.to_thread(fx.usd_krw, client)).rate if usd_v else 1.0
        return round((krw_v or 0.0) + (usd_v or 0.0) * rate, 0)
    except Exception as exc:  # noqa: BLE001 · 내용을 쓰지 않는다
        logger.warning("[sprint] 토스 주문 가능 금액 조회 실패 · %s", type(exc).__name__)
        return None


def _num(v) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (ValueError, TypeError):
        return None


async def build_summary(session, now_kst: Optional[datetime] = None, toss_client=None) -> dict:
    now_kst = now_kst or datetime.now(KST).replace(tzinfo=None)
    cfg = await load_settings(session)
    mapping = await load_bucket_map(session)
    snap, holdings = await latest_snapshot(session)
    toss_items, toss_at = await fetch_toss_items(toss_client)
    toss_cash = await fetch_toss_cash(toss_client) if toss_items is not None else None
    out = compute_summary(cfg=cfg, toss_items=toss_items, toss_as_of=toss_at, isa_snapshot=snap, isa_holdings=holdings,
                          mapping=mapping, today=now_kst.date(), toss_cash=toss_cash)
    out["settings"] = {k: cfg[k] for k in ("max_single_pct", "max_bucket_pct", "loss_flag_pct", "target_weights", "rates_pct", "unclassified_gate_pct")}
    return out


# ─── 주간 점검 (텔레그램 본문 · 금액 · 명령형 없음) ───────────────────────────────

def weekly_message(summary: dict) -> tuple[str, str, list[str]]:
    """(제목, 본문, 경보 이름 목록) · 진척 % 와 경보 이름만 · 「추정」 표기."""
    from backend.services import alert_text as at

    alerts: list[str] = []
    for v in summary["rules"]["violations"]:
        alerts.append({"single": "한 종목 비중 초과", "bucket": "한 묶음 비중 초과", "loss": "큰 손실 종목"}.get(v["rule"], v["title"]))
    alerts = list(dict.fromkeys(alerts))
    if summary["accounts"]["isa"]["stale"]:
        alerts.append(f"ISA 캡처 {STALE_CAPTURE_DAYS}일 넘음")
    if summary["accounts"]["isa"]["snapshot_id"] is None:
        alerts.append("ISA 캡처 없음")
    if not summary["accounts"]["toss"]["ok"]:
        alerts.append("토스 보유 조회 실패")
    if summary["rules"]["pending"] and summary["accounts"]["toss"]["ok"]:
        alerts.append("묶음 분류 보류")
    pct = summary["progress"]["pct"]
    title = at.title("system", "1억-Sprint 주간 점검", "📈")
    if pct is None or not summary["accounts"]["toss"]["ok"]:   # 토스 조회 실패 · 불완전한 합계의 진척 %를 보내지 않는다
        lines = ["진척 계산 보류 (토스 보유 조회 실패)"]
    else:
        cash_note = "" if summary["accounts"]["toss"].get("cash_ok") else " · 토스 현금 제외"
        lines = [f"진척 {pct:.1f}% (추정 · 보장 아님 · 토스 보유 + 토스 주문 가능 현금 + ISA 캡처 합계 기준{cash_note})"]
    lines.append("경보: " + (" · ".join(alerts) if alerts else "없음"))
    if summary["accounts"]["toss"]["ok"]:   # 1206-01 ㉡ ① · 개수만 (금액 없음)
        lines.append(f"손실 종목 {summary.get('loss_count', 0)}개 · 규칙 위반 {len(summary['rules']['violations'])}건")
    return title, "\n".join(lines), alerts


async def run_weekly_check(send=None, now_kst: Optional[datetime] = None) -> list[str]:
    """일요일 20:00 KST 잡 본체 · 텔레그램 1통. 서버 로그에는 진척 % · 금액을 쓰지 않는다 (경보 개수만)."""
    from backend.services.db import get_session

    now_kst = now_kst or datetime.now(KST).replace(tzinfo=None)
    async with get_session() as session:
        summary = await build_summary(session, now_kst)
    title, body, alerts = weekly_message(summary)
    key = f"sprint_weekly:{now_kst.date().isoformat()}"
    if send is not None:
        res = send(title, body, key)
        if hasattr(res, "__await__"):
            await res
    else:
        from backend.services.notifier import TelegramNotifier

        n = TelegramNotifier()
        if alerts:
            await n.send_warning(title, body, category="system", dedupe_id=key)
        else:
            await n.send_info(title, body, category="system", dedupe_id=key)
    logger.info("[sprint] 주간 점검 발송 · 경보 %d개", len(alerts))
    return alerts
