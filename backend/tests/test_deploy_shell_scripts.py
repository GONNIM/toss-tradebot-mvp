"""1205-01 · 배포 셸 함수(deploy/lib) · next.config 스위치 시험을 pytest 에서 함께 돈다."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def _run(script):
    return subprocess.run(["bash", str(ROOT / "deploy" / "tests" / script)], capture_output=True, text=True, timeout=120)


@pytest.mark.skipif(shutil.which("git") is None, reason="git 필요")
def test_deploy_marks_shell_functions():
    r = _run("test_deploy_marks.sh")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "ALL OK" in r.stdout


@pytest.mark.skipif(shutil.which("node") is None, reason="node 필요")
def test_next_config_skips_checks_only_when_switch_is_1():
    r = _run("test_next_config.sh")
    assert r.returncode == 0, r.stdout + r.stderr


def test_systemd_dropins_have_stop_timeouts():
    cron = (ROOT / "deploy/systemd/tradebot-cron.service.d/10-stop.conf").read_text()
    api = (ROOT / "deploy/systemd/tradebot-api.service.d/10-stop.conf").read_text()
    assert "[Service]" in cron and "TimeoutStopSec=300" in cron
    assert "[Service]" in api and "TimeoutStopSec=30" in api


def test_cron_drain_limit_is_shorter_than_systemd_stop_timeout():
    from backend.scheduler.cron import DRAIN_TIMEOUT_SEC
    assert DRAIN_TIMEOUT_SEC + 30 <= 300
