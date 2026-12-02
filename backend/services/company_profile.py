"""국내 종목 기업 정보 채우기 (1201-02 · 2026-12-01).

왜: 종목 화면(/stock/<코드>)에 회사 기본 정보(시가총액 · 발행주식수 · 상장일 · 설립일 · 대표이사 · 업종 · 영문 이름 · 홈페이지 · 결산월)를
    보여 달라는 사용자 요청. 비로그인에게도 보이므로 공개 자료만 쓴다 (야후 · 네이버 · FnGuide 글은 쓰지 않는다).

어디서 (12/01 실제 응답으로 칸 이름 확인):
- 한국거래소 종목 설명: FinanceDataReader `StockListing('KRX-DESC')` 가 읽는 `data/listing/desc/<YYYY-MM-DD>.csv` 를 직접 읽는다 (12/02 · 그날 파일이 없으면 앞 날짜 · FDR 0.9.202 · 원 출처 data.krx.co.kr 를 FinanceData/fdr_krx_data_cache
  저장소가 날마다 옮긴 공개 사본). 열 Code · Name · Market · Sector(소속부) · Industry(업종) · Products(주요 제품) · ListingDate ·
  SettleMonth · Representative · HomePage · Region.
- 한국거래소 시가총액 · 상장주식수: 같은 공개 사본의 `data/listing/krx/<YYYY-MM-DD>.csv` (FDR StockListing('KRX') 가 읽는 파일 · 열 Code · Close ·
  Marcap · Stocks). 장 전에 만든 그날 파일은 Marcap 이 모두 비어 있어(12/01 04:00 판 확인), 최근 날짜부터 거꾸로 7일 안에서
  Marcap 이 채워진 첫 파일을 쓰고 그 날짜를 기준일로 남긴다.
- DART corpCode.xml (ZIP): 열 corp_code · corp_name · corp_eng_name · stock_code · modify_date → 종목코드 ↔ 고유번호 · 영문 이름.
- DART company.json: 열 status · corp_name · corp_name_eng · stock_code · ceo_nm · corp_cls · induty_code · est_dt(YYYYMMDD) · acc_mt ·
  hm_url · ir_url … → 설립일(est_dt)만 쓴다. 회사마다 한 번씩 불러야 해서 한 번 실행에 DART_CAP 곳까지만 · 30일 지나면 다시.

어떻게 (교훈 #3 · #20 · #29):
- 새 표 kr_company_profile 에만 쓴다. upsert 만 · 지우지 않는다.
- 동기 라이브러리(FDR · pandas · ZIP 풀기)는 asyncio.to_thread 로 돌린다. DART 회사 호출은 httpx 비동기 + 사이 쉼.
- 바깥 호출 중에는 DB 세션을 쥐지 않는다. 쓰기는 짧은 세션으로 나눈다.
- 종목 설명 행이 MIN_ROWS 미만이면 표를 건드리지 않고 예외 → 잡이 시스템 알림.
- 화면 API(read_profile)는 표를 읽기만 한다. 비로그인 요청이 바깥 호출을 일으키지 않는다.
"""
from __future__ import annotations

import asyncio
import io
import logging
import os
import sys
import zipfile
from datetime import date, datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional
from xml.etree import ElementTree

logger = logging.getLogger(__name__)

MIN_ROWS = 1500            # 코스피 + 코스닥 + 코넥스 2,800곳 남짓 · 이보다 적으면 목록이 잘린 것으로 본다
DART_CAP = 1500            # 한 번 실행에 DART company.json 을 부르는 회사 수 상한 (DART 하루 한도 2만 · 다른 잡과 나눠 씀)
DART_SLEEP_SEC = 0.25      # DART 호출 사이 쉼
DART_REFRESH_DAYS = 30     # 설립일은 바뀌지 않지만 대표 · 영문 이름 보조값을 위해 30일마다 다시
CAP_LOOKBACK_DAYS = 7      # 시가총액 파일을 찾을 날짜 범위
DESC_LOOKBACK_DAYS = 7     # 종목 설명 파일을 찾을 날짜 범위 (그날 파일은 15시대 게시 · 교훈 #30)
CAP_TOLERANCE = 0.10       # 시가총액 ≈ 종가 × 주식수 검산 허용 편차 (메모리 sanity invariants)
KRX_CACHE_URL = "https://raw.githubusercontent.com/FinanceData/fdr_krx_data_cache/refs/heads/master/data/listing/krx/{d}.csv"
KRX_DESC_URL = "https://raw.githubusercontent.com/FinanceData/fdr_krx_data_cache/refs/heads/master/data/listing/desc/{d}.csv"
DART_BASE = "https://opendart.fss.or.kr/api"
_KST = timezone(timedelta(hours=9))


