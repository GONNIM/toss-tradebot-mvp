"""1205-01 · /health 에 판 번호(git_sha · version)를 더했다 · 하트비트 숫자는 그대로."""
import pytest
from httpx import ASGITransport, AsyncClient

from backend.api.main import app


async def _get():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        return (await c.get("/health")).json()


async def test_health_has_git_sha_and_version(monkeypatch):
    monkeypatch.setenv("GIT_SHA", "abc1234")
    body = await _get()
    assert body["git_sha"] == "abc1234"
    assert body["version"] == app.version
    assert body["status"] == "ok" and "plan_executor_heartbeat_age_sec" in body


async def test_health_git_sha_null_when_unset(monkeypatch):
    monkeypatch.delenv("GIT_SHA", raising=False)
    from backend.services import config
    monkeypatch.setattr(config, "get", lambda name, default=None: None if name == "GIT_SHA" else default)
    assert (await _get())["git_sha"] is None
