"""1201-01 · PDF 읽기가 이벤트 루프를 막지 않는지 (교훈 #29).

pdfplumber 파싱은 동기라 async 함수에서 직접 부르면 API 전체가 멈춘다.
파싱 함수를 가짜로 바꿔, 이벤트 루프와 다른 스레드에서 실행되는지 본다. 바깥 호출 없음.
"""
from __future__ import annotations

import threading
from datetime import date
from pathlib import Path

import pytest

from backend.discovery.sector_leaders import ingest as I


class _Stop(Exception):
    """파싱 직후 멈추기 위한 표식 (DB 단계는 이 시험의 대상이 아님)."""


@pytest.mark.asyncio
async def test_ingest_pdf_parses_off_event_loop(monkeypatch):
    loop_thread = threading.get_ident()
    seen: dict[str, int] = {}

    def fake_items(_path, _month):
        seen["items"] = threading.get_ident()
        return []

    def fake_regions(_path, _month):
        seen["regions"] = threading.get_ident()
        raise _Stop

    monkeypatch.setattr(I, "parse_item_timeseries", fake_items)
    monkeypatch.setattr(I, "parse_region_timeseries", fake_regions)

    with pytest.raises(_Stop):
        await I.ingest_pdf(None, Path("x.pdf"), date(2026, 12, 1))  # type: ignore[arg-type]

    assert seen["items"] != loop_thread
    assert seen["regions"] != loop_thread