class ListingTooSmall(RuntimeError):
    """받은 종목 설명 행이 MIN_ROWS 미만 — 표를 바꾸지 않았다."""


class DartRateLimited(RuntimeError):
    """DART 가 한도 초과(020)를 알림 — 이번 실행에서는 더 부르지 않는다."""


# ─── 값 다듬기 ───────────────────────────────────────────────────────────

def _s(v: Any, n: int) -> Optional[str]:
    if v is None:
        return None
    try:
        import math

        if isinstance(v, float) and math.isnan(v):
            return None
    except Exception:  # noqa: BLE001
        pass
    t = str(v).strip()
    if not t or t.lower() in {"nan", "nat", "none", "-"}:
        return None
    return t[:n]


def _num(v: Any) -> Optional[float]:
    try:
        f = float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None
    if f != f or f <= 0:          # NaN · 0 이하
        return None
    return f


def _ymd(v: Any) -> Optional[str]:
    """YYYYMMDD · YYYY-MM-DD · 날짜 객체 → YYYY-MM-DD. 읽지 못하면 None."""
    if v is None:
        return None
    if hasattr(v, "strftime"):
        try:
            return v.strftime("%Y-%m-%d")
        except (ValueError, TypeError):
            return None
    t = str(v).strip()[:10]
    if len(t) == 8 and t.isdigit():
        t = f"{t[:4]}-{t[4:6]}-{t[6:]}"
    try:
        datetime.strptime(t, "%Y-%m-%d")
    except ValueError:
        return None
    return t


def _code(v: Any) -> Optional[str]:
    """국내 종목 코드 (영문 대문자 · 숫자 6자 · 숫자 하나 이상 · 예 0000J0 같은 새 코드 포함 · broker_links.is_kr_code 와 같은 기준)."""
    from backend.services.broker_links import is_kr_code

    c = str(v or "").strip().upper()
    return c if is_kr_code(c) else None


def clean_desc_rows(records: list[dict]) -> dict[str, dict]:
    """KRX-DESC 행 → {코드: 값}. 국내 코드 모양만 · 코드 중복은 첫 행."""
    out: dict[str, dict] = {}
    for r in records:
        code = _code(r.get("Code"))
        if code is None or code in out:
            continue
        out[code] = {
            "name": _s(r.get("Name"), 100),
            "market": _s(r.get("Market"), 10),
            "dept": _s(r.get("Sector"), 50),
            "industry": _s(r.get("Industry"), 100),
            "products": _s(r.get("Products"), 300),
            "listing_date": _ymd(r.get("ListingDate")),
            "settle_month": _s(r.get("SettleMonth"), 10),
            "representative": _s(r.get("Representative"), 100),
            "homepage": _s(r.get("HomePage"), 200),
        }
    return out


def clean_cap_rows(records: list[dict]) -> dict[str, tuple[float, float]]:
    """시가총액 파일 행 → {코드: (시가총액, 주식수)}. 시가총액 ≈ 종가 × 주식수 검산이 맞는 행만 (종가가 없으면 검산 없이 받음)."""
    out: dict[str, tuple[float, float]] = {}
    for r in records:
        code = _code(r.get("Code"))
        if code is None:
            continue
        cap, shares, close = _num(r.get("Marcap")), _num(r.get("Stocks")), _num(r.get("Close"))
        if cap is None or shares is None:
            continue
        if close is not None and abs(close * shares - cap) / cap > CAP_TOLERANCE:
            continue
        out.setdefault(code, (cap, shares))
    return out


# ─── 바깥 호출 (동기 · to_thread 에서만 부른다) ──────────────────────────

def fetch_krx_desc(today: Optional[date] = None, get: Optional[Callable[[str], Any]] = None) -> list[dict]:
    """종목 설명 파일 (FDR StockListing('KRX-DESC') 가 읽는 같은 공개 사본). 최근 날짜부터 거꾸로 DESC_LOOKBACK_DAYS 일 안에서
    MIN_ROWS 넘는 첫 파일을 쓴다. 그날 파일은 15시대에야 올라와서 장 중에는 404 가 난다 (교훈 #30 · 12/02 11:43 첫 채움 실패).
    모두 없으면 빈 목록 → refresh_profiles 가 ListingTooSmall 로 멈춘다."""
    import httpx
    import pandas as pd

    fetch = get or (lambda url: httpx.get(url, timeout=30.0))
    d0 = today or datetime.now(_KST).date()
    for i in range(DESC_LOOKBACK_DAYS + 1):
        d = d0 - timedelta(days=i)
        try:
            r = fetch(KRX_DESC_URL.format(d=d.isoformat()))
        except httpx.HTTPError as e:
            logger.warning("[company] 종목 설명 파일 %s 받기 실패 · %s", d, type(e).__name__)
            continue
        if r.status_code != 200:
            continue
        df = pd.read_csv(io.StringIO(r.content.decode("utf-8-sig")), dtype={"Code": str})
        if len(df) >= MIN_ROWS and "Code" in df:
            logger.info("[company] 종목 설명 파일 %s 사용 (%d행)", d, len(df))
            return df.to_dict("records")
    return []


