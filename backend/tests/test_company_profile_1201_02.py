"""1201-02 · 종목 화면 기업 정보 (kr_company_profile) · 「새 계획으로」 서버 쪽.

시험 자료의 코드 · 이름 · 숫자는 모두 지어낸 값이다 (공개 저장소 · 교훈 #27).
칸 이름(Code · Marcap · Stocks · est_dt · corp_eng_name …)과 날짜 모양만 12/01 실제 응답 그대로다.
"""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select

from backend.services import company_profile as cp

TOKEN = "company_profile_test_token_32chars0"
H = {"X-API-Token": TOKEN}
OK_ORIGIN = {"Origin": "http://localhost:4000"}

CODE_A, CODE_B, CODE_C = "999901", "999902", "999903"


def _desc_rows(n: int = cp.MIN_ROWS) -> list[dict]:
    rows = [{"Code": f"{900000 + i:06d}", "Name": f"가짜회사{i}", "Market": "KOSDAQ"} for i in range(n)]
    rows[:0] = [
        {"Code": CODE_A, "Name": "가짜에이", "Market": "KOSDAQ", "Sector": "가짜소속부", "Industry": "가짜 업종 공급업",
         "Products": "가짜 제품 하나, 가짜 제품 둘", "ListingDate": datetime(2001, 2, 3), "SettleMonth": "12월",
         "Representative": "홍길동, 김가짜", "HomePage": "http://www.example.com", "Region": "가짜시"},
        {"Code": CODE_B, "Name": "가짜비", "Market": "KOSPI", "Sector": float("nan"), "Industry": "가짜 제조업",
         "Products": float("nan"), "ListingDate": float("nan"), "SettleMonth": "03월", "Representative": float("nan"),
         "HomePage": "javascript:alert(1)", "Region": "가짜도"},
        {"Code": "12345", "Name": "다섯자리", "Market": "KOSDAQ"},           # 6자리 아님 → 버림
        {"Code": "ABCDEF", "Name": "문자코드", "Market": "KOSDAQ"},          # 숫자 없음 → 버림
        {"Code": "9999Z0", "Name": "새모양코드", "Market": "KOSDAQ"},        # 영문 섞인 새 코드 모양 → 받음
    ]
    return rows


def _caps():
    return "2026-11-27", [
        {"Code": CODE_A, "Close": "5000", "Marcap": 100_000_000_000, "Stocks": 20_000_000},
        {"Code": CODE_B, "Close": "1000", "Marcap": 999_000_000_000, "Stocks": 20_000_000},   # 검산 어긋남 → 버림
        {"Code": CODE_C, "Close": "-", "Marcap": float("nan"), "Stocks": 1_000},                # 값 없음 → 버림
    ]


def _corp():
    return {CODE_A: ("00000001", "Gajja A Inc."), CODE_B: ("00000002", None)}


class FakeDart:
    def __init__(self, limit_after: int | None = None):
        self.calls: list[str] = []
        self.limit_after = limit_after

    async def __call__(self, corp_code: str):
        if self.limit_after is not None and len(self.calls) >= self.limit_after:
            raise cp.DartRateLimited("020")
        self.calls.append(corp_code)
        if corp_code == "00000001":
            return {"status": "000", "est_dt": "19991013", "corp_name_eng": "Other Name", "ceo_nm": "다른 대표"}
        return {"status": "013", "message": "조회된 데이타가 없습니다."}


@pytest_asyncio.fixture
async def db():
    from backend.services.db import get_session, init_db
    from backend.services.models import KrCompanyProfile

    await init_db()
    async with get_session() as s:
        await s.execute(delete(KrCompanyProfile))
    yield
    async with get_session() as s:
        await s.execute(delete(KrCompanyProfile))


async def _count() -> int:
    from backend.services.db import get_session
    from backend.services.models import KrCompanyProfile

    async with get_session() as s:
        return (await s.execute(select(func.count()).select_from(KrCompanyProfile))).scalar() or 0


