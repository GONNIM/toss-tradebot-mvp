"""1203-01 · 승인됨(APPROVED) 계획에 토스 번호 있는 매수 다리가 체결로 읽히면 새 매수를 내지 않고 보유로 넘긴다.

생기는 때: 매수를 낸 뒤 ENTRY_ARMED 로 넘어가기 전에 실행기가 멈췄고 그 사이 체결됐다.
또는 빼기가 막혀 매수 다리를 되돌렸는데 계획이 승인됨으로 남았다. 정지된 승인 계획(HALTED · 직전 APPROVED)에
체결이 있으면 정지는 그대로 두고 손절만 건다. 자료는 모두 지어낸 값이다.
"""
from __future__ import annotations

from sqlalchemy import select

from backend.execution.plan import state
from backend.execution.plan.models import Plan, PlanEvent, PlanLeg
from backend.services.db import get_session
from backend.tests.plan_fakes import D, FakeRaw, make_engine, plan_db  # noqa: F401

PARAMS = {"buy_watch": 9.5, "buy_order": 9.5, "qty": 60, "ladder_pcts": [0.03, 0.05, 0.07]}
BUY_ID = "B1"          # 가짜 토스가 새 주문 번호를 C1 부터 매기므로 겹치지 않게 다른 번호를 쓴다


async def mk(eng, *, raw: FakeRaw, plan_state=state.APPROVED, prev=None):
    raw.conds[BUY_ID] = dict(id=BUY_ID, status="WATCHING", symbol="TESTA", side="BUY", qty=60, watch=D("9.5"),
                             order=D("9.5"), client_id="c", order_id=None, filled=0, remaining=60, avg=None, expire="x")
    async with get_session() as s:
        p = await eng.create_draft(s, symbol="TESTA", mode="live", params=dict(PARAMS), source="manual")
        p.state, p.prev_state = plan_state, prev
        s.add(PlanLeg(plan_id=p.id, role="buy", seq=1, side="BUY", qty=60, watch_price=9.5, order_price=9.5,
                      status="WATCHING", kind="cond", toss_id=BUY_ID, client_order_id="c"))
        await s.commit()
        return p.id


def fill(raw: FakeRaw, n: int, status: str = "FILLED"):
    raw.conds[BUY_ID].update(status=status, filled=n, avg=D("9.5"), remaining=60 - n)
    raw.acct = n


async def tick(eng, pid, n=1):
    for _ in range(n):
        async with get_session() as s:
            p = await s.get(Plan, pid)
            await eng.tick_plan(s, p)
            await s.commit()


async def snap(pid, raw):
    async with get_session() as s:
        p = await s.get(Plan, pid)
        legs = list(await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid)))
        ev = [e.kind for e in await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid))]
        return dict(
            state=p.state, prev=p.prev_state, avg=p.avg_price,
            new_buys=[c for c in raw.calls if c[0] in ("cond_create", "limit_create") and c[1] == "BUY"],
            sl=sum(l.qty for l in legs if l.role == "sl" and l.status == "WATCHING"),
            ev=ev,
        )


async def test_x0_full_fill_goes_holding_without_new_buy(plan_db):
    raw, alerts = FakeRaw(), []
    eng = make_engine(raw, alerts=alerts)
    pid = await mk(eng, raw=raw)
    fill(raw, 60)
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 60
    assert r["ev"].count("approved_fill") == 1
    assert sum(1 for a in alerts if a[1] == "승인 상태에서 체결 발견") == 1


async def test_x1_blocked_remove_then_filled(plan_db):
    """빼기가 막혀(토스 상태 TRIGGERED) 매수 다리를 되돌렸고 계획은 승인됨으로 남았다 · 그 뒤 체결."""
    from backend.execution.plan.brokers import PaperRaw
    from backend.execution.plan.runner import PlanExecutor
    from backend.tests.test_plan_cancel_1202 import queue_cancel

    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw=raw)

    async def blocked_cancel(s, cid):
        raw.conds[cid]["status"] = "TRIGGERED"
    raw.cond_cancel = blocked_cancel

    async def notify(*a):
        return None
    ex = PlanExecutor(real_engine=eng, paper_engine=eng, paper_raw=PaperRaw(lambda s: None), notify=notify)
    await queue_cancel(pid)
    await ex.process_requests()
    async with get_session() as s:
        assert (await s.get(Plan, pid)).state == state.APPROVED
    fill(raw, 60)
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 60


async def test_x3_partial_fill_closed_leg(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw=raw)
    fill(raw, 5, status="CANCELED")
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 5


async def test_x3b_partial_fill_leg_still_open_is_cancelled(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw=raw)
    fill(raw, 5, status="WATCHING")
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 5
    assert any(c[0] == "cond_cancel" and c[1] == BUY_ID for c in raw.calls)


async def test_x4_no_fill_keeps_existing_leg_and_arms(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw=raw)
    await tick(eng, pid)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.ENTRY_ARMED
    assert "approved_fill" not in r["ev"]


async def test_x5_switch_off_still_protects_fill(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, switches=lambda: {"live": False, "paper": False})
    pid = await mk(eng, raw=raw)
    fill(raw, 60)
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 60


async def test_x5b_kill_new_entry_only_still_protects_fill(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, kill=(True, True))
    pid = await mk(eng, raw=raw)
    fill(raw, 60)
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HOLDING
    assert r["sl"] == 60


async def test_x5c_kill_sell_stop_places_no_order(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw, kill=(True, False))
    pid = await mk(eng, raw=raw)
    fill(raw, 60)
    await tick(eng, pid, 2)
    r = await snap(pid, raw)
    assert r["new_buys"] == []
    assert r["state"] == state.HALTED
    assert r["sl"] == 0
    assert not [c for c in raw.calls if c[0] in ("cond_create", "limit_create")]


async def _halted_with_fill(n):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw=raw, plan_state=state.HALTED, prev=state.APPROVED)
    fill(raw, n, status="CANCELED")
    await tick(eng, pid, 2)
    return raw, eng, pid


async def _resume_and_tick(eng, pid):
    async with get_session() as s:
        p = await s.get(Plan, pid)
        await eng.resume_plan(s, p)
        await s.commit()
    await tick(eng, pid, 2)


async def test_x6_halted_approved_partial_fill_protected_and_resume(plan_db):
    raw, eng, pid = await _halted_with_fill(5)
    r = await snap(pid, raw)
    assert r["state"] == state.HALTED
    assert r["prev"] == state.HOLDING
    assert r["avg"] == 9.5
    assert r["sl"] == 5
    assert r["new_buys"] == []
    await _resume_and_tick(eng, pid)
    r = await snap(pid, raw)
    assert r["state"] == state.HOLDING
    assert r["sl"] == 5
    assert r["new_buys"] == []


async def test_x6b_halted_approved_full_fill_protected_and_resume(plan_db):
    raw, eng, pid = await _halted_with_fill(60)
    r = await snap(pid, raw)
    assert r["state"] == state.HALTED
    assert r["sl"] == 60
    assert r["new_buys"] == []
    await _resume_and_tick(eng, pid)
    r = await snap(pid, raw)
    assert r["state"] == state.HOLDING
    assert r["sl"] == 60
    assert r["new_buys"] == []