def fetch_krx_caps(today: Optional[date] = None) -> tuple[Optional[str], list[dict]]:
    """최근 날짜부터 거꾸로 CAP_LOOKBACK_DAYS 일 안에서 Marcap 이 절반 넘게 채워진 첫 파일. 없으면 (None, [])."""
    import httpx
    import pandas as pd

    d0 = today or datetime.now(_KST).date()
    for i in range(CAP_LOOKBACK_DAYS + 1):
        d = d0 - timedelta(days=i)
        try:
            r = httpx.get(KRX_CACHE_URL.format(d=d.isoformat()), timeout=30.0)
        except httpx.HTTPError as e:
            logger.warning("[company] 시가총액 파일 %s 받기 실패 · %s", d, type(e).__name__)
            continue
        if r.status_code != 200:
            continue
        df = pd.read_csv(io.StringIO(r.text), dtype={"Code": str})
        if len(df) >= MIN_ROWS and "Marcap" in df and df["Marcap"].notna().mean() > 0.5:
            return d.isoformat(), df.to_dict("records")
    return None, []


def fetch_corp_map() -> dict[str, tuple[str, Optional[str]]]:
    """DART corpCode.xml → {종목코드: (고유번호, 영문 이름)}. 키가 없거나 실패하면 빈 dict."""
    import httpx

    from backend.discovery.data_sources.dart import client as dart_client

    if not dart_client.is_configured():
        return {}
    r = httpx.get(f"{DART_BASE}/corpCode.xml", params={"crtfc_key": dart_client._api_key()}, timeout=60.0)
    r.raise_for_status()
    try:
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            xml_bytes = zf.read(zf.namelist()[0])
    except zipfile.BadZipFile:
        logger.warning("[company] corpCode 응답이 ZIP 이 아님 (앞 120자 숨김)")
        return {}
    return parse_corp_xml(xml_bytes)


def parse_corp_xml(xml_bytes: bytes) -> dict[str, tuple[str, Optional[str]]]:
    if b"<!DOCTYPE" in xml_bytes[:500]:        # 외부 엔티티는 읽지 않는다
        return {}
    out: dict[str, tuple[str, Optional[str]]] = {}
    for it in ElementTree.fromstring(xml_bytes).findall("list"):
        sc = _code(it.findtext("stock_code"))
        cc = (it.findtext("corp_code") or "").strip()
        if sc and len(cc) == 8:
            prev = out.get(sc)
            md = (it.findtext("modify_date") or "").strip()
            if prev is None or md > prev[2]:
                out[sc] = (cc, _s(it.findtext("corp_eng_name"), 200), md)  # type: ignore[assignment]
    return {k: (v[0], v[1]) for k, v in out.items()}


async def fetch_company(corp_code: str) -> Optional[dict]:
    """DART company.json 한 곳. 한도 초과(020)는 DartRateLimited · 그 밖의 실패는 None."""
    import httpx

    from backend.discovery.data_sources.dart import client as dart_client

    try:
        async with httpx.AsyncClient() as c:
            r = await c.get(f"{DART_BASE}/company.json",
                            params={"crtfc_key": dart_client._api_key(), "corp_code": corp_code}, timeout=15.0)
        data = r.json()
    except Exception as e:  # noqa: BLE001
        logger.warning("[company] DART company %s 실패 · %s", corp_code, type(e).__name__)
        return None
    if data.get("status") == "020":
        raise DartRateLimited("DART 요청 한도 초과(020)")
    return data


# ─── 표 ──────────────────────────────────────────────────────────────────

async def _ensure_table() -> None:
    from backend.services.db import engine
    from backend.services.models import KrCompanyProfile

    async with engine.begin() as conn:
        await conn.run_sync(KrCompanyProfile.__table__.create, checkfirst=True)


