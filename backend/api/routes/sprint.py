"""1206-01 · 내 계좌 · 1억-Sprint 1단계 API (관리자 전용 · 공유 주소 없음 · 비로그인 401).

- 이미지는 브라우저가 계좌번호 영역을 지우고 줄인 그림(base64 JSON)으로만 받는다 (파일 올리기 아님 · 앱은 디스크에 쓰지 않음 · 웹 서버 임시 버퍼는 요청이 끝나면 지워짐(추정)).
- 이미지 · 모델 응답 · 금액을 로그에 쓰지 않는다. 읽기는 Anthropic 전용 (services/isa_capture.py).
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from backend.api.auth import require_sniper_token
from backend.services import isa_capture, sprint
from backend.services.db import get_session

router = APIRouter()
_AUTH = [Depends(require_sniper_token)]


class CaptureImage(BaseModel):
    media_type: str
    data: str = Field(max_length=int(isa_capture.MAX_IMAGE_BYTES * 4 / 3) + 16)  # base64 길이 상한 (1MB 원본)
    masked: bool  # 브라우저에서 계좌번호 영역을 지웠다고 확인한 그림만


class ReadBody(BaseModel):
    images: list[CaptureImage] = Field(min_length=1, max_length=isa_capture.MAX_IMAGES)

    @field_validator("images")
    @classmethod
    def _all_masked(cls, v):
        if not all(i.masked for i in v):
            raise ValueError("계좌번호 가림 확인이 안 된 그림이 있습니다.")
        return v


class HoldingIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: Optional[str] = Field(default=None, max_length=20)
    qty: Optional[float] = None
    avg_price: Optional[float] = None
    value: Optional[float] = None
    pnl: Optional[float] = None
    hand_edited: bool = False


class PreviewIn(BaseModel):
    kind: Optional[str] = Field(default=None, max_length=40)
    as_of: Optional[str] = Field(default=None, max_length=20)
    joined_on: Optional[str] = Field(default=None, max_length=10)
    lock_end: Optional[str] = Field(default=None, max_length=10)
    paid_total: Optional[float] = None
    paid_room: Optional[float] = None
    limit_total: Optional[float] = None
    total_value: Optional[float] = None
    total_pnl: Optional[float] = None
    holdings: list[HoldingIn] = Field(default_factory=list, max_length=60)


def _kst_now() -> datetime:
    return datetime.now(sprint.KST).replace(tzinfo=None)


@router.get("/summary", dependencies=_AUTH)
async def get_summary():
    async with get_session() as session:
        out = await sprint.build_summary(session, _kst_now())
    return {"ok": True, "generated_at": _kst_now().isoformat(timespec="minutes"), **out}


class SettingsIn(BaseModel):
    monthly_plan: Optional[float] = Field(default=None, ge=0, le=1_000_000_000)
    goal_amount: Optional[float] = Field(default=None, gt=0, le=100_000_000_000)
    max_single_pct: Optional[float] = Field(default=None, gt=0, le=100)
    max_bucket_pct: Optional[float] = Field(default=None, gt=0, le=100)
    loss_flag_pct: Optional[float] = Field(default=None, ge=-100, lt=0)
    target_weights: Optional[dict[str, float]] = None
    unclassified_gate_pct: Optional[float] = Field(default=None, gt=0, le=100)   # 미분류 보류 문턱 (기본 10)

    @field_validator("target_weights")
    @classmethod
    def _weights(cls, v):
        if v is None:
            return v
        if not v or any(w < 0 or w > 100 for w in v.values()) or abs(sum(v.values()) - 100) > 0.01:
            raise ValueError("목표 비중은 0~100 이고 합이 100 이어야 합니다.")
        return v


@router.get("/settings", dependencies=_AUTH)
async def get_settings():
    async with get_session() as session:
        return {"ok": True, **await sprint.load_settings(session)}


@router.put("/settings", dependencies=_AUTH)
async def put_settings(body: SettingsIn):
    async with get_session() as session:
        for k in body.model_fields_set:
            v = getattr(body, k)
            if v is not None:
                await sprint.save_setting(session, k, v)
    async with get_session() as session:
        return {"ok": True, **await sprint.load_settings(session)}


class BucketRow(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    bucket: str = Field(min_length=1, max_length=40)
    risk_group: Optional[str] = Field(default=None, max_length=40)


class BucketsIn(BaseModel):
    rows: list[BucketRow] = Field(max_length=200)


@router.get("/buckets", dependencies=_AUTH)
async def get_buckets():
    async with get_session() as session:
        m = await sprint.load_bucket_map(session)
        cfg = await sprint.load_settings(session)
        _, holdings = await sprint.latest_snapshot(session)
    return {"ok": True, "rows": [{"name": n, **v} for n, v in sorted(m.items())],
            "isa_names": [h["name"] for h in holdings],
            "buckets": sprint.selectable_buckets(cfg["target_weights"]),
            "target_buckets": list(cfg["target_weights"].keys()), "generic_buckets": list(sprint.GENERIC_BUCKETS)}


@router.put("/buckets", dependencies=_AUTH)
async def put_buckets(body: BucketsIn):
    from backend.services.models import SprintBucketMap

    async with get_session() as session:
        cfg = await sprint.load_settings(session)
        allowed = set(sprint.selectable_buckets(cfg["target_weights"]))
        bad = sorted({r.bucket for r in body.rows if r.bucket not in allowed})
        if bad:   # 오타가 「목표 밖」 묶음으로 조용히 들어가지 않게 목록에 없는 이름은 거부 (Fable 권고 2)
            raise HTTPException(status_code=422, detail={"message": "묶음 이름이 목록에 없습니다. 목록에서 골라 주십시오.", "invalid": bad})
        for r in body.rows:
            row = await session.get(SprintBucketMap, r.name)
            if row is None:
                session.add(SprintBucketMap(name=r.name, bucket=r.bucket, risk_group=r.risk_group or None))
            else:
                row.bucket, row.risk_group = r.bucket, r.risk_group or None
    return {"ok": True, "saved": len(body.rows)}


@router.delete("/buckets", dependencies=_AUTH)
async def delete_bucket(name: str):
    from backend.services.models import SprintBucketMap

    async with get_session() as session:
        row = await session.get(SprintBucketMap, name)
        if row is not None:
            await session.delete(row)
    return {"ok": True}


# ─── ISA 캡처 ─────────────────────────────────────────────────────────────────

@router.post("/isa/read", dependencies=_AUTH)
async def read_isa(body: ReadBody):
    """그림 → 미리보기 + 검산 · 저장하지 않는다. 하루 10번 · 실패는 「읽지 못함」."""
    async with get_session() as session:
        allowed = await sprint.reserve_read(session, _kst_now().date(), isa_capture.DAILY_READ_LIMIT)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"하루 읽기는 {isa_capture.DAILY_READ_LIMIT}번까지입니다. 내일 다시 시도해 주십시오.")
    try:
        preview, dropped = await isa_capture.read_capture([i.model_dump(include={"media_type", "data"}) for i in body.images])
    except isa_capture.CaptureError as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "preview": preview, "account_like_dropped": dropped, **sprint.verify_preview(preview)}


@router.post("/isa/verify", dependencies=_AUTH)
async def verify_isa(body: PreviewIn):
    """미리보기에서 칸을 고친 뒤 다시 검산 (저장 아님)."""
    return {"ok": True, **sprint.verify_preview(body.model_dump())}


@router.post("/isa/snapshots", dependencies=_AUTH)
async def save_isa(body: PreviewIn):
    """검산 4가지를 서버에서 다시 돌려 모두 통과해야 저장한다 (화면 단추 상태를 믿지 않는다)."""
    p = body.model_dump()
    v = sprint.verify_preview(p)
    if not v["ok"]:
        raise HTTPException(status_code=422, detail={"message": "검산을 통과하지 못해 저장하지 않았습니다.", "checks": v["checks"]})
    if sprint.parse_as_of(p) is None:
        raise HTTPException(status_code=422, detail={"message": "기준 시각을 읽지 못했습니다. 칸에 YYYY-MM-DD HH:MM 으로 적어 주십시오.", "checks": v["checks"]})
    async with get_session() as session:
        sid = await sprint.save_snapshot(session, p)
    return {"ok": True, "id": sid}


@router.delete("/isa/snapshots/{snapshot_id}", dependencies=_AUTH)
async def delete_isa(snapshot_id: int):
    """저장 취소 = 지움 표시 (행은 남김)."""
    async with get_session() as session:
        done = await sprint.mark_deleted(session, snapshot_id)
    if not done:
        raise HTTPException(status_code=404, detail="없거나 이미 지운 캡처입니다.")
    return {"ok": True, "id": snapshot_id}


@router.get("/isa/snapshots", dependencies=_AUTH)
async def list_isa():
    from backend.services.models import IsaSnapshot

    async with get_session() as session:
        rows = (await session.execute(select(IsaSnapshot).order_by(IsaSnapshot.id.desc()).limit(10))).scalars().all()
    return {"ok": True, "snapshots": [{"id": r.id, "captured_at": r.captured_at.isoformat(timespec="minutes"),
                                       "deleted": r.deleted_at is not None} for r in rows]}
