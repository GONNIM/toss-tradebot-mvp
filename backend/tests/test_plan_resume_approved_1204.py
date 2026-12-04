"""1204-01 · 정지된 승인 계획을 재개하면 승인됨으로 돌아간다 · start_entry 는 진입 창을 본다.

엔진 시계는 2026-11-20 15:00(UTC · plan_fakes 기본값)이다. 자료는 모두 지어낸 값이다.
"""
from __future__ import annotations

from sqlalchemy import select

from backend.execution.plan import state
from backend.execution.plan.models import Plan, PlanEvent, PlanLeg
from backend.services.db import get_session
from backend.tests.plan_fakes import D, FakeRaw, make_engine, plan_db  # noqa: F401

PARAMS = {"buy_watch": 9.5, "buy_order": 9.5, "qty": 60, "ladder_pcts": [0.03, 0.05, 0.07]}
PAST = "2026-11-20T14:00:00"      # 엔진 시계보다 앞
FUTURE = "2026-11-27T20:00:00"    # 엔진 시계보다 뒤


async def mk(eng, *, extra=None, source="manual", with_leg=False, raw=None):
    async with get_session() as s:
        p = await eng.create_draft(s, symbol="TESTA", mode="live", params=dict(PARAMS, **(extra or {})), source=source)
        p.state = state.APPROVED
        if with_leg:
            raw.conds["B1"] = dict(id="B1", status="WATCHING", symbol="TESTA", side="BUY", qty=60, watch=D("9.5"),
                                   order=D("9.5"), client_id="c", order_id=None, filled=0, remaining=60, avg=None, expire="x")
            s.add(PlanLeg(plan_id=p.id, role="buy", seq=1, side="BUY", qty=60, watch_price=9.5, order_price=9.5,
                          status="WATCHING", kind="cond", toss_id="B1", client_order_id="c"))
        await s.commit()
        return p.id


async def tick(eng, pid, n=1):
    for _ in range(n):
        async with get_session() as s:
            await eng.tick_plan(s, await s.get(Plan, pid))
            await s.commit()


async def stop(eng, pid):
    async with get_session() as s:
        await eng.stop_plan(s, await s.get(Plan, pid))
        await s.commit()


async def resume(eng, pid):
    async with get_session() as s:
        res = await eng.resume_plan(s, await s.get(Plan, pid))
        await s.commit()
        return res


async def st(pid):
    async with get_session() as s:
        p = await s.get(Plan, pid)
        ev = [(e.kind, e.detail) for e in await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid))]
        return p.state, ev


def buys(raw):
    return [c for c in raw.calls if c[0] in ("cond_create", "limit_create") and c[1] == "BUY"]


def test_transition_table_allows_halted_to_approved():
    assert state.can_transition(state.HALTED, state.APPROVED)


async def test_resume_without_prev_state_falls_back_to_holding(plan_db):
    eng = make_engine(FakeRaw())
    async with get_session() as s:
        p = await eng.create_draft(s, symbol="TESTA", mode="live", params=dict(PARAMS), source="manual")
        p.state, p.prev_state = state.HALTED, None
        assert await state.resume(s, p) == state.HOLDING


async def test_r1_switch_on_stop_resume_goes_back_to_approved_then_buys_once(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, switches=lambda: {"live": False, "paper": False})
    pid = await mk(eng)
    await tick(eng, pid)                      # 스위치 꺼짐 · 승인됨에서 기다림
    await stop(eng, pid)
    assert (await st(pid))[0] == state.HALTED
    eng.switches = lambda: {"live": True, "paper": True}
    assert await resume(eng, pid) == state.APPROVED
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.ENTRY_ARMED
    assert len(buys(raw)) == 1


async def test_r2_switch_off_resume_waits_without_order(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, switches=lambda: {"live": False, "paper": False})
    pid = await mk(eng)
    await stop(eng, pid)
    await resume(eng, pid)
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.APPROVED
    assert buys(raw) == []


async def test_r3_fill_while_halted_resumes_to_holding(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, with_leg=True, raw=raw)
    async with get_session() as s:            # 정지 직전 체결 · 정지 API 는 상태만 바꾼다
        await state.halt(s, await s.get(Plan, pid), "계획 정지 (화면)")
        await s.commit()
    raw.conds["B1"].update(status="CANCELED", filled=5, avg=D("9.5"), remaining=55)
    raw.acct = 5
    await tick(eng, pid, 2)
    assert await resume(eng, pid) == state.HOLDING
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.HOLDING
    assert len(buys(raw)) == 0


async def test_r4a_stop_cancels_buy_leg_then_resume_buys_once(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, with_leg=True, raw=raw)
    await stop(eng, pid)
    assert any(c[0] == "cond_cancel" and c[1] == "B1" for c in raw.calls)
    await resume(eng, pid)
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.ENTRY_ARMED
    assert len(buys(raw)) == 1


async def test_r4b_leg_left_after_failed_cancel_no_new_buy(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, with_leg=True, raw=raw)
    async with get_session() as s:            # 취소가 토스 오류로 실패해 다리가 그대로 남은 정지
        await state.halt(s, await s.get(Plan, pid), "계획 정지 (화면)")
        await s.commit()
    await resume(eng, pid)
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.ENTRY_ARMED
    assert buys(raw) == []


