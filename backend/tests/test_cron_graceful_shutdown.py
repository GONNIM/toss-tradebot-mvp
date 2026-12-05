"""1205-01 · cron 데몬 종료 순서: 새 잡 멈춤 → 돌던 잡 기다림(한도 안) → 계획 실행기 멈춤 → 스케줄러 종료.

예전에는 실행기를 멈춘 뒤 scheduler.shutdown(wait=True) 를 불렀고, APScheduler 3.11 AsyncIOExecutor 는
wait 를 무시하고 돌던 잡을 취소했다.
"""
import asyncio

import pytest
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from backend.scheduler.cron import RunningJobs, graceful_shutdown


class _FakeScheduler:
    def __init__(self, log):
        self.log = log

    def pause(self):
        self.log.append("pause")

    def shutdown(self, wait=True):
        self.log.append("shutdown")


class _FakeRunning:
    def __init__(self, log, busy_polls):
        self.log, self.busy = log, busy_polls

    @property
    def count(self):
        if self.busy > 0:
            self.busy -= 1
            return 1
        return 0

    async def wait_idle(self, timeout, poll=0.2):
        self.log.append("wait_idle")
        return True


async def test_order_pause_wait_stop_executor_shutdown():
    log = []

    async def stop_executor():
        log.append("stop_executor")

    await graceful_shutdown(_FakeScheduler(log), _FakeRunning(log, 0), stop_executor, drain_timeout=1)
    assert log == ["pause", "wait_idle", "stop_executor", "shutdown"]


async def test_waits_for_running_job_then_stops_executor_last():
    sched = AsyncIOScheduler()
    running = RunningJobs(sched)
    log = []
    done = asyncio.Event()

    async def slow_job():
        log.append("job_start")
        await asyncio.sleep(0.4)
        log.append("job_end")
        done.set()

    sched.start()
    sched.add_job(slow_job, "date", id="slow")
    for _ in range(50):
        if running.count:
            break
        await asyncio.sleep(0.02)
    assert running.count == 1

    async def stop_executor():
        log.append("stop_executor")

    await graceful_shutdown(sched, running, stop_executor, drain_timeout=5, poll=0.05)
    assert log == ["job_start", "job_end", "stop_executor"]
    assert running.count == 0


async def test_gives_up_after_limit_and_still_stops():
    sched = AsyncIOScheduler()
    running = RunningJobs(sched)
    log = []

    async def never_ends():
        try:
            await asyncio.sleep(30)
        finally:
            log.append("job_cancelled")

    sched.start()
    sched.add_job(never_ends, "date", id="never")
    for _ in range(50):
        if running.count:
            break
        await asyncio.sleep(0.02)

    async def stop_executor():
        log.append("stop_executor")

    t0 = asyncio.get_event_loop().time()
    await graceful_shutdown(sched, running, stop_executor, drain_timeout=0.3, poll=0.05)
    assert asyncio.get_event_loop().time() - t0 < 3
    await asyncio.sleep(0.1)
    assert log[0] == "stop_executor" and "job_cancelled" in log


async def test_idle_returns_immediately():
    sched = AsyncIOScheduler()
    running = RunningJobs(sched)
    sched.start()
    assert await running.wait_idle(1, poll=0.01) is True
    sched.shutdown(wait=False)


async def test_new_jobs_do_not_start_after_pause():
    sched = AsyncIOScheduler()
    running = RunningJobs(sched)
    ran = []

    async def job():
        ran.append(1)

    sched.start()
    sched.pause()
    sched.add_job(job, "date", id="late")
    await asyncio.sleep(0.3)
    assert ran == []
    sched.shutdown(wait=False)


async def test_missed_job_does_not_leave_count_stuck():
    """Fable 2차 막음 A · 늦어서 놓친 잡은 SUBMITTED 뒤 MISSED 만 나온다 → 개수가 0 으로 돌아와야 한다."""
    from datetime import datetime, timedelta

    sched = AsyncIOScheduler()
    running = RunningJobs(sched)
    ran = []

    async def job():
        ran.append(1)

    sched.start()
    sched.add_job(job, "date", run_date=datetime.now() - timedelta(seconds=10), misfire_grace_time=1, id="late")
    await asyncio.sleep(0.5)
    assert ran == []
    assert running.count == 0
    assert await running.wait_idle(0.2, poll=0.01) is True
    sched.shutdown(wait=False)