async def table_empty() -> bool:
    from sqlalchemy import func, select

    from backend.services.db import get_session
    from backend.services.models import KrCompanyProfile

    await _ensure_table()
    async with get_session() as s:
        return ((await s.execute(select(func.count()).select_from(KrCompanyProfile))).scalar() or 0) == 0


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def refresh_profiles(
    *,
    fetch_desc: Optional[Callable[[], list[dict]]] = None,
    fetch_caps: Optional[Callable[[], tuple[Optional[str], list[dict]]]] = None,
    fetch_corp: Optional[Callable[[], dict]] = None,
    fetch_one: Optional[Callable[[str], Awaitable[Optional[dict]]]] = None,
    dart_cap: int = DART_CAP,
    sleep_sec: float = DART_SLEEP_SEC,
    dart_on: Optional[bool] = None,
) -> dict[str, Any]:
    """기업 정보 표를 채운다. 종목 설명이 MIN_ROWS 미만이거나 오류면 예외 (표는 그대로).

    시가총액 · DART 단계는 실패해도 앞 단계 결과를 남기고 통계에 적는다.
    """
    from sqlalchemy import or_, select

    from backend.discovery.data_sources.dart import client as dart_client
    from backend.services.db import get_session
    from backend.services.models import KrCompanyProfile

    stats: dict[str, Any] = {"desc": 0, "inserted": 0, "updated": 0, "caps": 0, "cap_as_of": None,
                             "corp_codes": 0, "dart_called": 0, "dart_ok": 0, "dart_failed": 0, "notes": []}

    # 1. 종목 설명 (필수)
    desc = clean_desc_rows(await asyncio.to_thread(fetch_desc or fetch_krx_desc))
    if len(desc) < MIN_ROWS:
        raise ListingTooSmall(f"종목 설명 유효 행 {len(desc)}개 (최소 {MIN_ROWS}개) · 표를 바꾸지 않음")
    stats["desc"] = len(desc)

    # 2. 시가총액 · 주식수 (실패해도 계속 · 이전 값 유지)
    caps: dict[str, tuple[float, float]] = {}
    cap_as_of: Optional[str] = None
    try:
        cap_as_of, cap_rows = await asyncio.to_thread(fetch_caps or fetch_krx_caps)
        caps = clean_cap_rows(cap_rows)
        if cap_as_of is None:
            stats["notes"].append("시가총액 파일을 찾지 못함 · 이전 값 유지")
    except Exception as e:  # noqa: BLE001
        stats["notes"].append(f"시가총액 받기 실패 {type(e).__name__} · 이전 값 유지")
    stats["caps"], stats["cap_as_of"] = len(caps), cap_as_of

    # 3. DART 고유번호 · 영문 이름 (실패해도 계속)
    use_dart = dart_client.is_configured() if dart_on is None else dart_on
    corp: dict[str, tuple[str, Optional[str]]] = {}
    if use_dart:
        try:
            corp = await asyncio.to_thread(fetch_corp or fetch_corp_map)
        except Exception as e:  # noqa: BLE001
            stats["notes"].append(f"DART 고유번호 받기 실패 {type(e).__name__}")
    stats["corp_codes"] = len(corp)

    # 4. 표 쓰기 (바깥 호출 없이 한 번에)
    await _ensure_table()
    now = _now()
    async with get_session() as s:
        existing = {r.ticker: r for r in (await s.execute(select(KrCompanyProfile))).scalars().all()}
        for code, v in desc.items():
            row = existing.get(code)
            if row is None:
                row = KrCompanyProfile(ticker=code)
                s.add(row)
                stats["inserted"] += 1
            else:
                stats["updated"] += 1
            for k, val in v.items():
                setattr(row, k, val)
            row.krx_fetched_at = now
            if code in caps and cap_as_of:
                row.market_cap, row.shares = caps[code]
                row.cap_as_of = cap_as_of
            if code in corp:
                row.corp_code = corp[code][0]
                if corp[code][1]:
                    row.name_eng = corp[code][1]

    # 5. DART 설립일 (회사마다 한 번 · 상한 · 세션 밖에서 부르고 짧게 씀)
    if use_dart and dart_cap > 0:
        stale = now - timedelta(days=DART_REFRESH_DAYS)
        async with get_session() as s:
            todo = (await s.execute(
                select(KrCompanyProfile.ticker, KrCompanyProfile.corp_code)
                .where(KrCompanyProfile.corp_code.is_not(None),
                       or_(KrCompanyProfile.dart_fetched_at.is_(None), KrCompanyProfile.dart_fetched_at < stale))
                .order_by(KrCompanyProfile.dart_fetched_at.is_not(None), KrCompanyProfile.market_cap.desc())
                .limit(dart_cap)
            )).all()
        one = fetch_one or fetch_company
        done: list[tuple[str, dict]] = []

        async def _flush() -> None:
            if not done:
                return
            async with get_session() as s2:
                for code, data in done:
                    row = await s2.get(KrCompanyProfile, code)
                    if row is None:
                        continue
                    row.dart_status = _s(data.get("status"), 10)
                    row.dart_fetched_at = _now()
                    if data.get("status") == "000":
                        row.est_date = _ymd(data.get("est_dt"))
                        if not row.name_eng:
                            row.name_eng = _s(data.get("corp_name_eng"), 200)
                        if not row.representative:
                            row.representative = _s(data.get("ceo_nm"), 100)
            done.clear()

        for code, cc in todo:
            try:
                data = await one(cc)
            except DartRateLimited:
                stats["notes"].append("DART 한도 초과(020) · 남은 회사는 다음 실행에")
                break
            stats["dart_called"] += 1
            if data is None:
                stats["dart_failed"] += 1
            else:
                if data.get("status") == "000":
                    stats["dart_ok"] += 1
                else:
                    stats["dart_failed"] += 1
                done.append((code, data))
            if len(done) >= 50:
                await _flush()
            if sleep_sec:
                await asyncio.sleep(sleep_sec)
        await _flush()
    return stats


