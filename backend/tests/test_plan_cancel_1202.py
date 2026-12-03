"""1202-02 · 「목록에서 빼기」 (POST /plans/{id}/cancel) · 지어낸 자료 · 토스 호출 0.
핵심: 주문이 토스에 남은 채 계획이 CANCELLED 가 되는 길이 없어야 한다."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, update

from backend.execution.plan import drafts as dr
from backend.execution.plan import state
from backend.execution.plan.brokers import PaperRaw
from backend.execution.plan.models import Plan, PlanEvent, PlanFill, PlanLeg, PlanOrderBook, PlanRequest
from backend.execution.plan.runner import PlanExecutor
from backend.services.db import get_session
from backend.tests.plan_fakes import D, FakeRaw, make_engine, plan_db  # noqa: F401

TOKEN = "plan_cancel_test_token_32_chars_long_0"
OK_ORIGIN = {"Origin": "http://localhost:4000"}
PARAMS = {"buy_watch": 9.5, "buy_order": 9.5, "qty": 60, "ladder_pcts": [0.03, 0.05, 0.07]}
TODAY = date(2026, 11, 20)


@pytest.fixture
async def api(plan_db, monkeypatch):
    from backend.api.routes import plans as plans_mod
    from backend.execution.brokers import toss_client

    monkeypatch.setenv("SNIPER_API_TOKEN", TOKEN)
    monkeypatch.setattr(plans_mod, "_kill_state", lambda: (False, True))
    monkeypatch.setattr(toss_client, "get_toss_client", lambda: pytest.fail("화면 서버는 토스를 부르면 안 됨"))
    from backend.api.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


def hdr():
    return {"X-API-Token": TOKEN}


async def mk(state_=state.DRAFT, *, source="manual", symbol="TESTA", params=None, legs=(), fill=0):
    eng = make_engine(FakeRaw())
    async with get_session() as s:
        p = await eng.create_draft(s, symbol=symbol, mode="live", params=dict(params or PARAMS), source=source)
        p.state = state_
        for status in legs:
            s.add(PlanLeg(plan_id=p.id, role="buy", seq=1, side="BUY", qty=60, watch_price=9.5, order_price=9.5, status=status))
        if fill:
            s.add(PlanFill(plan_id=p.id, side="BUY", qty=fill, price=9.5, order_ref=f"f{p.id}", fill_seq=fill))
        await s.flush()
        return p.id


def executor():
    async def notify(*a):
        return None

    eng = make_engine(FakeRaw())
    return PlanExecutor(real_engine=eng, paper_engine=eng, paper_raw=PaperRaw(lambda s: None), notify=notify), eng


async def queue_cancel(pid):
    async with get_session() as s:
        s.add(PlanRequest(plan_id=pid, action="cancel", requested_by="header"))


async def run_cancel(pid, patch=None):
    ex, eng = executor()
    if patch:
        patch(eng)
    await queue_cancel(pid)
    await ex.process_requests()
    async with get_session() as s:
        p = await s.get(Plan, pid)
        req = (await s.scalars(select(PlanRequest).where(PlanRequest.plan_id == pid, PlanRequest.action == "cancel"))).one()
        return p.state, req.status, req.result


# ── API ──────────────────────────────────────────────────────────

async def test_no_cookie_no_header_is_401(api):
    pid = await mk()
    assert (await api.post(f"/api/v1/plans/{pid}/cancel")).status_code == 401
    async with get_session() as s:
        assert (await s.get(Plan, pid)).state == state.DRAFT


async def test_draft_is_cancelled_at_once_with_reason(api):
    pid = await mk()
    r = await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())
    assert r.status_code == 200 and r.json()["cancelled"] is True
    async with get_session() as s:
        assert (await s.get(Plan, pid)).state == state.CANCELLED
        ev = (await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid, PlanEvent.kind == "state"))).all()
        assert any("화면에서 뺌" in e.detail for e in ev)
        assert (await s.scalars(select(PlanRequest))).first() is None          # 대기열에 넣지 않는다


async def test_approved_is_queued_and_not_changed_by_the_api(api, monkeypatch):
    from backend.execution.plan import heartbeat

    async with get_session() as s:
        await heartbeat.write(s)                                  # 실행기가 방금 기록을 남김
    pid = await mk(state.APPROVED)
    r = await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())
    assert r.status_code == 200 and r.json()["executor_enabled"] is True and r.json()["queued"]
    again = await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())          # 두 번 눌러도 요청은 한 건
    assert again.json()["queued"] == r.json()["queued"]
    async with get_session() as s:
        assert (await s.get(Plan, pid)).state == state.APPROVED
        assert len((await s.scalars(select(PlanRequest).where(PlanRequest.action == "cancel"))).all()) == 1


async def test_approved_tells_when_executor_is_off(api, monkeypatch):
    from backend.execution.plan import heartbeat
    from backend.execution.plan.models import utcnow

    pid = await mk(state.APPROVED)
    r = (await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())).json()            # 기록이 한 번도 없음
    assert r["executor_enabled"] is False and "응답하지 않아" in r["message"] and "정지" in r["message"]
    async with get_session() as s:
        await heartbeat.write(s, now=utcnow() - timedelta(seconds=300))                  # 5분 낡음
    r = (await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())).json()
    assert r["executor_enabled"] is False and r["heartbeat_age_sec"] >= 300


@pytest.mark.parametrize("st", [state.ENTRY_ARMED, state.ENTRY_RETRY, state.HOLDING, state.TP1_WAIT, state.TRAILING,
                                state.ADOPT_PENDING, state.HALTED, state.CLOSED, state.CANCELLED])
async def test_other_states_are_409(api, st):
    pid = await mk(st)
    assert (await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())).status_code == 409
    async with get_session() as s:
        assert (await s.get(Plan, pid)).state == st
        assert (await s.scalars(select(PlanRequest))).first() is None


async def test_detail_shows_last_cancel_request_result(api):
    pid = await mk(state.APPROVED, legs=("UNCERTAIN",))
    await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())
    await executor()[0].process_requests()
    d = (await api.get(f"/api/v1/plans/{pid}", headers=hdr())).json()
    assert d["cancel_request"]["status"] == "failed" and "빼지 않았습니다" in d["cancel_request"]["result"]


# ── 실행기 (경합) ─────────────────────────────────────────────────

async def test_executor_cancels_when_no_order_exists(plan_db):
    pid = await mk(state.APPROVED)
    st, status, result = await run_cancel(pid)
    assert (st, status) == (state.CANCELLED, "done") and "주문 없음" in result


async def test_executor_cancels_after_cancelling_a_pending_buy_without_toss_id(plan_db):
    pid = await mk(state.APPROVED, legs=("WATCHING",))                           # 대기 매수 다리 · 취소하면 CANCELED
    st, status, _ = await run_cancel(pid)
    assert (st, status) == (state.CANCELLED, "done")
    async with get_session() as s:
        assert (await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid))).one().status == "CANCELED"


async def test_buy_leg_still_watching_blocks_cancel(plan_db):
    async def noop(self_s, plan):
        return 0

    pid = await mk(state.APPROVED, legs=("WATCHING",))
    st, status, result = await run_cancel(pid, lambda eng: setattr(eng, "_cancel_pending_buys", lambda s, p: noop(s, p)))
    assert (st, status) == (state.APPROVED, "failed") and "매수 1번(감시 중)" in result and "ValueError" not in result    # 취소가 안 먹으면 바꾸지 않는다
    async with get_session() as s:
        assert (await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid, PlanEvent.kind == "cancel_blocked"))).first()


async def test_uncertain_buy_leg_blocks_cancel(plan_db):
    pid = await mk(state.APPROVED, legs=("UNCERTAIN",))
    st, status, result = await run_cancel(pid)
    assert (st, status) == (state.APPROVED, "failed") and "결과 확인 필요" in result


async def test_unresolved_order_line_blocks_cancel(plan_db):
    pid = await mk(state.APPROVED)
    async with get_session() as s:
        s.add(PlanOrderBook(plan_id=pid, client_order_id="c1", kind="cond", role="buy", side="BUY", qty=60,
                            state="needs_human"))
    st, status, result = await run_cancel(pid)
    assert (st, status) == (state.APPROVED, "failed") and "결과를 모르는 주문 줄" in result


async def test_fill_quantity_blocks_cancel(plan_db):
    pid = await mk(state.APPROVED, fill=10)
    st, status, result = await run_cancel(pid)
    assert (st, status) == (state.ENTRY_ARMED, "failed") and "체결 수량 10주" in result     # 이미 산 수량이 있으면 매수를 걸지 않고 보유 쪽으로


async def test_state_already_changed_is_not_cancelled(plan_db):
    pid = await mk(state.ENTRY_ARMED)                                            # 요청을 넣은 뒤 엔진이 먼저 진행한 경우
    st, status, result = await run_cancel(pid)
    assert (st, status) == (state.ENTRY_ARMED, "failed") and "매수 대기" in result


async def test_state_changes_while_cancelling_is_not_cancelled(plan_db):
    pid = await mk(state.APPROVED, legs=("WATCHING",))

    def patch(eng):
        orig = eng._cancel_pending_buys

        async def racing(s, plan):
            n = await orig(s, plan)
            await s.execute(update(Plan).where(Plan.id == plan.id).values(state=state.ENTRY_ARMED))   # 취소 도중 상태가 바뀜
            return n

        eng._cancel_pending_buys = racing

    st, status, result = await run_cancel(pid, patch)
    assert (st, status) == (state.ENTRY_ARMED, "failed") and "사이" in result


# ── 자동 초안 ─────────────────────────────────────────────────────

def data():
    return {"catalysts": [dr.CatalystInput("company", day=date(2026, 12, 10), confidence="높음")],
            "flags": {k: False for k, _ in dr.EXCLUDE_FLAGS + dr.WARN_FLAGS}, "ref_price": "9.459", "budget_usd": 1000,
            "tp1_pct": "0.2"}


async def test_removed_auto_draft_is_not_recreated_in_window_but_is_after(api):
    eng = make_engine(FakeRaw())
    async with get_session() as s:
        await dr.run_draft_cycle(s, eng, today=TODAY, symbols=["TESTA"], loader=lambda sym: data())
        pid = (await s.scalars(select(Plan).where(Plan.symbol == "TESTA"))).one().id
    assert (await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())).status_code == 200
    async with get_session() as s:
        assert (await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid, PlanEvent.kind == "user_removed"))).one()
        ds, expired = await dr.run_draft_cycle(s, eng, today=date(2026, 11, 21), symbols=["TESTA"], loader=lambda sym: data())
        assert ds[0].action == "skip" and expired == []                              # 기간 안: 다시 안 만듦
        assert len((await s.scalars(select(Plan).where(Plan.symbol == "TESTA"))).all()) == 1
        assert dr.build_summary(ds, expired) is None                                 # 요약 「제외:」 에 안 나옴
        ds, _ = await dr.run_draft_cycle(s, eng, today=date(2026, 12, 25), symbols=["TESTA"], loader=lambda sym: data())
        assert ds[0].action == "skip" or ds[0].action == "create"                    # 창 끝(12/24) 지남 · 막지 않음
        # 창 밖이라 decide 가 skip 일 수 있어, 막는 쪽 경고 문구가 없는 것으로 풀림을 확인한다
        assert not any("화면에서 뺀" in w for w in ds[0].warnings)


async def test_removed_draft_is_released_once_the_window_end_has_passed_and_recreates(api):
    eng = make_engine(FakeRaw())
    async with get_session() as s:
        await dr.run_draft_cycle(s, eng, today=TODAY, symbols=["TESTA"], loader=lambda sym: data())
        pid = (await s.scalars(select(Plan).where(Plan.symbol == "TESTA"))).one().id
    await api.post(f"/api/v1/plans/{pid}/cancel", headers=hdr())
    async with get_session() as s:
        ev = (await s.scalars(select(PlanEvent).where(PlanEvent.kind == "user_removed"))).one()
        ev.detail = '{"entry_window_end": "2026-11-20T21:00:00"}'                    # 그 창 끝이 이미 지난 표시
        ds, _ = await dr.run_draft_cycle(s, eng, today=date(2026, 11, 21), symbols=["TESTA"], loader=lambda sym: data())
        assert ds[0].action == "create"
        assert len((await s.scalars(select(Plan).where(Plan.symbol == "TESTA", Plan.state == state.DRAFT))).all()) == 1


async def test_manual_draft_removal_leaves_no_block_and_executor_cancel_marks_auto_draft(plan_db):
    pid = await mk(state.DRAFT, source="manual")
    async with get_session() as s:
        assert await dr.mark_user_removed(s, await s.get(Plan, pid)) is False
    auto = await mk(state.APPROVED, source="draft", symbol="TESTB", params={**PARAMS, "entry_window_end": "2026-12-24T21:00:00"})
    st, status, _ = await run_cancel(auto)
    assert (st, status) == (state.CANCELLED, "done")
    async with get_session() as s:
        assert (await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == auto, PlanEvent.kind == "user_removed"))).one()


# ── 토스에서 닫힘 확인 (Fable 막음 1) ─────────────────────────────

async def mk_toss_leg(status="WATCHING", toss_id="C1"):
    """토스 주문 번호가 있는 매수 다리 · 가짜 토스에 같은 번호의 조건주문을 둔다."""
    raw = FakeRaw()
    raw.conds[toss_id] = dict(id=toss_id, status="WATCHING", symbol="TESTA", side="BUY", qty=60, watch=D("9.5"),
                              order=D("9.5"), client_id="c", order_id=None, filled=0, remaining=60, avg=None, expire="x")
    eng = make_engine(raw)
    async with get_session() as s:
        p = await eng.create_draft(s, symbol="TESTA", mode="live", params=dict(PARAMS), source="manual")
        p.state = state.APPROVED
        s.add(PlanLeg(plan_id=p.id, role="buy", seq=1, side="BUY", qty=60, watch_price=9.5, order_price=9.5,
                      status=status, kind="cond", toss_id=toss_id, client_order_id="c"))
        await s.flush()
        return p.id, raw


async def run_with_raw(pid, raw):
    async def notify(*a):
        return None

    eng = make_engine(raw)
    ex = PlanExecutor(real_engine=eng, paper_engine=eng, paper_raw=PaperRaw(lambda s: None), notify=notify)
    await queue_cancel(pid)
    await ex.process_requests()
    async with get_session() as s:
        p = await s.get(Plan, pid)
        req = (await s.scalars(select(PlanRequest).where(PlanRequest.plan_id == pid))).one()
        leg = (await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid))).one()
        return p.state, req.status, req.result, leg.status


async def test_toss_cancel_error_keeps_plan_and_leg(plan_db):
    pid, raw = await mk_toss_leg()
    raw.cancel_fail = True                                                       # 토스 취소가 오류
    st, status, result, leg = await run_with_raw(pid, raw)
    assert (st, status, leg) == (state.APPROVED, "failed", "WATCHING")
    assert "ExecutionError" not in result and "토스와 통신하지 못해" in result


async def test_toss_cancel_then_read_canceled_is_cancelled(plan_db):
    pid, raw = await mk_toss_leg()
    st, status, _, leg = await run_with_raw(pid, raw)                            # 가짜 취소가 CANCELED 로 바꿈 → 뒤 읽기 CANCELED
    assert (st, status, leg) == (state.CANCELLED, "done", "CANCELED")


async def test_read_after_cancel_triggered_blocks(plan_db):
    pid, raw = await mk_toss_leg()

    async def cancel_accepted_only(s, cond_id):                                  # 접수만 되고 실제로는 조건이 닿음
        raw.conds[cond_id]["status"] = "TRIGGERED"

    raw.cond_cancel = cancel_accepted_only
    st, status, result, _ = await run_with_raw(pid, raw)
    assert (st, status) == (state.APPROVED, "failed") and "닫혔는지 확인하지 못함" in result and "정지" in result
    async with get_session() as s:
        assert (await s.scalars(select(PlanEvent).where(PlanEvent.plan_id == pid, PlanEvent.kind == "cancel_blocked"))).first()


async def test_read_after_cancel_empty_blocks(plan_db):
    pid, raw = await mk_toss_leg()
    orig = raw.cond_cancel

    async def cancel_then_blind(s, cond_id):
        await orig(s, cond_id)
        raw.get_blind.add(cond_id)                                               # 취소 뒤 단건 조회가 빈 값

    raw.cond_cancel = cancel_then_blind
    st, status, result, _ = await run_with_raw(pid, raw)
    assert (st, status) == (state.APPROVED, "failed") and "조회되지 않아" in result


# ── 막힌 뒤 다음 걸음에 새 매수를 내지 않는다 (Fable 막음 2) ─────────

async def run_then_tick(pid, raw):
    async def notify(*a):
        return None

    eng = make_engine(raw)
    ex = PlanExecutor(real_engine=eng, paper_engine=eng, paper_raw=PaperRaw(lambda s: None), notify=notify)
    await queue_cancel(pid)
    await ex.process_requests()
    await ex.tick_once()                                                         # 다음 걸음
    async with get_session() as s:
        p = await s.get(Plan, pid)
        legs = list(await s.scalars(select(PlanLeg).where(PlanLeg.plan_id == pid).order_by(PlanLeg.id)))
        req = (await s.scalars(select(PlanRequest).where(PlanRequest.plan_id == pid))).one()
        return p.state, req.status, legs


def creates(raw):
    return [c for c in raw.calls if c[0] in ("cond_create", "limit_create")]


async def test_blocked_triggered_restores_leg_and_places_no_new_buy(plan_db):
    pid, raw = await mk_toss_leg()

    async def accepted_only(s, cond_id):
        raw.conds[cond_id]["status"] = "TRIGGERED"

    raw.cond_cancel = accepted_only
    st, req, legs = await run_then_tick(pid, raw)
    assert req == "failed" and creates(raw) == []
    assert [l.status for l in legs if l.role == "buy"] == ["WATCHING"]


async def test_blocked_empty_read_places_no_new_buy(plan_db):
    pid, raw = await mk_toss_leg()
    orig = raw.cond_cancel

    async def cancel_then_blind(s, cond_id):
        await orig(s, cond_id)
        raw.get_blind.add(cond_id)
        raw.list_hidden_ids.add(cond_id)                                         # 목록에도 아직 안 나타남 (닫혔다고 볼 근거 없음)

    raw.cond_cancel = cancel_then_blind
    st, req, legs = await run_then_tick(pid, raw)
    assert req == "failed" and creates(raw) == []
    assert [l.status for l in legs if l.role == "buy"] == ["UNCERTAIN"]       # 장부 대조가 다리를 확인 대기로 묶음 (CANCELED 로 두지 않음)


async def test_blocked_by_partial_fill_goes_to_holding_with_stop_leg(plan_db):
    pid, raw = await mk_toss_leg()
    orig = raw.cond_cancel

    async def cancel_with_partial_fill(s, cond_id):
        await orig(s, cond_id)
        raw.conds[cond_id].update(filled=5, avg=D("9.5"))                        # 취소 중 5주 체결
        raw.acct = 5

    raw.cond_cancel = cancel_with_partial_fill
    st, req, legs = await run_then_tick(pid, raw)
    assert req == "failed"
    assert [c for c in creates(raw) if c[1] == "BUY"] == []                      # 새 매수 0건
    assert st in (state.HOLDING, state.TP1_WAIT, state.TRAILING)
    assert any(l.role == "sl" for l in legs)                                     # 손절 다리가 걸림
