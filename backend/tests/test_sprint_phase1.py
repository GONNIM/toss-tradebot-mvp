"""1206-01 · 내 계좌 · 1억-Sprint 1단계 시험 (지어낸 종목 · 금액만 · 실제 계좌 값 없음 · Anthropic 은 가짜 클라이언트)."""
from __future__ import annotations

import base64
import copy
import logging
from datetime import date, datetime
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete

from backend.services import isa_capture, sprint

TOKEN = "sprint_phase1_test_token_32chars_0"
H = {"X-API-Token": TOKEN}
PNG = base64.b64encode(b"\x89PNG-fake-image-bytes").decode()
IMG = {"media_type": "image/png", "data": PNG, "masked": True}

# 지어낸 값 (한 줄: 평균가 × 수량 + 손익 = 평가금액)
GOOD = {
    "kind": "중개형 ISA", "as_of": "2026-12-05 10:30", "joined_on": "2024-03-04", "lock_end": "2027-03-03",
    "paid_total": 7_000_000.0, "paid_room": 13_000_000.0, "limit_total": 20_000_000.0,
    "total_value": 3_900_000.0, "total_pnl": 300_000.0,
    "holdings": [
        {"name": "가짜지수A", "code": "000001", "qty": 10.0, "avg_price": 100_000.0, "value": 1_200_000.0, "pnl": 200_000.0, "hand_edited": False},
        {"name": "가짜채권B", "code": None, "qty": 20.0, "avg_price": 130_000.0, "value": 2_700_000.0, "pnl": 100_000.0, "hand_edited": False},
    ],
}
# 합이 맞는지 확인용: 1,200,000 + 2,700,000 = 3,900,000 · 200,000 + 100,000 = 300,000


def _bad(**kw):
    p = copy.deepcopy(GOOD)
    p.update(kw)
    return p


# ─── 검산 4가지 ──────────────────────────────────────────────────────────────

def test_verify_passes_good_preview():
    assert sprint.verify_preview(GOOD)["ok"] is True


@pytest.mark.parametrize("patch,failed_key", [
    ({"total_value": 3_900_100.0}, "value_sum"),
    ({"total_pnl": 300_005.0}, "pnl_sum"),
    ({"paid_room": 12_000_000.0}, "limit"),
])
def test_verify_each_total_check_fails(patch, failed_key):
    v = sprint.verify_preview(_bad(**patch))
    assert v["ok"] is False
    assert [c["key"] for c in v["checks"] if not c["ok"]] == [failed_key]


def test_verify_row_check_catches_offsetting_misreads():
    """수량이 한 줄에서 +1 틀리고 다른 줄 평가금액이 반대로 틀려 합계는 맞아도 줄 검산이 잡는다."""
    p = copy.deepcopy(GOOD)
    p["holdings"][0]["value"] += 500_000.0
    p["holdings"][1]["value"] -= 500_000.0
    v = sprint.verify_preview(p)
    keys_failed = [c["key"] for c in v["checks"] if not c["ok"]]
    assert "rows" in keys_failed and "value_sum" not in keys_failed


def test_verify_pnl_tolerance_is_one_won_per_holding_and_row_tolerance_is_larger_of():
    p = copy.deepcopy(GOOD)
    p["total_pnl"] += 2.0          # 종목 2개 × 1원 = 허용 2원
    assert next(c for c in sprint.verify_preview(p)["checks"] if c["key"] == "pnl_sum")["ok"] is True
    p["total_pnl"] += 0.5
    assert next(c for c in sprint.verify_preview(p)["checks"] if c["key"] == "pnl_sum")["ok"] is False
    q = copy.deepcopy(GOOD)
    q["holdings"][0]["value"] += 5_000.0   # 평가금액 1,200,000 의 0.5% = 6,000 이내
    assert next(c for c in sprint.verify_preview(q)["checks"] if c["key"] == "rows")["ok"] is True
    q["holdings"][0]["value"] += 2_000.0   # 7,000 > 6,000
    assert next(c for c in sprint.verify_preview(q)["checks"] if c["key"] == "rows")["ok"] is False


def test_verify_blank_cells_fail():
    p = copy.deepcopy(GOOD)
    p["holdings"][1]["qty"] = None
    assert sprint.verify_preview(p)["ok"] is False


# ─── 도달 기간 ───────────────────────────────────────────────────────────────

def test_months_to_goal():
    assert sprint.months_to_goal(0, 100, 0, 1000) == 10            # 이자 없이 매달 100 → 10개월
    assert sprint.months_to_goal(0, 100, 0, 1030) == 11
    assert sprint.months_to_goal(0, 100, 12, 1030) == 10           # 이자가 붙으면 더 빠르다 (월 수익률 = 연 실효에서 환산)
    assert sprint.months_to_goal(1000, 0, 0, 1000) == 0            # 이미 도달
    assert sprint.months_to_goal(0, 0, 0, 1000) is None            # 모으지 않으면 닿지 않음
    # 연 실효 12% = 월 (1.12)^(1/12) − 1 · 지금 100 · 매달 0 → 10개월 뒤 109.91 · 11개월 뒤 110.96
    assert sprint.months_to_goal(100, 0, 12, 109.9) == 10
    assert sprint.months_to_goal(100, 0, 12, 110.0) == 11
    assert sprint.months_to_goal(100, 0, 12, 112.0) == 12          # 12개월이면 정확히 연 12%


