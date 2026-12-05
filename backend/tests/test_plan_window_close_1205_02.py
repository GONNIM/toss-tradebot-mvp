"""1205-02 막음 1 · 실행기는 「매수 대기」에서 진입 창 끝이 아니라 매수 마감 시각만 보고 매수를 취소한다 (지금 동작 기록).
그래서 화면이 진입 창 끝을 저장할 때 매수 마감도 같은 시각으로 보낸다. 자료는 모두 지어낸 값이다."""
from __future__ import annotations

from backend.execution.plan import state
from backend.execution.plan.engine import params_of, set_params
from backend.execution.plan.models import Plan
from backend.services.db import get_session
from backend.tests.plan_fakes import FakeRaw, make_engine, plan_db  # noqa: F401
from backend.tests.test_plan_window_end_1204_02 import PARAMS, mk, snap, tick


async def test_w1_armed_past_window_end_without_close_stays(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, alerts=[])
    pid = await mk(eng, raw, plan_state=state.ENTRY_ARMED)       # 창 끝 14:00 · 시계 15:00 · 매수 마감 없음
    await tick(eng, pid, 4)
    st, legs, _ = await snap(pid)
    assert st == state.ENTRY_ARMED and list(legs.values()) == ["WATCHING"]
    assert [c for c in raw.calls if c[0] == "cond_cancel"] == []


async def test_w2_armed_close_equals_window_end_cancels_once_and_ends(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, alerts=[])
    pid = await mk(eng, raw, plan_state=state.ENTRY_ARMED)
    async with get_session() as s:
        p = await s.get(Plan, pid)
        d = params_of(p)
        d["entry_close_at"] = PARAMS["entry_window_end"]
        set_params(p, d)
        await s.commit()
    await tick(eng, pid, 4)
    st, legs, _ = await snap(pid)
    assert st == state.CANCELLED
    assert len([c for c in raw.calls if c[0] == "cond_cancel"]) == 1


async def test_w3_armed_past_window_end_close_not_yet_stays(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, alerts=[])
    pid = await mk(eng, raw, plan_state=state.ENTRY_ARMED)       # 창 끝 14:00 · 시계 15:00
    async with get_session() as s:
        p = await s.get(Plan, pid)
        d = params_of(p)
        d["entry_close_at"] = "2026-11-20T16:00:00"             # 매수 마감은 아직 안 지남
        set_params(p, d)
        await s.commit()
    await tick(eng, pid, 4)
    st, legs, _ = await snap(pid)
    assert st == state.ENTRY_ARMED and list(legs.values()) == ["WATCHING"]
    assert [c for c in raw.calls if c[0] == "cond_cancel"] == []
