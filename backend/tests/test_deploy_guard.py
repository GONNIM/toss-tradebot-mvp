"""1205-01 · 배포 보류 검사 (backend/scripts/deploy_guard.py) · 지어낸 DB 로만 시험한다."""
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

from backend.scripts import deploy_guard as g


def _utc(y, m, d, h, mi=0):
    return datetime(y, m, d, h, mi, tzinfo=timezone.utc)


def _et_to_utc(y, m, d, h, mi=0):
    from zoneinfo import ZoneInfo
    return datetime(y, m, d, h, mi, tzinfo=ZoneInfo("America/New_York")).astimezone(timezone.utc)


def _db(tmp_path, rows):
    p = tmp_path / "fake.db"
    con = sqlite3.connect(p)
    con.execute("CREATE TABLE plan (id INTEGER PRIMARY KEY, mode TEXT, state TEXT, symbol TEXT)")
    con.executemany("INSERT INTO plan (mode, state, symbol) VALUES (?,?,'ZZZ')", rows)
    con.commit()
    con.close()
    return p


NO_PROCS = lambda: []  # noqa: E731
WED_MID = _et_to_utc(2026, 12, 9, 11, 0)       # 수요일 11:00 ET


def test_no_plans_proceeds(tmp_path):
    hold, why = g.evaluate(_db(tmp_path, []), WED_MID, NO_PROCS)
    assert hold is False and why == []


def test_live_entry_armed_in_window_holds(tmp_path):
    hold, why = g.evaluate(_db(tmp_path, [("live", "ENTRY_ARMED")]), WED_MID, NO_PROCS)
    assert hold is True and "진입 대기 계획 1개" in why[0]
    assert "ZZZ" not in " ".join(why)


@pytest.mark.parametrize("state", ["APPROVED", "ENTRY_ARMED", "ENTRY_RETRY"])
def test_test_mode_also_holds(tmp_path, state):
    hold, _ = g.evaluate(_db(tmp_path, [("test", state)]), WED_MID, NO_PROCS)
    assert hold is True


@pytest.mark.parametrize("when,expect", [
    ((2026, 12, 9, 5, 0), True),      # 장 전 05:00 ET
    ((2026, 12, 9, 19, 0), True),     # 장 뒤 19:00 ET
    ((2026, 12, 9, 3, 59), False),    # 04:00 전
    ((2026, 12, 9, 20, 30), False),   # 20:30 ET
    ((2026, 12, 12, 11, 0), False),   # 토요일
    ((2026, 12, 13, 11, 0), False),   # 일요일
])
def test_window_edges(tmp_path, when, expect):
    hold, _ = g.evaluate(_db(tmp_path, [("live", "ENTRY_ARMED")]), _et_to_utc(*when), NO_PROCS)
    assert hold is expect


def test_holding_only_proceeds(tmp_path):
    rows = [("live", "HOLDING"), ("live", "TP1_WAIT"), ("live", "TRAILING"), ("live", "HALTED")]
    hold, _ = g.evaluate(_db(tmp_path, rows), WED_MID, NO_PROCS)
    assert hold is False


def test_paper_only_proceeds(tmp_path):
    hold, _ = g.evaluate(_db(tmp_path, [("paper", "ENTRY_ARMED"), ("paper", "APPROVED")]), WED_MID, NO_PROCS)
    assert hold is False


def test_db_read_failure_holds(tmp_path, monkeypatch):
    monkeypatch.setattr(g, "READ_WAIT_SEC", 0)
    hold, why = g.evaluate(tmp_path / "missing.db", WED_MID, NO_PROCS)
    assert hold is True and "DB 읽기 실패" in why[0]
    assert str(tmp_path) not in " ".join(why)


def test_unknown_db_location_holds():
    hold, _ = g.evaluate(None, WED_MID, NO_PROCS)
    assert hold is True


def test_crontab_script_running_holds_even_without_plans(tmp_path):
    hold, why = g.evaluate(_db(tmp_path, []), _et_to_utc(2026, 12, 12, 11, 0),
                           lambda: ["biotech_h48v3_daily_server.sh"])
    assert hold is True and "biotech_h48v3_daily_server.sh" in why[0]


def test_dst_boundary():
    # 2026-03-08 미국 서머타임 시작 · 3/9(월) 04:00 EDT = 08:00 UTC · 3/6(금) 04:00 EST = 09:00 UTC
    assert g.in_entry_window(_utc(2026, 3, 9, 8, 0)) is True
    assert g.in_entry_window(_utc(2026, 3, 9, 7, 59)) is False
    assert g.in_entry_window(_utc(2026, 3, 6, 9, 0)) is True
    assert g.in_entry_window(_utc(2026, 3, 6, 8, 59)) is False
    # 20:00 ET 끝: 3/9 20:00 EDT = 3/10 00:00 UTC
    assert g.in_entry_window(_utc(2026, 3, 9, 23, 59)) is True
    assert g.in_entry_window(_utc(2026, 3, 10, 0, 0)) is False


def test_sqlite_path_parsing_never_returns_for_other_db(tmp_path):
    env = tmp_path / ".env"
    env.write_text("DATABASE_URL=postgresql://u:p@h/db\n")
    assert g.sqlite_path_from_env(env, tmp_path) is None
    env.write_text("DATABASE_URL=sqlite+aiosqlite:///./data/x.db\n")
    assert g.sqlite_path_from_env(env, tmp_path) == tmp_path / "data" / "x.db"
    env.write_text("DATABASE_URL=sqlite:////abs/y.db\n")
    assert g.sqlite_path_from_env(env, tmp_path) == Path("/abs/y.db")
    env.write_text("OTHER=1\n")
    assert g.sqlite_path_from_env(env, tmp_path) == tmp_path / "data" / "tradebot.db"
    assert g.sqlite_path_from_env(tmp_path / "none.env", tmp_path) is None


def test_main_prints_counts_only_and_exit_codes(tmp_path, monkeypatch, capsys):
    (tmp_path / "backend").mkdir()
    db = _db(tmp_path, [("live", "ENTRY_ARMED")])
    (tmp_path / "backend" / ".env").write_text(f"DATABASE_URL=sqlite+aiosqlite:///{db}\nSECRET=hunter2\n")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(g, "running_cron_scripts", NO_PROCS)
    monkeypatch.setattr(g, "datetime", type("D", (), {"now": staticmethod(lambda tz=None: WED_MID)}))
    assert g.main([]) == g.EXIT_HOLD
    out = capsys.readouterr().out
    assert "DEPLOY_GUARD=HOLD" in out and "hunter2" not in out and str(tmp_path) not in out


def test_script_has_no_backend_import():
    src = (Path(g.__file__)).read_text(encoding="utf-8")
    assert "from backend" not in src and "import backend" not in src