async def _refresh(**kw):
    args = dict(fetch_desc=_desc_rows, fetch_caps=_caps, fetch_corp=_corp, fetch_one=FakeDart(), sleep_sec=0, dart_on=True)
    args.update(kw)
    return await cp.refresh_profiles(**args)


# ── 값 다듬기 ────────────────────────────────────────────────────────────

def test_ymd_and_homepage_rules():
    assert cp._ymd("19991013") == "1999-10-13"
    assert cp._ymd("2001-02-03") == "2001-02-03"
    assert cp._ymd(datetime(2001, 2, 3)) == "2001-02-03"
    assert cp._ymd("") is None and cp._ymd("2001-13-40") is None and cp._ymd(float("nan")) is None
    assert cp.homepage_url("www.example.com") == "http://www.example.com"
    assert cp.homepage_url("https://example.com/a") == "https://example.com/a"
    for bad in ("javascript:alert(1)", "data:text/html,x", "ftp://example.com", "가짜", "", None, "http://a b"):
        assert cp.homepage_url(bad) is None, bad


def test_clean_rows_keep_only_six_digit_codes_and_checked_caps():
    d = cp.clean_desc_rows(_desc_rows(3))
    assert CODE_A in d and CODE_B in d and "9999Z0" in d and "12345" not in d and "ABCDEF" not in d
    assert d[CODE_A]["listing_date"] == "2001-02-03" and d[CODE_A]["dept"] == "가짜소속부"
    assert d[CODE_B]["representative"] is None and d[CODE_B]["listing_date"] is None
    caps = cp.clean_cap_rows(_caps()[1])
    assert caps == {CODE_A: (100_000_000_000, 20_000_000)}


def test_parse_corp_xml_takes_listed_rows_and_refuses_doctype():
    xml = ("<result><list><corp_code>00000001</corp_code><corp_name>가짜</corp_name><corp_eng_name>Gajja</corp_eng_name>"
           "<stock_code>999901</stock_code><modify_date>20260101</modify_date></list>"
           "<list><corp_code>00000009</corp_code><corp_name>비상장</corp_name><corp_eng_name></corp_eng_name>"
           "<stock_code> </stock_code><modify_date>20260101</modify_date></list></result>").encode()
    assert cp.parse_corp_xml(xml) == {"999901": ("00000001", "Gajja")}
    assert cp.parse_corp_xml(b"<?xml version='1.0'?><!DOCTYPE x [<!ENTITY e SYSTEM 'file:///x'>]><result/>") == {}


# ── 채우기 ───────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_refresh_fills_table_and_dart_est_date(db):
    dart = FakeDart()
    stats = await _refresh(fetch_one=dart)
    assert stats["desc"] == cp.MIN_ROWS + 3 and stats["inserted"] == cp.MIN_ROWS + 3
    assert stats["caps"] == 1 and stats["cap_as_of"] == "2026-11-27"
    assert sorted(dart.calls) == ["00000001", "00000002"]            # 고유번호가 있는 두 곳만
    a = await cp.read_profile(CODE_A)
    assert a["name"] == "가짜에이" and a["market"] == "KOSDAQ" and a["industry"] == "가짜 업종 공급업"
    assert a["market_cap_krw"] == 100_000_000_000 and a["shares"] == 20_000_000 and a["cap_as_of"] == "2026-11-27"
    assert a["est_date"] == "1999-10-13" and a["name_eng"] == "Gajja A Inc."    # 영문 이름은 corpCode 값이 먼저
    assert a["representative"] == "홍길동, 김가짜" and a["homepage"] == "http://www.example.com"
    assert a["dart_as_of"] and a["krx_as_of"]
    b = await cp.read_profile(CODE_B)
    assert b["homepage"] is None and b["market_cap_krw"] is None and b["est_date"] is None and b["dart_as_of"] is None
    assert await cp.read_profile("999999") is None


