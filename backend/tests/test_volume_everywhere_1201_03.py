"""1201-03 · 가격 그림이 나오는 모든 곳에 거래량 막대 — 서버 쪽 시험.

종목 기호 · 가격 · 거래량은 모두 지어낸 값이다 (실제 응답 · 실제 종목 아님 · 교훈 #27).
시각은 시험 안에서 고정한다.
"""
from __future__ import annotations

from datetime import date, datetime, timezone

import pandas as pd
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from backend.discovery.sector_leaders.backtest import monthly_volume_sum
from backend.services import holdings_swing as hs
from backend.services.models import HoldingHorizon, HoldingSnapshot, KrxDailyCandle, SwingLongClose
from backend.tests.test_holdings_swing import NOW, TODAY, US, _add, _days, _hold

TOKEN = "volume_everywhere_test_token_32ch"
KR_FAKE = "990001"


@pytest.fixture
async def clean(monkeypatch):
    from backend.services.db import get_session, init_db

    monkeypatch.setenv("SNIPER_API_TOKEN", TOKEN)
    await init_db()
    async with get_session() as s:
        for m in (HoldingSnapshot, HoldingHorizon, SwingLongClose):
            await s.execute(delete(m))
        await s.execute(delete(KrxDailyCandle).where(KrxDailyCandle.ticker == KR_FAKE))
    yield


@pytest.fixture
async def http(clean):
    from backend.api.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


# ── 받은 행 다듬기 ─────────────────────────────────────────────────

def test_long_rows_accepts_two_and_three_columns_and_cleans_volume():
    d1, d2, d3 = date(2026, 11, 2), date(2026, 11, 3), date(2026, 11, 4)
    assert hs._long_rows([(d2, 11.0), (d1, 10.0)]) == [(d1, 10.0, None), (d2, 11.0, None)]
    rows = hs._long_rows([(d1, 10.0, 500.0), (d2, 0.0, 9.0), (d3, 12.0, float("nan"))])
    assert rows == [(d1, 10.0, 500.0), (d3, 12.0, None)]          # 종가 0 은 빼고 · NaN 거래량은 None
    assert hs._long_rows([(d1, 10.0, -1)]) == [(d1, 10.0, None)]  # 음수 거래량도 None


def test_frame_rows_v_reads_volume_column_and_keeps_close_rules():
    idx = pd.to_datetime(["2026-11-02", "2026-11-03", "2026-11-04"])
    df = pd.DataFrame({"종가": [1000.0, 0.0, 1010.0], "거래량": [700, 800, None]}, index=idx)
    rows = hs._frame_rows_v(df, date(2026, 11, 1), date(2026, 11, 30))
    assert rows == [(date(2026, 11, 2), 1000.0, 700.0), (date(2026, 11, 4), 1010.0, None)]
    no_vol = pd.DataFrame({"종가": [1000.0]}, index=pd.to_datetime(["2026-11-02"]))
    assert hs._frame_rows_v(no_vol, date(2026, 11, 1), date(2026, 11, 30)) == [(date(2026, 11, 2), 1000.0, None)]
    # 종가만 읽는 옛 함수는 그대로 (공식 종가 잡이 씀)
    assert hs._frame_rows(df, date(2026, 11, 1), date(2026, 11, 30)) == [(date(2026, 11, 2), 1000.0), (date(2026, 11, 4), 1010.0)]


def test_swing_long_close_has_volume_column_and_added_columns_entry():
    from backend.services import db

    assert "volume" in SwingLongClose.__table__.columns.keys()
    assert SwingLongClose.__table__.columns["volume"].nullable
    assert ("swing_long_close", "volume", "FLOAT") in db._ADDED_COLUMNS


# ── 보유 카드 · VIP 그림에 v ─────────────────────────────────────────

