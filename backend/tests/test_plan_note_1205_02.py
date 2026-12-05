"""1205-02 · 계획 메모(note) 시험 4개. 메모는 표시 전용이라 승인 값 · 내용 확인값 · 판 번호에 들어가지 않는다.
종목 · 값은 모두 지어낸 값이다."""
from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from backend.tests.plan_fakes import plan_db  # noqa: F401
from backend.tests.test_plan_api import OK_ORIGIN, PARAMS, TOKEN, api, cookie  # noqa: F401

URL = "/api/v1/plans"


async def mk(api, note=None, **extra):
    cookie(api)
    params = dict(PARAMS, **extra)
    if note is not None:
        params["note"] = note
    r = await api.post(URL, json={"symbol": "TESTA", "mode": "paper", "params": params}, headers=OK_ORIGIN)
    return r


async def test_n1_note_saved_on_create_and_trimmed(api):
    r = await mk(api, note="  가짜 까닭 한 줄  ")
    assert r.status_code == 200, r.text
    assert r.json()["plan"]["params"]["note"] == "가짜 까닭 한 줄"
    pid = r.json()["plan"]["id"]
    d = (await api.get(f"{URL}/{pid}", headers={"X-API-Token": TOKEN})).json()
    assert d["plan"]["params"]["note"] == "가짜 까닭 한 줄"


async def test_n2_note_edit_keeps_hash_and_revision(api):
    p = (await mk(api, note="처음")).json()["plan"]
    before = (await api.get(f"{URL}/{p['id']}", headers={"X-API-Token": TOKEN})).json()
    r = await api.patch(f"{URL}/{p['id']}/note", json={"note": "고친 메모"}, headers=OK_ORIGIN)
    assert r.status_code == 200, r.text
    after = (await api.get(f"{URL}/{p['id']}", headers={"X-API-Token": TOKEN})).json()
    assert after["plan"]["params"]["note"] == "고친 메모"
    assert after["content_hash"] == before["content_hash"]
    assert after["plan"]["revision"] == before["plan"]["revision"] == 1
    r = await api.patch(f"{URL}/{p['id']}/note", json={"note": "  "}, headers=OK_ORIGIN)       # 빈 값은 지움
    assert r.status_code == 200 and "note" not in r.json()["plan"]["params"]


async def test_n3_over_200_chars_rejected(api):
    assert (await mk(api, note="가" * 201)).status_code == 400
    assert (await mk(api, note="가" * 200)).status_code == 200
    cookie(api)
    r = await api.post(URL, json={"symbol": "TESTB", "mode": "paper", "params": PARAMS}, headers=OK_ORIGIN)
    pid = r.json()["plan"]["id"]
    r = await api.patch(f"{URL}/{pid}/note", json={"note": "나" * 201}, headers=OK_ORIGIN)
    assert r.status_code == 400
    r = await api.patch(f"{URL}/{pid}/note", json={"note": "나" * 200}, headers=OK_ORIGIN)
    assert r.status_code == 200


async def test_n4_note_not_in_approval_values_and_ended_plan_refused(api):
    p = (await mk(api, note="승인 값 밖")).json()["plan"]
    d = (await api.get(f"{URL}/{p['id']}", headers={"X-API-Token": TOKEN})).json()
    assert "note" not in d["approval_values"]
    from backend.execution.plan.engine import APPROVAL_KEYS
    assert "note" not in APPROVAL_KEYS
    # 끝난 계획(취소)의 메모는 고칠 수 없다
    r = await api.post(f"{URL}/{p['id']}/cancel", headers=OK_ORIGIN)
    assert r.status_code == 200, r.text
    r = await api.patch(f"{URL}/{p['id']}/note", json={"note": "늦은 메모"}, headers=OK_ORIGIN)
    assert r.status_code == 409


async def test_n5_list_has_ended_reason_for_cancelled_plan(api):
    p = (await mk(api)).json()["plan"]
    rows = (await api.get(URL, headers={"X-API-Token": TOKEN})).json()["plans"]
    assert [r["ended"] for r in rows if r["id"] == p["id"]] == [None]            # 끝나지 않은 계획은 null
    assert (await api.post(f"{URL}/{p['id']}/cancel", headers=OK_ORIGIN)).status_code == 200
    rows = (await api.get(URL, headers={"X-API-Token": TOKEN})).json()["plans"]
    ended = [r["ended"] for r in rows if r["id"] == p["id"]][0]
    assert ended is not None and ended["at"] and isinstance(ended["reason"], str) and ended["reason"]
