"""1206-01 ㉡ ① · 「손실 종목」 탭 시험 — 종목 · 금액은 모두 지어낸 값 (실제 보유 · 계좌 값 없음)."""
from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path

import pytest
from sqlalchemy import delete

from backend.services import loss_judgment, loss_tab, real_holdings, sprint
from backend.tests.test_holdings_swing import TOKEN, clean, http  # noqa: F401  (픽스처 재사용)
from backend.tests.test_sprint_phase1 import CFG, GOOD
from backend.tests.test_vip_tabs import _toss_item, toss  # noqa: F401

ROOT = Path(loss_tab.__file__).resolve().parents[2]
HDR = {"X-API-Token": TOKEN}
MAP = {
    "가짜토스A": {"bucket": "미국 대형 성장 지수", "risk_group": "미국 주식"},
    "가짜토스B": {"bucket": "미국 대형 성장 지수", "risk_group": "미국 주식"},
    "가짜지수A": {"bucket": "미국 대형 성장 지수", "risk_group": "미국 주식"},
    "가짜채권B": {"bucket": "단기채", "risk_group": "채권"},
}
ISA = [
    {"name": "가짜지수A", "code": "000001", "qty": 10.0, "avg_price": 100_000.0, "value": 900_000.0, "pnl": -100_000.0},
    {"name": "가짜채권B", "code": None, "qty": 20.0, "avg_price": 130_000.0, "value": 2_700_000.0, "pnl": 100_000.0},
]
SNAP = {"id": 1, "captured_at": datetime(2026, 12, 5, 10, 30), "paid_room": 1.0, "paid_total": 1.0, "limit_total": 2.0,
        "lock_end": date(2027, 3, 3), "total_value": 3_600_000.0}


def _items():
    # 토스 두 줄: A 는 손실 −20% · B 는 이익. 값은 원화.
    return [
        {"name": "가짜토스A", "value": 400_000.0, "pnl_pct": -20.0, "market": "US", "symbol": "ZZA"},
        {"name": "가짜토스B", "value": 100_000.0, "pnl_pct": 5.0, "market": "US", "symbol": "ZZB"},
    ]


def _summary(items=None):
    items = items or _items()
    return sprint.compute_summary(
        cfg=CFG, toss_items=[{k: i[k] for k in ("name", "value", "pnl_pct")} for i in items],
        toss_as_of=datetime(2026, 12, 7, 9, 0), isa_snapshot=SNAP, isa_holdings=ISA, mapping=MAP, today=date(2026, 12, 7))


def _build(tabs=None):
    return loss_tab.build_loss(summary=_summary(), items=_items(), tabs=tabs or [], isa_holdings=ISA, mapping=MAP)


def test_merges_toss_and_isa_losses_sorted_by_loss_pct():
    out = _build()
    names = [i["name"] for i in out["items"]]
    assert names == ["가짜토스A", "가짜지수A"]               # 이익 종목 제외 · 토스 −20% 가 ISA −10% 앞
    toss_i, isa_i = out["items"]
    assert toss_i["source"] == "toss" and toss_i["loss_pct"] == -20.0
    assert isa_i["source"] == "isa" and isa_i["loss_pct"] == -10.0     # −100,000 ÷ (900,000 + 100,000)
    assert isa_i["captured_on"] == "2026-12-05 10:30" and isa_i["chart"] is None
    assert out["counts"]["loss"] == 2


def test_weight_denominator_is_toss_plus_isa_holdings_total():
    s = _summary()
    total = s["accounts"]["toss"]["total"] + s["accounts"]["isa"]["total"]
    assert total == 500_000.0 + 3_600_000.0
    out = _build()
    assert out["items"][0]["weight_pct"] == round(400_000.0 / total * 100, 2)
    assert out["items"][1]["weight_pct"] == round(900_000.0 / total * 100, 2)


def test_same_bucket_replacements_exclude_self_and_other_losses_and_hide_when_none():
    out = _build()
    a = out["items"][0]
    assert a["replacements"] == ["가짜토스B"]                # 같은 묶음 · 손실 아닌 종목만
    isa_i = out["items"][1]
    assert isa_i["replacements"] == ["가짜토스B"]
    # 묶음 표에 없으면 후보 칸이 비어 화면이 숨긴다
    out2 = loss_tab.build_loss(summary=_summary(), items=_items(), tabs=[], isa_holdings=ISA, mapping={})
    assert all(i["replacements"] == [] for i in out2["items"])


def test_rule_violation_attached_to_item_and_cleanup_rank_uses_advice():
    out = _build()
    a = out["items"][0]
    rules = {v["rule"] for v in a["violations"]}
    assert rules == {"bucket"}                                 # 위험 묶음 합 > 25% (종목 비중 9.8% 는 한 종목 상한 이내)
    big = [{**_items()[0], "value": 1_200_000.0, "pnl_pct": -35.0}, _items()[1]]
    s2 = _summary(big)
    out2 = loss_tab.build_loss(summary=s2, items=big, tabs=[], isa_holdings=ISA, mapping=MAP)
    assert {v["rule"] for v in out2["items"][0]["violations"]} == {"single", "loss", "bucket"}
    assert a["bucket_diff_pct"] == -5.9                       # 목표(40%)보다 적은 묶음 → 정리 순서 뒤
    assert out2["items"][0]["bucket_diff_pct"] > 0            # 목표보다 많은 묶음 → 정리 순서 앞
    assert out2["items"][0]["cleanup_rank"] == 1
    assert sorted(i["cleanup_rank"] for i in out["items"]) == [1, 2]