def test_add_months_and_projection_rows_carry_basis():
    assert sprint.add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    rows = sprint.build_projection(10_000_000, 500_000, 100_000_000, [4, 8, 12], date(2026, 12, 6), "2026-12-05 10:30")
    assert [r["rate_pct"] for r in rows] == [4, 8, 12]
    assert rows[0]["months"] > rows[1]["months"] > rows[2]["months"]
    for r in rows:
        assert r["note"] == "추정 · 보장 아님" and r["as_of"] and r["formula"] and "가정" in r["assumption"]


# ─── 묶음 비중 · 규칙 위반 · 권고 ─────────────────────────────────────────────

CFG = {**sprint.DEFAULTS, "target_weights": dict(sprint.DEFAULT_TARGET_WEIGHTS)}
MAP = {
    "가짜지수A": {"bucket": "미국 대형 성장 지수", "risk_group": "미국 주식"},
    "가짜지수B": {"bucket": "미국 전체 지수", "risk_group": "미국 주식"},
    "가짜채권": {"bucket": "단기채", "risk_group": "채권"},
}


def test_bucket_weights_and_unclassified():
    pos = [{"name": "가짜지수A", "value": 600.0}, {"name": "가짜채권", "value": 300.0}, {"name": "모르는종목", "value": 100.0}]
    w = {x["bucket"]: x["pct"] for x in sprint.bucket_weights(pos, MAP, 1000.0)}
    assert w == {"미국 대형 성장 지수": 60.0, "단기채": 30.0, sprint.UNCLASSIFIED: 10.0}


def test_rule_violations_single_bucket_loss_and_pending():
    pos = [
        {"name": "가짜지수A", "value": 300.0, "pnl_pct": -35.0},   # 30% (> 15) · 손실 −35 (≤ −30)
        {"name": "가짜지수B", "value": 100.0, "pnl_pct": 2.0},     # 위험 묶음 「미국 주식」 합 40% (> 25)
        {"name": "가짜채권", "value": 100.0, "pnl_pct": 0.0},      # 10% (≤ 15)
        {"name": "모르는종목", "value": 500.0, "pnl_pct": None},    # 미분류 · 50%
    ]
    r = sprint.rule_violations(pos, MAP, 1000.0, CFG)
    rules = {(v["rule"], v["subject"]) for v in r["violations"]}
    assert ("single", "가짜지수A") in rules and ("single", "모르는종목") in rules
    assert ("single", "가짜채권") not in rules
    assert ("loss", "가짜지수A") in rules
    assert ("bucket", "미국 주식") in rules
    assert any("묶음 표에 없는 종목 1개" in m for m in r["pending"])


def test_advice_is_fixed_rule_text_without_order_buttons():
    w = [{"bucket": "미국 대형 성장 지수", "pct": 55.0}, {"bucket": "현금", "pct": 0.0}]
    a = sprint.build_advice(w, CFG["target_weights"], has_unclassified=True)
    by = {x["bucket"]: x for x in a["lines"]}
    assert by["미국 대형 성장 지수"]["diff_pct"] == 15.0 and "줄이는 쪽" in by["미국 대형 성장 지수"]["text"]
    assert by["현금"]["diff_pct"] is None
    assert "AI 검토 의견" in a["head"] and "투자자문사의 의견이 아님" in a["head"] and "추정 · 보장 아님" in a["head"]
    assert "겹치는 종목" in a["order"] and "4주" in a["order"]
    assert "button" not in str(a).lower()
    assert a["extra"]


def test_default_target_weights_are_bucket_names_only_and_sum_100():
    assert sum(sprint.DEFAULT_TARGET_WEIGHTS.values()) == 100
    assert sprint.DEFAULT_TARGET_WEIGHTS["미국 대형 성장 지수"] == 40 and sprint.DEFAULT_TARGET_WEIGHTS["현금"] == 5
    src = Path(sprint.__file__).read_text()
    for banned in ("QQQ", "SPY", "KODEX", "TIGER", "나스닥100", "S&P500"):
        assert banned not in src


# ─── 해 바뀜 · 의무 기간 ──────────────────────────────────────────────────────

def _snap(captured: datetime):
    return {"id": 1, "captured_at": captured, "paid_room": 13_000_000.0, "paid_total": 7_000_000.0,
            "limit_total": 20_000_000.0, "lock_end": date(2027, 3, 3), "total_value": 3_900_000.0}


def test_isa_room_same_year_shows_value_with_capture_date():
    r = sprint.isa_year_status(_snap(datetime(2026, 12, 5, 10, 30)), date(2026, 12, 6))
    assert r["state"] == "ok" and r["paid_room"] == 13_000_000.0 and r["captured_on"] == "2026-12-05"


def test_isa_room_next_year_says_new_capture_needed_and_hides_value():
    r = sprint.isa_year_status(_snap(datetime(2026, 12, 5, 10, 30)), date(2027, 1, 2))
    assert r["state"] == "stale_year" and r["text"] == "새 캡처 필요" and "paid_room" not in r


def test_isa_lock_days_left():
    r = sprint.isa_lock_status(_snap(datetime(2026, 12, 5)), date(2026, 12, 6))
    assert r["days_left"] == (date(2027, 3, 3) - date(2026, 12, 6)).days


# ─── 이미지 읽기: Anthropic 전용 · 로그 · 계좌번호 ──────────────────────────────

class _Block:
    type = "text"

    def __init__(self, text):
        self.text = text


class _Msg:
    def __init__(self, text):
        self.content = [_Block(text)]


class _FakeMessages:
    def __init__(self, text=None, exc=None):
        self.text, self.exc, self.calls = text, exc, []

    async def create(self, **kw):
        self.calls.append(kw)
        if self.exc:
            raise self.exc
        return _Msg(self.text)