@pytest.mark.asyncio
async def test_fill_long_closes_stores_volume_and_cards_chart_carries_v(clean):
    await _add(_hold(US, "US", TODAY, cur="USD"))
    days = _days(30)

    async def fetch(market, t):
        return [(d, 10.0 + (i % 3), 1000.0 + i) for i, d in enumerate(days)]

    r = await hs.fill_long_closes("US", NOW, fetch)
    assert r["rows"] == 30 and r["failures"] == 0
    from backend.services.db import get_session

    async with get_session() as s:
        rows = (await s.execute(select(SwingLongClose).order_by(SwingLongClose.trade_date))).scalars().all()
        assert [x.volume for x in rows] == [1000.0 + i for i in range(30)]
        cards = await hs.build_cards(s, TODAY)
    chart = cards[0]["chart"]
    assert chart["daily"][-1]["v"] == 1029 and chart["daily"][0]["v"] == 1000


@pytest.mark.asyncio
async def test_old_rows_without_volume_give_null_v(clean):
    """옛 행(volume null) → v 는 null · 화면은 「거래량 자료가 없습니다」 (그림은 그대로)."""
    await _add(_hold(US, "US", TODAY, cur="USD"))
    await _add(*[SwingLongClose(market="US", ticker=US, trade_date=d, close=10.0, source="yfinance close") for d in _days(10)])
    from backend.services.db import get_session

    async with get_session() as s:
        cards = await hs.build_cards(s, TODAY)
    assert all(p["v"] is None for p in cards[0]["chart"]["daily"])


@pytest.mark.asyncio
async def test_vip_chart_only_uses_stored_volume(clean):
    from backend.services import vip_tabs
    from backend.services.db import get_session

    days = _days(10)
    await _add(*[SwingLongClose(market="US", ticker=US, trade_date=d, close=10.0 + i, volume=50.0 + i, source="yfinance close")
                 for i, d in enumerate(days)])
    async with get_session() as s:
        ch = await vip_tabs._chart_only(s, "US", US, NOW)
    assert [p["v"] for p in ch["daily"]] == [50 + i for i in range(10)]


# ── 섹터 분석 월 거래량 ────────────────────────────────────────────

def test_monthly_volume_sum_rule():
    out = monthly_volume_sum([("2026-09-29", 10.0), ("2026-09-30", 5.0), ("2026-10-01", 7.0), ("2026-10-02", None),
                              ("2026-11-03", 3.0)])
    assert out == {"2026-09": 15.0, "2026-10": None, "2026-11": 3.0}   # 빈 날이 있는 달은 합계를 내지 않는다
    assert monthly_volume_sum([]) == {}


@pytest.mark.asyncio
async def test_monthly_volume_endpoint_is_login_only_and_analysis_response_unchanged(http):
    await _add(*[KrxDailyCandle(ticker=KR_FAKE, date=d, open=1.0, high=1.0, low=1.0, close=c, volume=v)
                 for d, c, v in [("2026-09-30", 100.0, 10.0), ("2026-10-01", 101.0, 20.0), ("2026-10-02", 102.0, 30.0)]])
    r = await http.get(f"/api/v1/sector-leaders/tickers/{KR_FAKE}/monthly-volume")
    assert r.status_code == 401                                         # 비로그인은 거래량을 받지 못한다
    r = await http.get(f"/api/v1/sector-leaders/tickers/{KR_FAKE}/monthly-volume", headers={"X-API-Token": TOKEN})
    assert r.status_code == 200
    assert r.json()["months"] == [{"month": "2026-09", "volume": 10.0}, {"month": "2026-10", "volume": 50.0}]
    # 비로그인 분석 응답의 모양: 월말 종가 점에 거래량 칸이 없다 (스키마 그대로)
    from backend.api.schemas import PriceSeriesPoint, TickerAnalysisResponse

    assert set(PriceSeriesPoint.model_fields) == {"date", "close", "return_pct"}
    assert "volume" not in "".join(TickerAnalysisResponse.model_fields)