def test_turned_item_kept_with_label_and_no_cleanup_rank():
    tabs = [{"market": "US", "symbol": "ZZB", "reason": "turned", "turn_date": "2026-12-04", "chart": None, "ma_text": []}]
    out = _build(tabs)
    t = [i for i in out["items"] if i["turned"]]
    assert len(t) == 1 and t[0]["name"] == "가짜토스B" and t[0]["turn_date"] == "2026-12-04" and t[0]["cleanup_rank"] is None
    assert out["items"][-1] is t[0]                           # 흑자 전환은 뒤
    assert out["counts"] == {"loss": 2, "turned": 1, "violations": 2}   # 위험 묶음 위반은 같은 묶음 손실 종목 둘에 붙음


def test_response_has_no_amounts_and_no_tax_sentence():
    out = _build()
    text = str(out)
    for amount in ("400000", "900000", "3600000", "4100000"):
        assert amount not in text
    assert "세금" not in text and "과세" not in text and "양도" not in text
    assert out["judgment"]["head"] == "AI 검토 의견 · 추정 · 보장 아님"
    assert "<button" not in text.lower() and "주문 단추가 없습니다" in out["judgment"]["no_order_button"]


def test_judgment_text_lives_in_new_file_not_in_vip_tabs_files():
    assert "처음 산다면" in loss_judgment.ENTRY_CHECK
    for rel in ("backend/services/vip_tabs.py", "frontend/components/vip/VipTabBody.tsx"):
        assert "처음 산다면" not in (ROOT / rel).read_text(encoding="utf-8")
    src = (ROOT / "backend/services/loss_judgment.py").read_text(encoding="utf-8")
    assert not re.search(r"세금|과세|양도소득|비과세", src)


@pytest.fixture
async def seeded(monkeypatch):
    from backend.services import fx
    from backend.services.db import get_session, init_db
    from backend.services.models import IsaSnapshot, IsaSnapshotHolding, SprintBucketMap, SprintSetting

    fx.reset_cache()
    await init_db()
    async with get_session() as s:
        for m in (IsaSnapshot, IsaSnapshotHolding, SprintBucketMap, SprintSetting):
            await s.execute(delete(m))
    async with get_session() as s:
        await sprint.save_snapshot(s, {**GOOD, "total_value": 3_900_000.0, "holdings": [
            {"name": "가짜지수A", "code": "000001", "qty": 10.0, "avg_price": 100_000.0, "value": 900_000.0, "pnl": -100_000.0},
            {"name": "가짜채권B", "code": None, "qty": 20.0, "avg_price": 130_000.0, "value": 3_000_000.0, "pnl": 100_000.0},
        ]})


@pytest.mark.asyncio
async def test_endpoint_requires_token_and_merges_toss_with_isa(http, toss, seeded):  # noqa: F811
    assert (await http.get("/api/v1/account/loss")).status_code == 401
    assert (await http.get("/api/v1/account/loss", headers={"X-API-Token": "wrong"})).status_code == 401
    item = _toss_item("ZZLOSSX", last=80.0, avg=100.0, name="가짜토스종목")
    item["profitLoss"] = {"amount": -200.0}                   # 토스가 준 손익 (손실)
    toss["items"] = [item]
    r = await http.get("/api/v1/account/loss", headers=HDR)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["ok"] is True and toss["calls"] == 1             # 토스 보유 조회는 한 번
    by = {i["source"]: i for i in d["items"]}
    assert set(by) == {"toss", "isa"} and by["toss"]["name"] == "가짜토스종목" and by["isa"]["name"] == "가짜지수A"


@pytest.mark.asyncio
async def test_endpoint_toss_failure_gives_fixed_message_without_items(http, toss, seeded):  # noqa: F811
    toss["fail"] = True
    d = (await http.get("/api/v1/account/loss", headers=HDR)).json()
    assert d["ok"] is False and d["items"] == [] and "가짜 실패" not in str(d)


def test_weekly_message_adds_loss_and_violation_counts_without_amount():
    s = _summary()
    assert s["loss_count"] == 2
    _, body, _ = sprint.weekly_message(s)
    assert f"손실 종목 2개 · 규칙 위반 {len(s['rules']['violations'])}건" in body
    for amount in ("400000", "900000", "원"):
        assert amount not in body