class _FakeClient:
    def __init__(self, text=None, exc=None):
        self.messages = _FakeMessages(text, exc)

    async def close(self):
        pass


def _good_json():
    import json

    return json.dumps({k: v for k, v in GOOD.items()}, ensure_ascii=False)


@pytest.fixture
def no_other_llm(monkeypatch):
    """Z.ai · OpenAI · 공용 대체 클라이언트가 만들어지면 시험이 실패한다."""
    from backend.services import llm

    def _boom(*a, **k):
        raise AssertionError("Anthropic 밖의 클라이언트가 만들어졌습니다")

    for cls in ("ZaiLLM", "OpenAILLM", "FallbackLLM", "ClaudeLLM"):
        monkeypatch.setattr(getattr(llm, cls), "__init__", _boom)
    for fn in ("get_llm", "build_llm", "make_llm"):
        if hasattr(llm, fn):
            monkeypatch.setattr(llm, fn, _boom)


@pytest.mark.asyncio
async def test_read_success_returns_preview_without_account_number(monkeypatch, no_other_llm):
    import json

    obj = json.loads(_good_json())
    obj["holdings"][0]["name"] = "123-45-678901"        # 모델이 계좌번호를 옮겨 적은 경우
    obj["holdings"][1]["code"] = "123456789012"
    fake = _FakeClient(json.dumps(obj, ensure_ascii=False))
    monkeypatch.setattr(isa_capture, "_make_client", lambda: fake)
    preview, dropped = await isa_capture.read_capture([{"media_type": "image/png", "data": PNG}])
    assert dropped == 2
    assert preview["holdings"][0]["name"] == "(가려짐)" and preview["holdings"][1]["code"] is None
    assert preview["as_of"] == "2026-12-05 10:30" and preview["lock_end"] == "2027-03-03"   # 날짜는 버려지지 않음
    call = fake.messages.calls[0]
    assert call["model"] == isa_capture.DEFAULT_ANTHROPIC_MODEL
    assert "계좌번호" in call["system"] and "옮겨 적지 않는다" in call["system"]


@pytest.mark.asyncio
async def test_anthropic_failure_ends_as_unreadable_and_builds_no_other_client(monkeypatch, no_other_llm):
    monkeypatch.setattr(isa_capture, "_make_client", lambda: _FakeClient(exc=RuntimeError("boom 12345678")))
    with pytest.raises(isa_capture.CaptureError) as e:
        await isa_capture.read_capture([{"media_type": "image/png", "data": PNG}])
    assert "읽지 못했습니다" in str(e.value) and "12345678" not in str(e.value)


@pytest.mark.asyncio
async def test_no_key_ends_as_unreadable(monkeypatch, no_other_llm):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    monkeypatch.setenv("ZAI_API_KEY", "dummy-zai")           # 대체 키가 있어도 쓰지 않는다
    monkeypatch.setenv("OPENAI_API_KEY", "dummy-openai")
    with pytest.raises(isa_capture.CaptureError):
        await isa_capture.read_capture([{"media_type": "image/png", "data": PNG}])


def test_isa_capture_source_has_no_fallback_paths():
    """코드(주석 · 설명 글 제외)에서 llm.py 의 상수 하나만 가져오고 다른 공급자 이름을 쓰지 않는다."""
    import ast

    tree = ast.parse(Path(isa_capture.__file__).read_text())
    imported = [(n.module, a.name) for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) for a in n.names]
    assert [i for i in imported if i[0] and "llm" in i[0]] == [("backend.services.llm", "DEFAULT_ANTHROPIC_MODEL")]
    consts = {n.value.lower() for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and len(n.value) < 40}
    assert not {c for c in consts if any(b in c for b in ("llm_provider", "zai", "openai"))}
    assert "multipart" not in Path(sprint.__file__).read_text()


@pytest.mark.asyncio
async def test_logs_have_no_numbers_tables_or_images(monkeypatch, caplog, no_other_llm):
    caplog.set_level(logging.DEBUG)
    fake = _FakeClient(_good_json())
    monkeypatch.setattr(isa_capture, "_make_client", lambda: fake)
    await isa_capture.read_capture([{"media_type": "image/png", "data": PNG}])
    monkeypatch.setattr(isa_capture, "_make_client", lambda: _FakeClient(text="금액 3900000 {표", exc=None))
    with pytest.raises(isa_capture.CaptureError):
        await isa_capture.read_capture([{"media_type": "image/png", "data": PNG}])   # 해석 실패 경로
    text = caplog.text
    for forbidden in ("3900000", "3,900,000", "1200000", "2700000", "가짜지수", "가짜채권", PNG[:12], "금액 3900000"):
        assert forbidden not in text, forbidden


def test_decode_limits():
    big = base64.b64encode(b"x" * (isa_capture.MAX_IMAGE_BYTES + 1)).decode()
    with pytest.raises(isa_capture.CaptureError):
        isa_capture.decode_images([{"media_type": "image/png", "data": big}])
    with pytest.raises(isa_capture.CaptureError):
        isa_capture.decode_images([{"media_type": "image/png", "data": PNG}] * 7)
    with pytest.raises(isa_capture.CaptureError):
        isa_capture.decode_images([{"media_type": "application/pdf", "data": PNG}])
    assert isa_capture.READ_TIMEOUT_SEC == 120.0 and isa_capture.DAILY_READ_LIMIT == 10


# ─── API (비로그인 401 · 저장 거부 · 하루 상한 · 지움 표시 · 요약) ─────────────────