# ─── 화면 API 가 부르는 읽기 (바깥 호출 0) ─────────────────────────────

_FIELDS = ("name", "market", "dept", "industry", "products", "listing_date", "settle_month", "representative",
           "homepage", "shares", "cap_as_of", "name_eng", "est_date")


def homepage_url(v: Optional[str]) -> Optional[str]:
    """화면 링크용 주소. http(s) 만 · 「www.」로 시작하면 http:// 를 붙인다. 그 밖의 모양은 None (링크 없이 글자도 안 보임)."""
    t = (v or "").strip()
    if not t or " " in t or "<" in t or '"' in t:
        return None
    low = t.lower()
    if low.startswith(("http://", "https://")):
        return t
    if "://" in low or low.startswith(("javascript:", "data:")):
        return None
    if "." in t:
        return "http://" + t
    return None


async def read_profile(code: str) -> Optional[dict]:
    """표에서 한 종목을 읽는다. 행이 없거나 표가 없으면 None."""
    from backend.services.db import get_session
    from backend.services.models import KrCompanyProfile

    async with get_session() as s:
        row = await s.get(KrCompanyProfile, code)
    if row is None:
        return None
    out = {k: getattr(row, k) for k in _FIELDS}
    out["market_cap_krw"] = row.market_cap
    out["homepage"] = homepage_url(row.homepage)
    out["krx_as_of"] = row.krx_fetched_at.replace(tzinfo=timezone.utc).astimezone(_KST).date().isoformat() if row.krx_fetched_at else None
    out["dart_as_of"] = (row.dart_fetched_at.replace(tzinfo=timezone.utc).astimezone(_KST).date().isoformat()
                         if row.dart_fetched_at and row.dart_status == "000" else None)
    return out


# ─── 서버 시작 채움 ──────────────────────────────────────────────────────

def startup_fill_allowed() -> bool:
    """BIOTECH_API_ONLY=1(로컬 화면 확인) · 시험(pytest)에서는 바깥을 부르지 않는다."""
    if os.environ.get("BIOTECH_API_ONLY", "").lower() in {"1", "true", "yes", "on"}:
        return False
    if "pytest" in sys.modules or os.environ.get("PYTEST_CURRENT_TEST"):
        return False
    return True


async def fill_on_start(alert: Optional[Callable] = None, **kw) -> Optional[dict]:
    """서버 시작 때 표가 비었을 때만 한 번 채운다. 실패해도 예외를 밖으로 내지 않는다."""
    if not startup_fill_allowed():
        return None
    try:
        if not await table_empty():
            logger.info("[company] 시작 채움 건너뜀 · 표에 행이 있음")
            return None
        stats = await refresh_profiles(**kw)
        logger.info("[company] 시작 채움 완료 %s", stats)
        return stats
    except Exception as exc:  # noqa: BLE001 — 시작은 계속한다
        logger.error("[company] 시작 채움 실패 · 표는 그대로: %s: %s", type(exc).__name__, str(exc)[:200])
        if alert is not None:
            try:
                await alert(exc)
            except Exception as notify_exc:  # noqa: BLE001
                logger.error("[company] 시작 채움 실패 알림 실패: %s", notify_exc)
        return None