def test_notification_link_and_old_vip_address_route_to_toss_tab_watch_card():
    from backend.services import alert_text, notification_settings

    assert notification_settings.CATEGORIES["vip"].page == "/account?view=toss#vip-watch"
    assert alert_text.link("vip").endswith("/account?view=toss#vip-watch")
    cfg = (ROOT / "frontend/next.config.mjs").read_text(encoding="utf-8")
    assert '{ source: "/vip", destination: "/account?view=toss#vip-watch"' in cfg
    page = (ROOT / "frontend/app/account/page.tsx").read_text(encoding="utf-8")
    assert 'id="vip-watch"' in page and "<VipConfigPanels />" in page
    assert 'key: "loss", label: "손실 종목", aliases: ["vip"]' in page          # 옛 ?view=vip 도 손실 탭
    merged = (ROOT / "frontend/components/layout/MergedTabs.tsx").read_text(encoding="utf-8")
    assert "(t.aliases ?? []).includes(view)" in merged


def test_vip_watch_card_is_login_only_and_new_route_has_token_dependency():
    page = (ROOT / "frontend/app/account/page.tsx").read_text(encoding="utf-8")
    assert "isAdmin ? <VipConfigPanels />" in page            # 네이버 실시간 가격은 로그인 화면에만
    src = (ROOT / "backend/api/routes/account.py").read_text(encoding="utf-8")
    assert re.search(r'@router\.get\("/loss", dependencies=\[Depends\(require_sniper_token\)\]\)', src)
    assert real_holdings is not None


# ─── 1206-01 ㉡ ① 고도화: 같은 분모 · 목표 밖 먼저 ──────────────────────────────

def test_loss_weight_equals_sprint_weight_with_cash_and_basis_is_shared():
    kw = dict(cfg=CFG, toss_items=[{k: i[k] for k in ("name", "value", "pnl_pct")} for i in _items()],
              toss_as_of=datetime(2026, 12, 7, 9, 0), isa_snapshot=SNAP, isa_holdings=ISA, mapping=MAP, today=date(2026, 12, 7))
    for cash in (None, 700_000.0):
        s = sprint.compute_summary(**kw, toss_cash=cash)
        out = loss_tab.build_loss(summary=s, items=_items(), tabs=[], isa_holdings=ISA, mapping=MAP)
        denom = s["weights_basis"]["value"]
        assert out["items"][0]["weight_pct"] == round(400_000.0 / denom * 100, 2)
        assert out["basis"]["includes_cash"] is (cash is not None) and out["denominator"] == s["weights_basis"]["text"]
        assert "4100000" not in str(out) and "4800000" not in str(out)
    # 두 탭 같은 종목 비중: 1억 탭의 위반 문구 퍼센트와 손실 탭 비중이 같은 분모
    assert sprint.compute_summary(**kw, toss_cash=700_000.0)["weights_basis"]["value"] == 4_800_000.0


def test_cleanup_order_off_target_first_then_over_then_loss_pct():
    mp = {**MAP, "가짜토스A": {"bucket": "커버드콜", "risk_group": "기타위험"}}
    items = [{**_items()[0], "pnl_pct": -5.0}, {**_items()[1], "pnl_pct": -30.0}]   # A(목표 밖 · −5%) · B(넘친 묶음 · −30%)
    isa = [{**ISA[0], "pnl": -10_000.0}, ISA[1]]
    s = sprint.compute_summary(cfg={**CFG, "unclassified_gate_pct": 99.0}, toss_items=[{k: i[k] for k in ("name", "value", "pnl_pct")} for i in items],
                               toss_as_of=datetime(2026, 12, 7, 9, 0), isa_snapshot=SNAP, isa_holdings=isa, mapping=mp, today=date(2026, 12, 7))
    assert "커버드콜" in s["off_target_buckets"]
    out = loss_tab.build_loss(summary=s, items=items, tabs=[], isa_holdings=isa, mapping=mp)
    by = {i["name"]: i for i in out["items"]}
    assert by["가짜토스A"]["off_target"] is True and by["가짜토스A"]["cleanup_rank"] == 1   # 손실이 더 작아도 목표 밖이 먼저
    assert "목표 비중 표에 없는 묶음" in out["judgment"]["order_rule"]


def test_cleanup_order_uses_off_target_even_when_gate_suppresses_lines():
    mp = {**MAP, "가짜토스A": {"bucket": "커버드콜", "risk_group": None}, "가짜토스B": {"bucket": "", "risk_group": None}}
    items = [{**_items()[0], "pnl_pct": -5.0}, {**_items()[1], "pnl_pct": -30.0}]
    s = sprint.compute_summary(cfg={**CFG, "unclassified_gate_pct": 1.0}, toss_items=[{k: i[k] for k in ("name", "value", "pnl_pct")} for i in items],
                               toss_as_of=datetime(2026, 12, 7, 9, 0), isa_snapshot=SNAP, isa_holdings=[], mapping=mp, today=date(2026, 12, 7))
    assert s["advice"]["suppressed"] is True
    out = loss_tab.build_loss(summary=s, items=items, tabs=[], isa_holdings=[], mapping=mp)
    assert {i["name"]: i["cleanup_rank"] for i in out["items"]}["가짜토스A"] == 1