class _FakeToss:
    def holdings(self, symbol=None):
        return {"items": [
            {"symbol": "999991", "name": "가짜토스A", "marketCountry": "KR", "currency": "KRW", "quantity": "10",
             "averagePurchasePrice": "50000", "lastPrice": "60000"},
        ]}

    fail_cash = False

    def buying_power(self, currency="KRW"):
        if self.fail_cash:
            raise RuntimeError("boom")
        return {"cashBuyingPower": "100000"} if currency == "KRW" else {"cashBuyingPower": "10"}

    def get(self, path, *, params=None, use_account_header=True):
        raise RuntimeError("no fx")


@pytest.fixture
async def client(monkeypatch):
    from backend.services import fx
    from backend.services.db import get_session, init_db
    from backend.services.models import IsaSnapshot, IsaSnapshotHolding, SprintBucketMap, SprintReadLog, SprintSetting

    fx.reset_cache()
    monkeypatch.setenv("SNIPER_API_TOKEN", TOKEN)
    await init_db()
    async with get_session() as s:
        for m in (IsaSnapshot, IsaSnapshotHolding, SprintBucketMap, SprintReadLog, SprintSetting):
            await s.execute(delete(m))
    monkeypatch.setattr("backend.execution.brokers.toss_client.get_toss_client", lambda: _FakeToss())
    from backend.api.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    fx.reset_cache()


ENDPOINTS = [
    ("get", "/summary", None), ("get", "/settings", None), ("put", "/settings", {"monthly_plan": 1}),
    ("get", "/buckets", None), ("put", "/buckets", {"rows": []}), ("delete", "/buckets?name=x", None),
    ("post", "/isa/read", {"images": [IMG]}), ("post", "/isa/verify", GOOD), ("post", "/isa/snapshots", GOOD),
    ("delete", "/isa/snapshots/1", None), ("get", "/isa/snapshots", None),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path,body", ENDPOINTS)
async def test_every_new_api_requires_login(client, method, path, body):
    r = await client.request(method.upper(), f"/api/v1/account/sprint{path}", json=body)
    assert r.status_code in (401, 403)


@pytest.mark.asyncio
async def test_save_rejects_failed_check_and_accepts_after_fix(client):
    bad = _bad(total_value=3_900_100.0)
    r = await client.post("/api/v1/account/sprint/isa/snapshots", json=bad, headers=H)
    assert r.status_code == 422 and any(not c["ok"] for c in r.json()["detail"]["checks"])
    assert (await client.get("/api/v1/account/sprint/isa/snapshots", headers=H)).json()["snapshots"] == []
    # 손으로 고침 → 다시 검산 → 저장
    fixed = copy.deepcopy(bad)
    fixed["total_value"] = 3_900_000.0
    fixed["holdings"][0]["hand_edited"] = True
    assert (await client.post("/api/v1/account/sprint/isa/verify", json=fixed, headers=H)).json()["ok"] is True
    r = await client.post("/api/v1/account/sprint/isa/snapshots", json=fixed, headers=H)
    assert r.status_code == 200
    sid = r.json()["id"]
    s = (await client.get("/api/v1/account/sprint/summary", headers=H)).json()
    assert s["accounts"]["isa"]["snapshot_id"] == sid and s["accounts"]["isa"]["total"] == 3_900_000.0
    # 저장 취소 = 지움 표시 (행은 남고 요약에서 빠진다)
    assert (await client.delete(f"/api/v1/account/sprint/isa/snapshots/{sid}", headers=H)).status_code == 200
    listed = (await client.get("/api/v1/account/sprint/isa/snapshots", headers=H)).json()["snapshots"]
    assert listed[0]["id"] == sid and listed[0]["deleted"] is True
    s2 = (await client.get("/api/v1/account/sprint/summary", headers=H)).json()
    assert s2["accounts"]["isa"]["snapshot_id"] is None
    assert (await client.delete(f"/api/v1/account/sprint/isa/snapshots/{sid}", headers=H)).status_code == 404


@pytest.mark.asyncio
async def test_summary_combines_toss_isa_settings_and_marks_estimates(client):
    await client.post("/api/v1/account/sprint/isa/snapshots", json=GOOD, headers=H)
    await client.put("/api/v1/account/sprint/settings", json={"monthly_plan": 500_000}, headers=H)
    await client.put("/api/v1/account/sprint/buckets", headers=H, json={"rows": [
        {"name": "가짜지수A", "bucket": "미국 대형 성장 지수", "risk_group": "미국 주식"}]})
    s = (await client.get("/api/v1/account/sprint/summary", headers=H)).json()
    # 현금 = 원화 100,000 + 달러 10 × 참고 환율 (환율 조회 실패 시 fx 기본값 · 합계는 환율을 읽어 같은 식으로 맞춘다)
    cash = s["accounts"]["toss"]["cash"]
    assert s["accounts"]["toss"]["cash_ok"] is True and cash >= 100_000.0 + 10 * 1000
    assert s["accounts"]["toss"]["total"] == 600_000.0 and s["total"] == 4_500_000.0 + cash
    assert s["progress"]["pct"] == round((4_500_000.0 + cash) / s["goal_amount"] * 100, 2) and s["progress"]["note"] == "추정 · 보장 아님"
    assert "예수금" in s["progress"]["assumption"] and "토스 주문 가능" not in s["progress"]["assumption"]
    assert "토스 현금 제외" not in s["progress"]["assumption"]
    assert [p["rate_pct"] for p in s["projection"]] == [4.0, 8.0, 12.0]
    assert s["monthly_plan"] == 500_000
    names = {w["bucket"] for w in s["weights"]}
    assert "미국 대형 성장 지수" in names and sprint.UNCLASSIFIED in names
    assert any(v["rule"] == "single" for v in s["rules"]["violations"])   # 가짜채권 2.7M / 4.5M = 60%
    assert s["rules"]["pending"] and s["isa_room"]["state"] in ("ok", "stale_year")
    assert s["advice"]["head"].startswith("AI 검토 의견")


@pytest.mark.asyncio
async def test_daily_read_limit_is_counted_on_server(client, monkeypatch, no_other_llm):
    monkeypatch.setattr(isa_capture, "_make_client", lambda: _FakeClient(_good_json()))
    for _ in range(isa_capture.DAILY_READ_LIMIT):
        r = await client.post("/api/v1/account/sprint/isa/read", json={"images": [IMG]}, headers=H)
        assert r.status_code == 200 and r.json()["ok"] is True and r.json()["checks"]
    r = await client.post("/api/v1/account/sprint/isa/read", json={"images": [IMG]}, headers=H)
    assert r.status_code == 429


@pytest.mark.asyncio
async def test_read_requires_masked_and_max_six_images(client):
    r = await client.post("/api/v1/account/sprint/isa/read", json={"images": [{**IMG, "masked": False}]}, headers=H)
    assert r.status_code == 422
    r = await client.post("/api/v1/account/sprint/isa/read", json={"images": [IMG] * 7}, headers=H)
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_read_failure_over_api_is_unreadable_not_error(client, monkeypatch, no_other_llm):
    monkeypatch.setattr(isa_capture, "_make_client", lambda: _FakeClient(exc=RuntimeError("x")))
    r = await client.post("/api/v1/account/sprint/isa/read", json={"images": [IMG]}, headers=H)
    assert r.status_code == 200 and r.json()["ok"] is False and "읽지 못했습니다" in r.json()["error"]


@pytest.mark.asyncio
async def test_settings_validation(client):
    r = await client.put("/api/v1/account/sprint/settings", json={"target_weights": {"가": 50, "나": 40}}, headers=H)
    assert r.status_code == 422
    r = await client.put("/api/v1/account/sprint/settings", json={"monthly_plan": -1}, headers=H)
    assert r.status_code == 422


# ─── 주간 점검 ──────────────────────────────────────────────────────────────

def _summary_for_weekly(**over):
    s = sprint.compute_summary(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
                               toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)),
                               isa_holdings=[{"name": "가짜지수A", "value": 3_900_000.0, "pnl": 300_000.0}],
                               mapping=MAP, today=date(2026, 12, 6))
    s.update(over)
    return s