async def test_w1_window_end_passed_on_resume_cancels_without_order(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": PAST, "entry_close_at": PAST})
    await stop(eng, pid)
    await resume(eng, pid)
    await tick(eng, pid, 3)
    s_, ev = await st(pid)
    assert s_ == state.CANCELLED
    assert not [c for c in raw.calls if c[0] in ("cond_create", "limit_create")]
    assert any("진입 창 끝" in d for _, d in ev)


async def test_w2_window_end_passed_switch_turned_on_cancels_without_order(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, switches=lambda: {"live": False, "paper": False})
    pid = await mk(eng, extra={"entry_window_end": PAST})
    await tick(eng, pid)
    assert (await st(pid))[0] == state.CANCELLED     # 스위치보다 먼저 본다 · 열린 계획으로 남지 않음
    eng.switches = lambda: {"live": True, "paper": True}
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.CANCELLED
    assert buys(raw) == []


async def test_w3_close_passed_window_open_arms_without_buy_then_retry(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": FUTURE, "entry_close_at": PAST})
    await stop(eng, pid)
    await resume(eng, pid)
    await tick(eng, pid)
    assert (await st(pid))[0] == state.ENTRY_ARMED
    await tick(eng, pid)
    assert (await st(pid))[0] == state.ENTRY_RETRY
    assert buys(raw) == []


async def test_w3b_close_passed_halt_again_from_armed_no_buy(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": FUTURE, "entry_close_at": PAST})
    await tick(eng, pid)                      # 매수 없이 ENTRY_ARMED
    assert (await st(pid))[0] == state.ENTRY_ARMED
    await stop(eng, pid)
    await resume(eng, pid)                    # 재개가 다시 걸기 표시를 켜도 마감 검사가 막는다
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.ENTRY_RETRY
    assert buys(raw) == []


async def test_w4_inside_window_buys_once(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": FUTURE, "entry_close_at": FUTURE})
    await tick(eng, pid, 2)
    assert (await st(pid))[0] == state.ENTRY_ARMED
    assert len(buys(raw)) == 1


async def test_adopt_plan_halted_in_approved_resume_cancels_with_reason(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, source="adopt")
    await stop(eng, pid)
    res = await resume(eng, pid)
    s_, ev = await st(pid)
    assert s_ == state.CANCELLED
    assert "다시 인수 승인" in res
    assert any("다시 인수 승인" in d for _, d in ev)
    assert not [c for c in raw.calls if c[0] in ("cond_create", "limit_create")]


# ── 창 끝 · 걸린 매수 다리 (Fable PR #270 막음 1) ──

async def test_w5_window_end_with_live_buy_cancels_then_closes(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": PAST}, with_leg=True, raw=raw)
    await tick(eng, pid)
    assert (await st(pid))[0] == state.APPROVED            # 취소만 하고 이 걸음은 끝내지 않음
    assert any(c[0] == "cond_cancel" and c[1] == "B1" for c in raw.calls)
    assert raw.conds["B1"]["status"] == "CANCELED"
    await tick(eng, pid)
    assert (await st(pid))[0] == state.CANCELLED           # 토스에서 닫힘 · 체결 0 을 다시 읽은 뒤 끝냄
    assert buys(raw) == []


async def test_w5b_window_end_with_live_buy_switch_off(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, switches=lambda: {"live": False, "paper": False})
    pid = await mk(eng, extra={"entry_window_end": PAST}, with_leg=True, raw=raw)
    await tick(eng, pid, 2)
    assert any(c[0] == "cond_cancel" and c[1] == "B1" for c in raw.calls)
    assert raw.conds["B1"]["status"] == "CANCELED"
    assert (await st(pid))[0] == state.CANCELLED
    assert buys(raw) == []


async def test_w6_window_end_cancel_error_does_not_close(plan_db):
    from backend.execution.exceptions import ExecutionError

    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": PAST}, with_leg=True, raw=raw)

    async def boom(s, cid):
        raw.calls.append(("cond_cancel", cid))
        raise ExecutionError("토스 오류 (지어낸 시험)")
    raw.cond_cancel = boom
    await tick(eng, pid, 3)
    assert (await st(pid))[0] == state.APPROVED            # 주문이 남았으므로 끝내지 않음
    assert raw.conds["B1"]["status"] == "WATCHING"
    assert buys(raw) == []


async def test_w7_window_end_partial_fill_during_cancel_goes_holding(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, extra={"entry_window_end": PAST}, with_leg=True, raw=raw)
    orig = raw.cond_cancel

    async def fill_then_cancel(s, cid):
        raw.conds[cid].update(filled=5, avg=D("9.5"), remaining=55)
        raw.acct = 5
        await orig(s, cid)
    raw.cond_cancel = fill_then_cancel
    await tick(eng, pid, 3)
    async with get_session() as s:
        legs = list(await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid, PlanLeg.role == "sl",
                                                          PlanLeg.status == "WATCHING")))
    assert (await st(pid))[0] == state.HOLDING
    assert sum(l.qty for l in legs) == 5
    assert buys(raw) == []