@pytest.mark.asyncio
async def test_refresh_second_run_skips_recent_dart_and_keeps_old_cap_when_cap_fails(db):
    await _refresh()
    dart = FakeDart()

    def broken_caps():
        raise RuntimeError("network")

    stats = await _refresh(fetch_one=dart, fetch_caps=broken_caps)
    assert dart.calls == []                                           # 30일 안에 받은 곳은 다시 부르지 않음
    assert any("시가총액" in n for n in stats["notes"])
    a = await cp.read_profile(CODE_A)
    assert a["market_cap_krw"] == 100_000_000_000 and a["cap_as_of"] == "2026-11-27"   # 이전 값 유지


@pytest.mark.asyncio
async def test_refresh_too_small_listing_leaves_table_untouched(db):
    await _refresh()
    before = await _count()
    with pytest.raises(cp.ListingTooSmall):
        await _refresh(fetch_desc=lambda: _desc_rows(10))
    assert await _count() == before


@pytest.mark.asyncio
async def test_dart_cap_and_rate_limit_stop_calls(db):
    dart = FakeDart()
    stats = await _refresh(fetch_one=dart, dart_cap=1)
    assert len(dart.calls) == 1 and stats["dart_called"] == 1
    limited = FakeDart(limit_after=0)
    from backend.services.db import get_session
    from backend.services.models import KrCompanyProfile

    async with get_session() as s:                                   # 둘 다 다시 받을 때가 됐다고 만든다
        for code in (CODE_A, CODE_B):
            row = await s.get(KrCompanyProfile, code)
            row.dart_fetched_at = datetime.utcnow() - timedelta(days=cp.DART_REFRESH_DAYS + 1)
    stats = await _refresh(fetch_one=limited)
    assert limited.calls == [] and any("020" in n for n in stats["notes"])


@pytest.mark.asyncio
async def test_no_dart_key_means_no_dart_calls(db):
    dart = FakeDart()

    def corp_should_not_run():
        raise AssertionError("키가 없으면 corpCode 를 부르지 않음")

    await _refresh(fetch_one=dart, fetch_corp=corp_should_not_run, dart_on=False)
    assert dart.calls == []
    assert (await cp.read_profile(CODE_A))["est_date"] is None


@pytest.mark.asyncio
async def test_startup_fill_never_runs_under_pytest(db, monkeypatch):
    assert cp.startup_fill_allowed() is False
    monkeypatch.setattr(cp, "refresh_profiles", lambda **k: pytest.fail("시험에서는 시작 채움이 돌면 안 됨"))
    assert await cp.fill_on_start() is None


# ── 잡 등록 (cron 서비스 · 교훈 #3) ───────────────────────────────────────

def test_company_job_registered_in_cron_service_with_grace():
    from apscheduler.triggers.cron import CronTrigger

    from backend.scheduler.cron import build_scheduler
    from backend.services.job_watch import GRACE_DEFAULT

    s = build_scheduler()
    job = s.get_job("company_profiles_daily")
    assert job is not None and isinstance(job.trigger, CronTrigger)
    assert job.misfire_grace_time == GRACE_DEFAULT and job.coalesce is True
    f = {x.name: str(x) for x in job.trigger.fields}
    assert (f["hour"], f["minute"], f["day_of_week"]) == ("18", "30", "mon-fri")


def test_company_job_is_not_in_api_process():
    """교훈 #29 · 무거운 받기는 API 프로세스(main.py)에서 돌리지 않는다."""
    from pathlib import Path

    src = (Path(__file__).resolve().parents[1] / "api" / "main.py").read_text()
    assert "company_profile" not in src


# ── 종목 화면 API · 비로그인 바깥 호출 0 · 열린 계획 ─────────────────────

@pytest_asyncio.fixture
async def client(db, monkeypatch):
    from backend.tests.plan_fakes import PLAN_TABLES
    from backend.services.db import get_session

    monkeypatch.setenv("SNIPER_API_TOKEN", TOKEN)
    async with get_session() as s:
        for m in PLAN_TABLES:
            await s.execute(delete(m))
    await _refresh()
    from backend.api.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    async with get_session() as s:
        for m in PLAN_TABLES:
            await s.execute(delete(m))