def test_weekly_message_has_no_amount_or_command_and_flags_old_capture():
    title, body, alerts = sprint.weekly_message(_summary_for_weekly())
    assert "ISA 캡처 14일 넘음" in alerts
    assert "추정" in body and "%" in body
    for forbidden in ("원", "만원", "사십시오", "파십시오", "넣으십시오", "줄이십시오", "하십시오", "4,500,000", "4500000"):
        assert forbidden not in body, forbidden


@pytest.mark.asyncio
async def test_run_weekly_check_sends_once_and_logs_no_progress(client, caplog):
    caplog.set_level(logging.DEBUG)
    sent = []
    alerts = await sprint.run_weekly_check(send=lambda t, b, k: sent.append((t, b, k)), now_kst=datetime(2026, 12, 6, 20, 0))
    assert len(sent) == 1 and sent[0][2] == "sprint_weekly:2026-12-06" and "ISA 캡처 없음" in alerts
    assert "진척" in sent[0][1]
    # 서버 로그에 진척 % · 금액이 없다 (경보 개수만)
    mine = [r.getMessage() for r in caplog.records if "sprint" in r.name]
    assert mine and not any("%" in m or "원" in m for m in mine)


def test_weekly_job_is_registered_with_job_watch_rules():
    from apscheduler.triggers.cron import CronTrigger

    from backend.scheduler.cron import build_scheduler
    from backend.services.job_watch import GRACE_DEFAULT

    job = build_scheduler().get_job("sprint_weekly")
    assert job is not None and job.misfire_grace_time == GRACE_DEFAULT and job.coalesce is True
    assert isinstance(job.trigger, CronTrigger)
    f = {x.name: str(x) for x in job.trigger.fields}
    assert (f["day_of_week"], f["hour"], f["minute"]) == ("sun", "20", "0")


# ─── PR #277 병합 검토 막음 A · B ──────────────────────────────────────────────

def test_cash_bucket_is_unmeasurable_not_an_instruction():
    a = sprint.build_advice([{"bucket": "미국 대형 성장 지수", "pct": 40.0}], CFG["target_weights"], False)
    cash = next(x for x in a["lines"] if x["bucket"] == "현금")
    assert cash["diff_pct"] is None and cash["text"].startswith("잴 수 없음")
    assert "먼저 넣으십시오" not in cash["text"]


