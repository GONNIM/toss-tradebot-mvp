"""배포 보류 검사 (1205-01) · 운영 서버에서 배포가 서버를 바꾸기 전에 돌린다.

쓰는 법 (서버 · 저장소 루트에서):
    git show origin/main:backend/scripts/deploy_guard.py | backend/.venv/bin/python -

보류하는 경우 (하나라도 맞으면):
  1. 실전(live) · 시험(test) 모드 계획 가운데 APPROVED · ENTRY_ARMED · ENTRY_RETRY(매수 진입이 걸린 상태)가 있고
     지금이 미국 동부시간 평일 04:00 ~ 20:00 이다 (프리 · 정규 · 애프터).
  2. crontab 이 돌린 스크립트(biotech_h48v3_daily_server.sh · backup.sh)가 지금 실행 중이다.
  3. DB 를 읽지 못했다 (짧게 재시도한 뒤에도 실패) — 안전 쪽으로 보류.

보유(HOLDING 등)만 있으면 진행한다. 손절 · 익절은 토스에 걸린 조건 주문이고 실행기는 멈춤 신호에 한 바퀴를 끝내고 멈춘다.
휴장일은 따로 알지 못한다 — 불필요하게 보류되면 workflow_dispatch 의 force 로 푼다.

설계 제약: 표준 라이브러리만 쓴다 (backend import 금지 · 어떤 venv 에서도 · git show 로 stdin 실행 가능).
출력은 개수와 까닭만 — 계획 · 종목 이름 · DB 값 · 경로 · 접속 문자열을 찍지 않는다.
종료 코드: 0 진행 · 10 보류.
"""
from __future__ import annotations

import os
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
HOLD_MODES = ("live", "test")
HOLD_STATES = ("APPROVED", "ENTRY_ARMED", "ENTRY_RETRY")
WINDOW_START_HOUR, WINDOW_END_HOUR = 4, 20          # 04:00 <= 지금 < 20:00 ET
CRON_SCRIPTS = ("biotech_h48v3_daily_server.sh", "scripts/backup.sh")
EXIT_PROCEED, EXIT_HOLD = 0, 10
READ_TRIES, READ_WAIT_SEC = 3, 2.0


def in_entry_window(now_utc: datetime) -> bool:
    """미국 동부시간 평일 04:00 ~ 20:00 이면 True (서머타임은 zoneinfo 가 처리)."""
    et = now_utc.astimezone(ET)
    return et.weekday() < 5 and WINDOW_START_HOUR <= et.hour < WINDOW_END_HOUR


def sqlite_path_from_env(env_file: Path, backend_dir: Path) -> Optional[Path]:
    """.env 의 DATABASE_URL 에서 sqlite 파일 경로만 뽑는다. 값은 출력하지 않는다. sqlite 가 아니면 None."""
    url = ""
    try:
        for raw in env_file.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line.startswith("DATABASE_URL="):
                url = line.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        return None
    if not url:
        url = "sqlite:///./data/tradebot.db"            # services/config.py 기본값과 같은 위치
    for prefix in ("sqlite+aiosqlite:///", "sqlite:///"):
        if url.startswith(prefix):
            rest = url[len(prefix):]
            if rest.startswith(":memory:") or not rest:
                return None
            p = Path(rest[2:] if rest.startswith("./") else rest)
            if rest.startswith("./") or not p.is_absolute():
                p = backend_dir / p
            return p
    return None


def count_entry_plans(db_path: Path) -> int:
    """읽기 전용으로 진입 대기 계획 수를 센다. 실패하면 예외 — 짧게 재시도한 뒤 호출쪽이 보류로 본다."""
    last: Optional[Exception] = None
    for attempt in range(READ_TRIES):
        try:
            con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2)
            try:
                q = (f"SELECT COUNT(*) FROM plan WHERE mode IN ({','.join('?' * len(HOLD_MODES))}) "
                     f"AND state IN ({','.join('?' * len(HOLD_STATES))})")
                return int(con.execute(q, (*HOLD_MODES, *HOLD_STATES)).fetchone()[0])
            finally:
                con.close()
        except Exception as e:  # noqa: BLE001
            last = e
            if attempt < READ_TRIES - 1:
                time.sleep(READ_WAIT_SEC)
    raise RuntimeError("DB 읽기 실패") from last


def running_cron_scripts() -> list[str]:
    """지금 실행 중인 crontab 스크립트의 이름 목록. 이 프로세스 자신은 제외한다."""
    out = subprocess.run(["ps", "-eo", "pid=,args="], capture_output=True, text=True, timeout=10, check=True).stdout
    me = os.getpid()
    found: list[str] = []
    for line in out.splitlines():
        pid_s, _, args = line.strip().partition(" ")
        if not pid_s.isdigit() or int(pid_s) == me:
            continue
        for name in CRON_SCRIPTS:
            if name in args and "deploy_guard" not in args:
                found.append(name.rsplit("/", 1)[-1])
    return found


def evaluate(
    db_path: Optional[Path],
    now_utc: datetime,
    procs_fn: Optional[Callable[[], list[str]]] = None,
    count_fn: Optional[Callable[[Path], int]] = None,
) -> tuple[bool, list[str]]:
    """(보류 여부, 까닭 목록). 까닭에는 개수와 종류만 담는다."""
    procs_fn = procs_fn or running_cron_scripts
    count_fn = count_fn or count_entry_plans
    reasons: list[str] = []
    try:
        n = count_fn(db_path) if db_path is not None else None
        if n is None:
            reasons.append("DB 위치를 알 수 없음(읽기 실패로 봄)")
    except Exception:  # noqa: BLE001
        n = None
        reasons.append("DB 읽기 실패(짧게 재시도 뒤에도)")
    if n and in_entry_window(now_utc):
        reasons.append(f"진입 대기 계획 {n}개 · 미국 동부 평일 04:00~20:00")
    try:
        procs = procs_fn()
    except Exception:  # noqa: BLE001
        procs = []
        reasons.append("프로세스 목록 읽기 실패")
    if procs:
        reasons.append("crontab 스크립트 실행 중: " + ", ".join(sorted(set(procs))))
    return bool(reasons), reasons


def main(argv: list[str]) -> int:
    root = Path.cwd()
    backend_dir = root / "backend"
    db = sqlite_path_from_env(backend_dir / ".env", backend_dir)
    hold, reasons = evaluate(db, datetime.now(timezone.utc))
    if hold:
        print("DEPLOY_GUARD=HOLD")
        for r in reasons:
            print(f"  - {r}")
        print("  다시 하려면 끝난 뒤 수동 실행하거나 force=true 로 실행하십시오.")
        return EXIT_HOLD
    print("DEPLOY_GUARD=PROCEED")
    return EXIT_PROCEED


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
