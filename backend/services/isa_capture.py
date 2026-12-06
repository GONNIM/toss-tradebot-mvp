"""1206-01 · ISA 앱 캡처 읽기 (Anthropic 전용 · 대체 경로 없음).

지키는 것 (Fable 1206-01b 막음 1 · 6 · 7 · 8 · 9):
- 공용 대체 경로(FallbackLLM · LLM_PROVIDER · Z.ai · OpenAI)를 쓰지 않는다. 이 파일은 llm.py 에서 기본 모델 이름 상수만 가져온다.
  실패 · 키 없음이면 「읽지 못함」으로 끝낸다. 읽은 결과도 다른 곳으로 보내지 않는다.
- 이미지 · 모델 응답 원문 · 금액을 로그에 쓰지 않는다 (예외 종류 이름만). 앱은 디스크에 쓰지 않는다 (메모리에서만). 웹 서버 임시 버퍼는 요청이 끝나면 지워짐(추정 · 운영 설정 미확인).
- 모델에는 계좌번호를 옮겨 적지 말라고 지시하고, 응답 글자 칸에 계좌번호 모양이 있으면 그 값을 버린다.
- 시간 제한 120초 · 한 번 6장 · 장당 1MB · 하루 10번 (운영 웹 서버 요청 상한 10MB 안 · 6장 base64 약 8MB) (하루 횟수는 sprint.reserve_read 가 서버 DB 로 센다).
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
from typing import Any, Optional

from backend.services.llm import DEFAULT_ANTHROPIC_MODEL  # 상수만 · 클라이언트 클래스는 가져오지 않는다

logger = logging.getLogger(__name__)

MAX_IMAGES = 6
MAX_IMAGE_BYTES = 1 * 1024 * 1024  # 운영 nginx 요청 상한 10MB(12/06 실측 9,900KB 통과 · 10,300KB 413) · 6장 × base64 1.33 ≈ 8MB
DAILY_READ_LIMIT = 10
READ_TIMEOUT_SEC = 120.0
ALLOWED_MEDIA = ("image/jpeg", "image/png", "image/webp")
READ_FAIL = "읽지 못했습니다. 잠시 뒤 다시 올려 주십시오."

# 계좌번호 모양: 숫자-숫자-숫자 (예 123-45-678901) 또는 숫자 10자리 이상 연속
_ACCOUNT_RE = re.compile(r"\d{2,}\s*-\s*\d{2,}\s*-\s*\d{2,}|\d{10,}")

SYSTEM_PROMPT = (
    "당신은 증권 앱 화면 캡처에서 숫자를 옮겨 적는 도구다. 반드시 유효한 JSON 객체 하나만 출력한다. "
    "화면에 보이는 값만 옮기고 추측하거나 계산해 채우지 않는다. 보이지 않는 칸은 null 로 둔다. "
    "계좌번호 · 이름 · 연락처 · 로그인 정보는 화면에 보여도 절대 옮겨 적지 않는다. "
    "금액은 원 단위 숫자(쉼표 없이)로 쓴다."
)
USER_PROMPT = (
    "첨부한 ISA 계좌 화면 캡처들에서 아래 JSON 모양으로 옮겨 적으십시오.\n"
    '{"kind": "계좌 유형 글자", "as_of": "화면 기준 시각 YYYY-MM-DD HH:MM", "joined_on": "가입일 YYYY-MM-DD",'
    ' "lock_end": "의무 가입 기간 끝나는 날 YYYY-MM-DD", "paid_total": 누적 납입 금액, "paid_room": 납입 가능 금액,'
    ' "limit_total": 납입 한도, "total_value": 평가금액 합계, "total_pnl": 평가손익 합계,'
    ' "holdings": [{"name": "종목명", "code": "종목 코드 또는 null", "qty": 수량, "avg_price": 평균 매입가,'
    ' "value": 평가금액, "pnl": 평가손익}]}\n'
    "여러 장에 같은 종목이 겹쳐 보이면 한 번만 적습니다. JSON 이외의 글은 쓰지 않습니다."
)


class CaptureError(Exception):
    """읽기 실패 · 메시지는 사용자에게 보여도 되는 고정 문구."""


def decode_images(images: list[dict]) -> list[dict]:
    """[{media_type, data(base64)}] 를 검사하고 SDK 형식 블록으로 바꾼다. 큰 것 · 이상한 것은 CaptureError."""
    if not images or len(images) > MAX_IMAGES:
        raise CaptureError(f"그림은 한 번에 1~{MAX_IMAGES}장까지 읽을 수 있습니다.")
    blocks = []
    for img in images:
        media = img.get("media_type")
        data = img.get("data") or ""
        if media not in ALLOWED_MEDIA:
            raise CaptureError("그림 형식은 JPEG · PNG · WEBP 만 읽을 수 있습니다.")
        try:
            raw = base64.b64decode(data, validate=True)
        except (binascii.Error, ValueError):
            raise CaptureError("그림을 해석하지 못했습니다.") from None
        if not raw or len(raw) > MAX_IMAGE_BYTES:
            raise CaptureError("그림 한 장은 1MB 이하여야 합니다.")
        blocks.append({"type": "image", "source": {"type": "base64", "media_type": media, "data": data}})
    return blocks


def _make_client():
    """Anthropic 클라이언트 · 시험은 이 함수를 바꿔 가짜를 넣는다. 재시도 0회 · 시간 제한 120초."""
    import anthropic

    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise CaptureError(READ_FAIL)
    return anthropic.AsyncAnthropic(api_key=key, timeout=READ_TIMEOUT_SEC, max_retries=0)


def has_account_number(text: Any) -> bool:
    return isinstance(text, str) and bool(_ACCOUNT_RE.search(text))


def scrub_preview(preview: dict) -> int:
    """글자 칸(유형 · 종목명 · 코드)에 계좌번호 모양이 있으면 그 값을 버린다 (제자리 수정) · 버린 개수.

    날짜 칸은 YYYY-MM-DD 모양이 계좌번호 모양과 같아 normalize 가 따로 엄격하게 거른다."""
    n = 0
    if has_account_number(preview.get("kind")):
        preview["kind"] = None
        n += 1
    for h in preview.get("holdings") or []:
        if has_account_number(h.get("name")):
            h["name"] = "(가려짐)"
            n += 1
        if has_account_number(h.get("code")):
            h["code"] = None
            n += 1
    return n


def _loads(raw: str) -> dict:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("json 없음")
    obj = json.loads(text[start:end + 1])
    if not isinstance(obj, dict):
        raise ValueError("객체 아님")
    return obj


def _num(v: Any) -> Optional[float]:
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        t = v.replace(",", "").replace("원", "").replace("+", "").strip()
        try:
            return float(t)
        except ValueError:
            return None
    return None


_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?")


def _date_text(v: Any, with_time: bool = False) -> Optional[str]:
    """YYYY-MM-DD (기준 시각은 뒤에 HH:MM 허용) 모양만 통과 · 아니면 None."""
    if not isinstance(v, str):
        return None
    m = _DATE_RE.match(v.strip())
    if not m:
        return None
    out = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    if with_time and m.group(4):
        out += f" {m.group(4)}:{m.group(5)}"
    return out


def normalize(obj: dict) -> dict:
    """모델 JSON → 미리보기 모양 (숫자 칸은 숫자 또는 None). 내용을 로그에 쓰지 않는다."""
    holdings = []
    for h in obj.get("holdings") or []:
        if not isinstance(h, dict) or not h.get("name"):
            continue
        holdings.append({
            "name": str(h["name"])[:120],
            "code": (str(h["code"])[:20] if h.get("code") else None),
            "qty": _num(h.get("qty")), "avg_price": _num(h.get("avg_price")),
            "value": _num(h.get("value")), "pnl": _num(h.get("pnl")),
            "hand_edited": False,
        })
    return {
        "kind": (str(obj["kind"])[:40] if obj.get("kind") else None),
        "as_of": _date_text(obj.get("as_of"), True),
        "joined_on": _date_text(obj.get("joined_on")),
        "lock_end": _date_text(obj.get("lock_end")),
        "paid_total": _num(obj.get("paid_total")), "paid_room": _num(obj.get("paid_room")),
        "limit_total": _num(obj.get("limit_total")),
        "total_value": _num(obj.get("total_value")), "total_pnl": _num(obj.get("total_pnl")),
        "holdings": holdings,
    }


async def read_capture(images: list[dict]) -> tuple[dict, int]:
    """그림 → (미리보기 dict, 버린 계좌번호 모양 개수). 실패는 CaptureError (대체 경로 없음)."""
    blocks = decode_images(images)
    try:
        client = _make_client()
    except CaptureError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("[isa_capture] 클라이언트 만들기 실패 · %s", type(exc).__name__)
        raise CaptureError(READ_FAIL) from None
    try:
        message = await client.messages.create(
            model=DEFAULT_ANTHROPIC_MODEL,
            max_tokens=4000,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": [*blocks, {"type": "text", "text": USER_PROMPT}]}],
        )
        raw = "".join(b.text for b in message.content if getattr(b, "type", "text") == "text" and hasattr(b, "text"))
        obj = _loads(raw)
    except CaptureError:
        raise
    except Exception as exc:  # noqa: BLE001 · 응답 원문 · 요청 내용은 쓰지 않는다 (예외 종류만)
        logger.warning("[isa_capture] 읽기 실패 · %s", type(exc).__name__)
        raise CaptureError(READ_FAIL) from None
    finally:
        try:
            await client.close()
        except Exception:  # noqa: BLE001
            pass
    preview = normalize(obj)
    return preview, scrub_preview(preview)