def test_toss_failure_withholds_progress_projection_weights_advice_and_weekly_pct():
    s = sprint.compute_summary(cfg=CFG, toss_items=None, toss_as_of=None, isa_snapshot=_snap(datetime(2026, 12, 5)),
                               isa_holdings=[{"name": "가짜지수A", "value": 3_900_000.0, "pnl": 300_000.0}],
                               mapping=MAP, today=date(2026, 12, 6))
    assert s["partial"] is True and s["progress"]["pct"] is None
    assert s["projection"] == [] and s["weights"] == [] and s["rules"]["violations"] == []
    assert s["advice"]["lines"] == [] and s["advice"]["extra"]
    assert s["advice"]["new_money_note"] is None   # 조회 실패 때 「매달 넣을 돈 …」 문구를 내지 않음 (Fable 1206-01k 권고 4)
    assert "토스" in s["progress"]["as_of"] and "ISA" in s["progress"]["as_of"]   # 두 원천 시각을 모두 보임
    _, body, alerts = sprint.weekly_message(s)
    assert "토스 보유 조회 실패" in alerts and "진척 계산 보류" in body and "%" not in body


@pytest.mark.asyncio
async def test_summary_marks_toss_cash_excluded_when_cash_read_fails(client, monkeypatch):
    fake = _FakeToss()
    fake.fail_cash = True
    monkeypatch.setattr("backend.execution.brokers.toss_client.get_toss_client", lambda: fake)
    await client.post("/api/v1/account/sprint/isa/snapshots", json=GOOD, headers=H)
    s = (await client.get("/api/v1/account/sprint/summary", headers=H)).json()
    t = s["accounts"]["toss"]
    assert t["ok"] is True and t["cash_ok"] is False and t["cash"] is None and "토스 현금 제외" in t["cash_note"]
    assert s["total"] == 4_500_000.0 and s["partial"] is False   # 보유 조회는 성공 · 진척은 보류하지 않음
    assert "토스 현금 제외" in s["progress"]["assumption"]


def test_compute_summary_adds_toss_cash_to_total():
    kw = dict(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
              toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)),
              isa_holdings=[], mapping=MAP, today=date(2026, 12, 6))
    with_cash = sprint.compute_summary(**kw, toss_cash=250_000.0)
    without = sprint.compute_summary(**kw, toss_cash=None)
    assert with_cash["total"] - without["total"] == 250_000.0
    assert with_cash["accounts"]["toss"]["cash_ok"] is True and without["accounts"]["toss"]["cash_ok"] is False


def test_weights_and_rules_denominator_excludes_cash_but_total_includes_it():
    kw = dict(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
              toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)),
              isa_holdings=[{"name": "가짜지수A", "value": 3_900_000.0, "pnl": 300_000.0}], mapping=MAP, today=date(2026, 12, 6))
    a = sprint.compute_summary(**kw, toss_cash=None)
    b = sprint.compute_summary(**kw, toss_cash=5_000_000.0)
    assert b["total"] == a["total"] + 5_000_000.0                       # 진척 합계에는 현금이 들어간다
    # 1206-01 · 분모 = 보유 평가 + 토스 현금(조회 성공 때) → 현금이 있으면 모든 비중이 낮아지고 현금 줄이 생긴다
    assert a["weights_basis"]["includes_cash"] is False and b["weights_basis"]["includes_cash"] is True
    assert a["weights_basis"]["value"] == 4_500_000.0 and b["weights_basis"]["value"] == 9_500_000.0
    bw = {w["bucket"]: w["pct"] for w in b["weights"]}
    aw = {w["bucket"]: w["pct"] for w in a["weights"]}
    assert bw["현금"] == round(5_000_000 / 9_500_000 * 100, 2) and "현금" not in aw
    assert bw["미국 대형 성장 지수"] < aw["미국 대형 성장 지수"]


def test_toss_account_line_parts_add_up_to_progress_total():
    kw = dict(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
              toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)), isa_holdings=[],
              mapping=MAP, today=date(2026, 12, 6))
    ok = sprint.compute_summary(**kw, toss_cash=250_000.0)
    t = ok["accounts"]["toss"]
    assert t["total"] == 600_000.0 and t["cash"] == 250_000.0 and t["sum"] == 850_000.0
    assert t["sum"] + ok["accounts"]["isa"]["total"] == ok["total"]       # 토스 합 + ISA = 진척 합계
    bad = sprint.compute_summary(**kw, toss_cash=None)
    assert bad["accounts"]["toss"]["sum"] == 600_000.0 and bad["accounts"]["toss"]["cash_ok"] is False
    assert bad["accounts"]["toss"]["sum"] + bad["accounts"]["isa"]["total"] == bad["total"]


def test_weekly_message_uses_new_formula_and_flags_cash_excluded_without_amounts():
    base = dict(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
                toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)), isa_holdings=[],
                mapping=MAP, today=date(2026, 12, 6))
    _, ok_body, _ = sprint.weekly_message(sprint.compute_summary(**base, toss_cash=250_000.0))
    _, bad_body, _ = sprint.weekly_message(sprint.compute_summary(**base, toss_cash=None))
    assert "토스 보유 + 토스 주문 가능 현금 + ISA 캡처" in ok_body and "토스 현금 제외" not in ok_body
    assert "토스 현금 제외" in bad_body
    for b in (ok_body, bad_body):
        assert "250,000" not in b and "600,000" not in b and "250000" not in b