def _block_outbound(monkeypatch):
    import httpx

    def fail(*a, **k):
        pytest.fail("외부 HTTP 호출 금지")

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", fail)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", fail)
    monkeypatch.setattr(cp, "fetch_krx_desc", lambda: pytest.fail("요청 때 KRX 목록을 받으면 안 됨"))
    monkeypatch.setattr(cp, "fetch_krx_caps", lambda *a: pytest.fail("요청 때 시가총액 파일을 받으면 안 됨"))
    monkeypatch.setattr(cp, "fetch_corp_map", lambda: pytest.fail("요청 때 corpCode 를 받으면 안 됨"))

    async def no_company(*a, **k):
        pytest.fail("요청 때 DART 를 부르면 안 됨")

    monkeypatch.setattr(cp, "fetch_company", no_company)
    try:
        import requests

        monkeypatch.setattr(requests.Session, "request", lambda *a, **k: pytest.fail("requests 호출 금지"))
    except ImportError:
        pass


@pytest.mark.asyncio
async def test_anon_sees_company_without_outbound_calls(client, monkeypatch):
    _block_outbound(monkeypatch)
    r = await client.get(f"/api/v1/stock/{CODE_A}")
    assert r.status_code == 200
    b = r.json()
    assert b["is_admin"] is False and b["open_plan"] is None
    c = b["company"]
    assert c["market_cap_krw"] == 100_000_000_000 and c["est_date"] == "1999-10-13" and c["industry"] == "가짜 업종 공급업"
    assert b["market_label"] == "KOSDAQ"                              # 허용 목록 밖이어도 기업 정보 표의 시장 이름
    assert b["name"] == "가짜에이"


@pytest.mark.asyncio
async def test_missing_row_gives_null_company_and_us_has_none(client, monkeypatch):
    _block_outbound(monkeypatch)
    assert (await client.get("/api/v1/stock/999999")).json()["company"] is None
    assert (await client.get("/api/v1/stock/TESTA")).json()["company"] is None


@pytest.mark.asyncio
async def test_open_plan_admin_only_includes_draft_and_skips_closed(client, monkeypatch):
    _block_outbound(monkeypatch)
    from backend.execution.plan.models import Plan
    from backend.services.db import get_session

    async with get_session() as s:
        s.add(Plan(mode="live", source="manual", symbol=CODE_A, state="CANCELLED", revision=1))
        s.add(Plan(mode="live", source="manual", symbol=CODE_B, state="CLOSED", revision=1))
    assert (await client.get(f"/api/v1/stock/{CODE_A}", headers=H)).json()["open_plan"] is None
    async with get_session() as s:
        p = Plan(mode="live", source="manual", symbol=CODE_A, state="DRAFT", revision=1)
        s.add(p)
        await s.flush()
        pid = p.id
    admin = (await client.get(f"/api/v1/stock/{CODE_A}", headers=H)).json()
    assert admin["open_plan"] == {"id": pid, "state": "DRAFT"}
    assert (await client.get(f"/api/v1/stock/{CODE_A}")).json()["open_plan"] is None       # 비로그인에는 안 보임
    assert (await client.get(f"/api/v1/stock/{CODE_B}", headers=H)).json()["open_plan"] is None


# ── 「새 계획으로」 가 보내는 요청 그대로 · 초안만 · 주문 없음 · 국내는 승인 막음 ───────────

@pytest.mark.asyncio
async def test_new_plan_button_request_makes_draft_only(client):
    from backend.execution.plan.models import Plan, PlanLeg, PlanRequest
    from backend.services.db import get_session

    body = {"symbol": CODE_A, "mode": "live", "source": "manual", "params": {}}
    assert (await client.post("/api/v1/plans", json=body)).status_code == 401          # 로그인 없이는 안 됨
    r = await client.post("/api/v1/plans", json=body, headers=H)
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert plan["state"] == "DRAFT" and plan["symbol"] == CODE_A and plan["mode"] == "live" and plan["approved_at"] is None
    async with get_session() as s:
        assert (await s.execute(select(func.count()).select_from(PlanLeg))).scalar() == 0       # 주문 다리 없음
        assert (await s.execute(select(func.count()).select_from(PlanRequest))).scalar() == 0   # 실행기 요청 없음
        assert (await s.execute(select(Plan.state).where(Plan.id == plan["id"]))).scalar() == "DRAFT"


