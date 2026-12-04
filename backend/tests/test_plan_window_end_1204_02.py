"""1204-02 · 진입 창 끝 · 취소한 매수가 토스에서 닫히지 않았거나 체결이 있으면 계획을 끝내지 않고 다리를 되돌려 알린다.
ENTRY_RETRY 창 끝 갈래도 같은 확인을 탄다. 엔진 시계 2026-11-20 15:00(UTC). 자료는 모두 지어낸 값이다."""
from __future__ import annotations

from sqlalchemy import select

from backend.execution.plan import state
from backend.execution.plan.models import Plan, PlanLeg
from backend.services.db import get_session
from backend.tests.plan_fakes import D, FakeRaw, make_engine, plan_db  # noqa: F401

PARAMS = {"buy_watch": 9.5, "buy_order": 9.5, "qty": 60, "ladder_pcts": [0.03, 0.05, 0.07], "entry_window_end": "2026-11-20T14:00:00"}
TITLE = "진입 창 끝 · 매수 주문 확인 필요"


async def mk(eng, raw, plan_state=state.APPROVED):
    raw.conds["B1"] = dict(id="B1", status="WATCHING", symbol="TESTA", side="BUY", qty=60, watch=D("9.5"),
                           order=D("9.5"), client_id="c", order_id=None, filled=0, remaining=60, avg=None, expire="x")
    async with get_session() as s:
        p = await eng.create_draft(s, symbol="TESTA", mode="live", params=dict(PARAMS), source="manual")
        p.state = plan_state
        s.add(PlanLeg(plan_id=p.id, role="buy", seq=1, side="BUY", qty=60, watch_price=9.5, order_price=9.5,
                      status="WATCHING", kind="cond", toss_id="B1", client_order_id="c"))
        await s.commit()
        return p.id


async def tick(eng, pid, n=1):
    for _ in range(n):
        async with get_session() as s:
            await eng.tick_plan(s, await s.get(Plan, pid))
            await s.commit()


async def snap(pid):
    async with get_session() as s:
        p = await s.get(Plan, pid)
        legs = list(await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid)))
        return p.state, {l.role + str(l.seq): l.status for l in legs if l.role == "buy"}, \
            sum(l.qty for l in legs if l.role == "sl" and l.status == "WATCHING")


def buys(raw):
    return [c for c in raw.calls if c[0] in ("cond_create", "limit_create") and c[1] == "BUY"]


def no_op_cancel(raw):
    async def c(s, cid):
        raw.calls.append(("cond_cancel", cid))           # 취소를 받았지만 토스 주문은 그대로 열려 있음
    raw.cond_cancel = c


async def test_o1_cancel_not_closed_keeps_plan_and_alerts_once(plan_db):
    raw, alerts = FakeRaw(), []
    eng = make_engine(raw, alerts=alerts)
    pid = await mk(eng, raw)
    no_op_cancel(raw)
    await tick(eng, pid, 4)
    st, legs, _ = await snap(pid)
    assert st == state.APPROVED                          # 끝내지 않음
    assert legs["buy1"] in ("WATCHING", "TRIGGERED")     # 장부만 닫힘으로 두지 않음
    assert sum(1 for a in alerts if a[1] == TITLE) == 1
    assert buys(raw) == []


async def test_o2_fill_after_cancel_goes_holding(plan_db):
    raw, alerts = FakeRaw(), []
    eng = make_engine(raw, alerts=alerts)
    pid = await mk(eng, raw)
    no_op_cancel(raw)
    await tick(eng, pid)                                 # 취소 보냄 · 장부는 CANCELED
    raw.conds["B1"].update(status="FILLED", filled=60, avg=D("9.5"), remaining=0)
    raw.acct = 60
    await tick(eng, pid, 3)
    st, _, sl = await snap(pid)
    assert st == state.HOLDING
    assert sl == 60
    assert buys(raw) == []


async def test_o3_entry_retry_window_end_cancels_then_closes(plan_db):
    raw = FakeRaw()
    eng = make_engine(raw)
    pid = await mk(eng, raw, plan_state=state.ENTRY_RETRY)
    await tick(eng, pid)
    assert (await snap(pid))[0] == state.ENTRY_RETRY     # 걸린 매수를 먼저 취소
    assert raw.conds["B1"]["status"] == "CANCELED"
    await tick(eng, pid)
    assert (await snap(pid))[0] == state.CANCELLED
    assert buys(raw) == []


async def test_o4_entry_retry_window_end_cancel_not_closed_stays(plan_db):
    raw, alerts = FakeRaw(), []
    eng = make_engine(raw, alerts=alerts)
    pid = await mk(eng, raw, plan_state=state.ENTRY_RETRY)
    no_op_cancel(raw)
    await tick(eng, pid, 4)
    assert (await snap(pid))[0] == state.ENTRY_RETRY
    assert sum(1 for a in alerts if a[1] == TITLE) == 1
    assert buys(raw) == []