def test_summary_returns_isa_holding_rows_with_bucket():
    """1206-01 · ISA 탭 종목 표 — 지어낸 값만. 줄 필드와 묶음(표에 있으면 그 묶음 · 없으면 미분류)."""
    hs = [{"name": "가짜지수A", "qty": 10.0, "avg_price": 1000.0, "value": 11_000.0, "pnl": 1_000.0, "bucket": None},
          {"name": "가짜없음B", "qty": 2.0, "avg_price": 500.0, "value": 900.0, "pnl": -100.0, "bucket": "미분류"}]
    s = sprint.compute_summary(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
                               toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 11, 1)),
                               isa_holdings=hs, mapping=MAP, today=date(2026, 12, 6), toss_cash=None)
    rows = s["isa_holdings"]
    assert [r["name"] for r in rows] == ["가짜지수A", "가짜없음B"]
    assert set(rows[0]) == {"name", "qty", "avg_price", "value", "pnl", "bucket"}
    assert rows[0]["value"] == 11_000.0 and rows[1]["pnl"] == -100.0 and rows[1]["bucket"] == "미분류"
    none = sprint.compute_summary(cfg=CFG, toss_items=None, toss_as_of=None, isa_snapshot=None, isa_holdings=[],
                                  mapping=MAP, today=date(2026, 12, 6))
    assert none["isa_holdings"] == []


# ─── 1206-01 ㉡ ① 고도화 (지어낸 값만) ─────────────────────────────────────────

import json as _json
import math as _math

EXAMPLES = _json.loads((Path(sprint.__file__).resolve().parents[2] / "frontend/lib/sprint-examples.json").read_text(encoding="utf-8"))


def test_formula_examples_match_server_and_roundtrip():
    """화면 TS 식(frontend/lib/sprint.ts)도 이 같은 JSON 으로 값을 맞춘다 (monthsToGoal · requiredMonthly)."""
    for e in EXAMPLES["months_to_goal"]:
        assert sprint.months_to_goal(e["current"], e["monthly"], e["annual_pct"], e["goal"]) == e["months"]
    for e in EXAMPLES["required_monthly"]:
        assert sprint.required_monthly(e["current"], e["goal"], e["annual_pct"], e["months"]) == e["monthly"]
        if e["monthly"] > 0:   # 역산 · 정산 왕복: 그 금액이면 닿고, 1원 적으면 안 닿는다
            assert sprint.months_to_goal(e["current"], e["monthly"], e["annual_pct"], e["goal"]) <= e["months"]
            assert (sprint.months_to_goal(e["current"], e["monthly"] - 1, e["annual_pct"], e["goal"]) or 10**6) > e["months"]


def test_required_monthly_zero_rate_and_already_reached():
    assert sprint.required_monthly(1000, 2000, 0, 10) == 100
    assert sprint.required_monthly(3000, 2000, 8, 12) == 0
    r = sprint.build_required_monthly(1_000.0, 100_000.0, [4.0, 8.0], "기준")
    assert {x["rate_pct"] for x in r["rows"]} == {0.0, 4.0, 8.0} and {x["years"] for x in r["rows"]} == {3, 5, 10}
    assert "추정" in r["note"] and "연 실효" in r["formula"]


def _w(**pcts):
    return [{"bucket": k.replace("_", " "), "pct": v} for k, v in pcts.items()]


def test_advice_gate_suppresses_all_lines_at_or_above_threshold():
    a = sprint.build_advice([{"bucket": sprint.UNCLASSIFIED, "pct": 10.0}, {"bucket": "미국 대형 성장 지수", "pct": 40.0}],
                            CFG["target_weights"], True, gate_pct=10.0)
    assert a["suppressed"] is True and a["lines"] == [] and "표를 먼저 채우십시오" in a["extra"][0]


def test_advice_below_gate_hides_under_lines_the_unclassified_could_fill_and_adds_uncertainty():
    w = [{"bucket": sprint.UNCLASSIFIED, "pct": 5.0}, {"bucket": "미국 대형 성장 지수", "pct": 38.0},
         {"bucket": "미국 전체 지수", "pct": 20.0}, {"bucket": "국내 대표지수", "pct": 30.0}, {"bucket": "단기채", "pct": 2.0}]
    a = sprint.build_advice(w, CFG["target_weights"], True, gate_pct=10.0)
    by = {x["bucket"]: x for x in a["lines"]}
    assert a["suppressed"] is False and "미국 대형 성장 지수" not in by            # 부족 2%p ≤ 미분류 5%
    assert "단기채" in by and "적습니다" in by["단기채"]["text"]                     # 부족 8%p > 5%
    assert a["withheld"] >= 1
    assert all("최대 5.0%p 달라질 수 있음" in x["text"] for x in a["lines"] if x["kind"] != "cash")


def test_advice_monthly_zero_says_move_not_new_money_and_off_target_line():
    w = [{"bucket": "미국 대형 성장 지수", "pct": 50.0}, {"bucket": "가상 목표밖 묶음", "pct": 30.0}, {"bucket": "단기채", "pct": 10.0}]
    a0 = sprint.build_advice(w, CFG["target_weights"], False, monthly=0.0)
    assert "새로 넣을 돈" not in str(a0["lines"]) and "옮기는 쪽" in a0["new_money_note"] and "세금 계산 안 함" in a0["new_money_note"]
    off = [x for x in a0["lines"] if x["kind"] == "off_target"]
    assert len(off) == 1 and off[0]["diff_pct"] == 30.0 and "목표에 없는 묶음 30.0%" in off[0]["text"] and "줄이는 쪽" in off[0]["text"]
    a1 = sprint.build_advice(w, CFG["target_weights"], False, monthly=100_000.0)
    assert "새로 넣을 돈은 이 묶음에 먼저" in str(a1["lines"]) and "새로 넣을 돈" in a1["new_money_note"]