@pytest.mark.asyncio
async def test_kr_draft_cannot_be_approved_but_us_draft_passes_symbol_check(client, monkeypatch):
    from backend.execution.plan import state
    from backend.execution.plan.engine import KR_APPROVAL_BLOCK, is_kr_symbol
    from backend.services.db import get_session
    from backend.tests.plan_fakes import FakeRaw, make_engine

    monkeypatch.setenv("PLAN_SWITCH_PATH", "/nonexistent/plan_switches.json")
    monkeypatch.setenv("PLAN_MAX_ORDER_USD", "1000")
    monkeypatch.setenv("PLAN_TOTAL_CAP_USD", "5000")
    assert is_kr_symbol(CODE_A) and is_kr_symbol("9999Z0")
    assert not is_kr_symbol("TESTA") and not is_kr_symbol("12345") and not is_kr_symbol("TESTAB")
    eng = make_engine(FakeRaw("10"))
    params = {"buy_watch": 1.0, "buy_order": 1.0, "qty": 6}
    async with get_session() as s:
        kr = await eng.create_draft(s, symbol=CODE_A, mode="paper", params=dict(params))
        assert await eng.approval_block_reason(s, kr) == KR_APPROVAL_BLOCK
        with pytest.raises(state.TransitionError):
            await eng.approve(s, kr, by="대표")
        assert kr.state == state.DRAFT
        us = await eng.create_draft(s, symbol="TESTA", mode="paper", params=dict(params))
        assert await eng.approval_block_reason(s, us) is None


def test_cron_logging_hides_dart_key(caplog):
    """1201-02 Fable 막음 ㄱ: cron 프로세스도 httpx · httpcore 를 WARNING 으로 올리고 키 모양을 가린다 (가짜 키만 씀)."""
    import logging

    from backend.scheduler.cron import setup_cron_logging

    setup_cron_logging()
    assert logging.getLogger("httpx").level >= logging.WARNING
    assert logging.getLogger("httpcore").level >= logging.WARNING
    fake = "FAKEKEY_NOT_REAL_0000"
    with caplog.at_level(logging.WARNING, logger="httpx"):
        # httpx 와 같은 모양: 주소 전체가 인자 하나로 들어온다
        logging.getLogger("httpx").warning("HTTP Request: %s %s", "GET", f"https://example.invalid/api/company.json?crtfc_key={fake}&corp_code=00000001")
    assert caplog.records
    assert all(fake not in r.getMessage() for r in caplog.records)


def test_desc_file_falls_back_to_earlier_date_when_today_missing():
    """교훈 #30 · 그날 종목 설명 파일은 15시대에 올라온다. 장 중(404)에는 앞 날짜 파일을 쓴다. 자료는 지어낸 값."""
    from datetime import date

    header = "﻿,Code,Name,Market,ListingDate\n"
    body = "".join(f"{i},{900000 + i:06d},가짜회사{i},KOSDAQ,2001-02-03\n" for i in range(cp.MIN_ROWS))

    class R:
        def __init__(self, code, text=""):
            self.status_code, self.content = code, text.encode("utf-8")

    asked: list[str] = []

    def get(url):
        asked.append(url)
        return R(200, header + body) if url.endswith("2026-01-04.csv") else R(404)

    rows = cp.fetch_krx_desc(today=date(2026, 1, 6), get=get)
    assert [u.rsplit("/", 1)[1] for u in asked] == ["2026-01-06.csv", "2026-01-05.csv", "2026-01-04.csv"]
    assert len(rows) == cp.MIN_ROWS and rows[0]["Code"] == "900000"
    assert len(cp.clean_desc_rows(rows)) == cp.MIN_ROWS


def test_desc_file_none_found_returns_empty():
    from datetime import date

    class R:
        status_code, content = 404, b""

    assert cp.fetch_krx_desc(today=date(2026, 1, 6), get=lambda u: R()) == []