def test_off_target_is_computed_from_target_table_and_bucket_list_is_generic():
    assert sprint.is_off_target("커버드콜", CFG["target_weights"]) and not sprint.is_off_target("단기채", CFG["target_weights"])
    assert sprint.is_off_target("단기채", {**CFG["target_weights"], "단기채": 0.0})
    assert not sprint.is_off_target(sprint.UNCLASSIFIED, {}) and not sprint.is_off_target("현금", {})
    sel = sprint.selectable_buckets(CFG["target_weights"])
    assert sel[-1] == sprint.UNCLASSIFIED and len(set(sel)) == len(sel) and "기타" in sel and "리츠" in sel


def _kw(**over):
    base = dict(cfg=CFG, toss_items=[{"name": "가짜토스A", "value": 600_000.0, "pnl_pct": 5.0}],
                toss_as_of=datetime(2026, 12, 6, 20, 0), isa_snapshot=_snap(datetime(2026, 12, 5)),
                isa_holdings=[{"name": "가짜지수A", "value": 3_900_000.0, "pnl": 300_000.0}], mapping=MAP, today=date(2026, 12, 6))
    base.update(over)
    return base


def test_summary_basis_unclassified_gate_and_new_fields():
    s = sprint.compute_summary(**_kw(), toss_cash=500_000.0)
    assert s["weights_basis"]["value"] == 5_000_000.0 and s["weights_basis"]["includes_cash"] is True
    assert "토스 현금만" in s["weights_basis"]["cash_note"] and "ISA 예수금 빠짐" in s["weights_basis"]["cash_note"]
    assert s["unclassified_pct"] == 12.0 and s["unclassified_gate"] == {"gate_pct": 10.0, "suppressed": True}
    assert s["advice"]["suppressed"] is True and s["advice"]["lines"] == []
    assert all("분모: 보유 평가 + 토스 주문 가능 현금" in v["detail"] for v in s["rules"]["violations"] if v["rule"] in ("single", "bucket"))
    s2 = sprint.compute_summary(**_kw(cfg={**CFG, "unclassified_gate_pct": 20.0}), toss_cash=500_000.0)
    assert s2["unclassified_gate"]["suppressed"] is False and s2["advice"]["lines"]
    cash_line = next(x for x in s2["advice"]["lines"] if x["bucket"] == "현금")
    assert cash_line["kind"] == "cash" and cash_line["current_pct"] == 10.0 and "ISA 예수금 빠짐" in cash_line["text"]
    f = sprint.compute_summary(**_kw(), toss_cash=None)
    assert f["weights_basis"]["includes_cash"] is False and f["weights_basis"]["value"] == 4_500_000.0
    assert "현금" not in {w["bucket"] for w in f["weights"]}      # 현금 조회 실패면 현금 줄 · 「적습니다」 줄을 내지 않는다
    assert [x["rate_pct"] for x in s["required_monthly"]["rows"][:2]] == [0.0, 4.0]


def test_concentration_and_isa_vs_paid():
    pos = [{"name": n, "value": v} for n, v in (("가짜지수A", 50.0), ("가짜지수B", 30.0), ("가짜채권", 10.0), ("가짜채권", 10.0))]
    c = sprint.build_concentration(pos, MAP, 100.0)
    assert c["top1_pct"] == 50.0 and c["top5_pct"] == 100.0 and c["risk_groups_pending"] is False
    assert {g["group"]: g["pct"] for g in c["risk_groups"]} == {"미국 주식": 80.0, "채권": 20.0}
    pend = sprint.build_concentration(pos + [{"name": "모르는종목", "value": 10.0}], MAP, 110.0)
    assert pend["risk_groups"] is None and pend["risk_groups_pending"] is True and "보류" in pend["pending_note"]
    s = sprint.compute_summary(**_kw(), toss_cash=None)
    v = s["isa_vs_paid"]
    assert v["diff"] == 3_900_000.0 - 7_000_000.0 and "손익이 아닌" in v["note"] and "예수금 빠짐" in v["note"]
    assert "손익" not in v["label"]


def test_new_fields_not_in_weekly_body():
    s = sprint.compute_summary(**_kw(), toss_cash=500_000.0)
    _, body, _ = sprint.weekly_message(s)
    for bad in ("3,900,000", "3900000", "7000000", "집중", "필요한 매달", "분모"):
        assert bad not in body


@pytest.mark.asyncio
async def test_bucket_name_not_in_list_is_rejected_and_generic_accepted(client):
    r = await client.put("/api/v1/account/sprint/buckets", headers=H, json={"rows": [{"name": "가짜지수A", "bucket": "오타 묶음"}]})
    assert r.status_code == 422 and r.json()["detail"]["invalid"] == ["오타 묶음"]
    r = await client.put("/api/v1/account/sprint/buckets", headers=H, json={"rows": [{"name": "가짜지수A", "bucket": "커버드콜"}]})
    assert r.status_code == 200
    b = (await client.get("/api/v1/account/sprint/buckets", headers=H)).json()
    assert "커버드콜" in b["buckets"] and "리츠" in b["generic_buckets"]


@pytest.mark.asyncio
async def test_gate_setting_is_editable_and_validated(client):
    assert (await client.put("/api/v1/account/sprint/settings", json={"unclassified_gate_pct": 15}, headers=H)).json()["unclassified_gate_pct"] == 15
    assert (await client.put("/api/v1/account/sprint/settings", json={"unclassified_gate_pct": 0}, headers=H)).status_code == 422
    assert (await client.put("/api/v1/account/sprint/settings", json={"unclassified_gate_pct": 101}, headers=H)).status_code == 422
    s = (await client.get("/api/v1/account/sprint/summary", headers=H)).json()
    assert s["settings"]["unclassified_gate_pct"] == 15 and s["settings"]["rates_pct"] == [4.0, 8.0, 12.0]
