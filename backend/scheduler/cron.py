"""APScheduler cron — Discovery 실행기 (Phase J dry-run 활성).

스케줄 (KST):
  - 06:00 universe 갱신 (Finnhub profile + Stooq quote)
  - 06:30 Crazy Picks (시총 ≥ $1B)
  - 16:50 Moonshot Picks (모든 미국 주식, 페니/마이크로 포함)

기동:
    python -m backend.scheduler.cron                # 데몬 (systemd)
    python -m backend.scheduler.cron --once crazy   # 1회 즉시 실행 (수동 검증)
    python -m backend.scheduler.cron --once moonshot
    python -m backend.scheduler.cron --once universe

Phase J dry-run watchlist (50 ticker) — 운영 안정화 후 확장 가능.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import signal
from datetime import datetime, timezone
from typing import Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────
# Phase J 초기 watchlist (~50 ticker)
# 운영 안정화 후 SEC company_tickers.json 전체로 확장.
# ─────────────────────────────────────────────

WATCHLIST = [
    # Big 7
    "AAPL", "MSFT", "GOOGL", "AMZN", "META", "NVDA", "TSLA",
    # 사용자 영구 보유 + 인접
    "SPCX", "ASTS", "NBIS",
    # 반도체·하드웨어
    "MU", "AVGO", "AMD", "INTC", "QCOM", "TSM", "ASML", "ARM",
    # 클라우드·소프트웨어
    "ORCL", "CRM", "PLTR", "NET", "SNOW", "IBM",
    # 핀테크·암호
    "COIN", "MSTR", "RIOT", "MARA",
    # 게임·메타
    "RBLX",
    # 금융·결제
    "V", "MA", "JPM", "BAC",
    # 컨슈머
    "WMT", "COST", "KO", "PEP",
    # 헬스케어
    "JNJ", "PFE", "MRK",
    # ETF (지수)
    "SPY", "QQQ",
    # 미친 상승 후보 (역사적 화제 / 백테스트 검증)
    "EHGO", "AZTR", "AMC", "GME", "CARV",
    # 마이크로캡 / 페니 추가 (Moonshot HIGH 위험 후보 — 결정 2026-06-20)
    # 1028-02 (11/01) 뺌: ZAPP·HCDI 상장폐지 · NUKK→DFNS·BREA→SLMT 티커 변경 (사업 바뀜 · 새 티커 안 넣음)
    "BBAI",     # BigBear.ai — AI 정부 계약 마이크로캡
    "SOFI",     # SoFi Tech — 핀테크 소형주
    "RIVN",     # Rivian — EV 손실 누적 후보
    "LCID",     # Lucid Motors — EV 단가 변동성
    "MNTS",     # Momentus — 우주 마이크로캡
    "IPDN",     # Professional Diversity — 페니스톡
    "BURU",     # Nuburu — 레이저 페니
    "WAVE",     # Eco Wave Power — 청정에너지 마이크로
]

# Top N 설정
CRAZY_TOP_N = int(os.environ.get("CRAZY_TOP_N", "10"))
MOONSHOT_TOP_N = int(os.environ.get("MOONSHOT_TOP_N", "3"))
SECTOR_LEADERS_TOP_N = int(os.environ.get("SECTOR_LEADERS_TOP_N", "3"))
# 섹터 알림 두 시각 (KST) — add_job 과 실패 알림 「다음 실행」 이 같은 값을 쓴다
SECTOR_SLOTS = ((9, 5), (17, 5))


# ─────────────────────────────────────────────
# 클라이언트 builder
# ─────────────────────────────────────────────


def _build_clients() -> dict:
    """Discovery 클라이언트 dict. 호출 측이 async with 로 진입.

    Stooq 가 JS PoW 봇 차단 도입 (2026-06-20) → Yahoo 우선, Stooq 보존 (대체).
    crazy_picks.py 는 clients['stooq'] 키 호환 위해 Yahoo 도 'stooq' 키로 등록.
    """
    from backend.discovery.data_sources.apewisdom import ApewisdomClient
    from backend.discovery.data_sources.finnhub import FinnhubClient
    from backend.discovery.data_sources.finra import FINRAClient
    from backend.discovery.data_sources.rss import RSSClient
    from backend.discovery.data_sources.sec_edgar import SECEdgarClient
    from backend.discovery.data_sources.yahoo import YahooClient
    from backend.services.llm import get_llm_client

    return {
        "stooq": YahooClient(),   # Yahoo 가 stooq 키 점유 — crazy_picks.py 호환
        "finnhub": FinnhubClient(),
        "sec": SECEdgarClient(),
        "apewisdom": ApewisdomClient(),
        "finra": FINRAClient(),
        "rss": RSSClient(),
        "llm": get_llm_client(),
    }


async def _enter_clients(clients: dict) -> dict:
    """모든 async-context 클라이언트 동시 진입.

    예외: 'llm' 키는 진입하지 않는다. Z.ai GLM 은 undocumented concurrent=1
    제한이 있어 cron 에서 client A 만들고 crazy_picks 가 또 만들면 A 연결이
    z.ai 서버에 남아 B 호출이 "두 번째 동시 호출" 로 분류돼 hang.
    → LLM 은 호출 측 (run_crazy_picks/run_moonshot_picks) 내부 `async with`
       으로만 lifecycle 관리.
    """
    for name, c in list(clients.items()):
        if name == "llm":
            continue
        if hasattr(c, "__aenter__"):
            await c.__aenter__()
    return clients


async def _fill_missing_prices(picks):
    """current_price=0 인 pick 에 대해 단독 Yahoo fetch — fallback.

    factor 수집 단계에서 Yahoo 가 fd 누수/timeout 등으로 fail 했더라도 DB 에는
    실 가격이 들어가도록 보장.
    """
    from backend.discovery.data_sources.yahoo import YahooClient
    missing = [p for p in picks if not p.current_price or p.current_price == 0]
    if not missing:
        return picks
    logger.info(f"[fill_prices] {len(missing)} picks missing close_price → Yahoo fetch")
    async with YahooClient() as yh:
        for p in missing:
            try:
                price = await asyncio.wait_for(yh.get_current_price(p.ticker), timeout=10.0)
                # dataclass replace
                from dataclasses import replace as _replace
                idx = picks.index(p)
                picks[idx] = _replace(p, current_price=price)
                logger.debug(f"[fill_prices] {p.ticker} = ${price:.2f}")
            except Exception as e:
                logger.warning(f"[fill_prices] {p.ticker} fail: {e}")
    return picks


async def _exit_clients(clients: dict) -> None:
    """모든 클라이언트 graceful close (LLM 은 호출 측이 이미 close).

    crazy_picks/moonshot_picks 내부에서 factor 단계 끝나고 이미 close 했을 수
    있음 — _aexit__ 이중 호출 안전 (httpx AsyncClient 는 idempotent).
    """
    for name, c in clients.items():
        if name == "llm":
            continue
        if hasattr(c, "__aexit__"):
            try:
                await c.__aexit__(None, None, None)
            except Exception as e:
                logger.debug(f"close failed: {e}")


# ─────────────────────────────────────────────
# Universe 갱신
# ─────────────────────────────────────────────


async def run_universe_refresh():
    """Watchlist 기반 ticker_universe 테이블 갱신."""
    from sqlalchemy import select
    from backend.discovery.scoring import classify_risk
    from backend.discovery.universe import (
        CRAZY_MIN_MARKET_CAP,
        MOONSHOT_MIN_AVG_VOLUME,
        MOONSHOT_MIN_PRICE,
    )
    from backend.services.db import get_session
    from backend.services.models import TickerUniverse
    from backend.discovery.data_sources.finnhub import FinnhubKeyError

    logger.info(f"[universe] start — {len(WATCHLIST)} tickers")
    clients = await _enter_clients(_build_clients())

    updated = 0
    try:
        for ticker in WATCHLIST:
            try:
                profile = await clients["finnhub"].get_company_profile(ticker)
                # clients['stooq'] 는 실제로 YahooClient (호환 키)
                candles = await clients["stooq"].get_daily_candles(ticker, count=25)
                if not candles:
                    logger.debug(f"[universe] {ticker} no candles")
                    continue
                latest = candles[-1]
                avg_vol = sum(c.volume for c in candles) / len(candles)
                mcap_usd = (profile.market_cap or 0) * 1_000_000  # Finnhub 은 millions 단위

                async with get_session() as session:
                    stmt = select(TickerUniverse).where(TickerUniverse.symbol == ticker)
                    row = (await session.execute(stmt)).scalar_one_or_none()
                    if not row:
                        row = TickerUniverse(
                            symbol=ticker,
                            market=profile.exchange or "UNKNOWN",
                            category="dry_run",
                            sector=profile.sector,
                            company_name=profile.name,
                            market_cap=mcap_usd if mcap_usd > 0 else None,
                            current_price=latest.close,
                        )
                        session.add(row)
                    else:
                        row.market = profile.exchange or row.market
                        row.sector = profile.sector or row.sector
                        row.company_name = profile.name or row.company_name
                        row.market_cap = mcap_usd if mcap_usd > 0 else row.market_cap
                        row.current_price = latest.close
                    await session.commit()

                updated += 1
            except FinnhubKeyError as e:
                # 키 문제면 남은 종목도 전부 같은 401 → 멈추고 하루 1회 알림 (1023-03)
                logger.error(f"[universe] {e} · 남은 종목 건너뜀")
                await _alert_finnhub_key(e)
                break
            except Exception as e:
                logger.warning(f"[universe] {ticker} enrich fail: {e}")
    finally:
        await _exit_clients(clients)

    logger.info(f"[universe] refresh complete — {updated}/{len(WATCHLIST)} enriched")
    return updated


async def _load_dry_run_universe():
    """WATCHLIST 기반 TickerInfo 리스트 — DB enrich 데이터 반영.

    1027-03 (사용자 B 승인 · WP92): Crazy 는 passes_crazy_filter (시총 ≥ $1B · 가격 ≥ $1) 를 켠다.
    시총·가격은 06:00 universe 잡이 저장한 값 · DB 행이 없거나 값이 비면 Crazy 제외.
    Moonshot (소형주 대상) 은 그대로 전부 통과.
    """
    from dataclasses import replace

    from sqlalchemy import select
    from backend.discovery.scoring import classify_risk
    from backend.discovery.universe import (
        TickerInfo,
        passes_crazy_filter,
        passes_moonshot_filter,
    )
    from backend.services.db import get_session
    from backend.services.models import TickerUniverse

    universe: list = []
    async with get_session() as session:
        rows = (await session.execute(select(TickerUniverse))).scalars().all()
        # WATCHLIST 우선 + DB에 있는 ticker
        targets = {r.symbol: r for r in rows}
        for ticker in WATCHLIST:
            row = targets.get(ticker)
            if not row:
                # universe 갱신 전이면 metadata 없이 ticker 만으로 진입
                universe.append(TickerInfo(
                    ticker=ticker, name="", exchange="UNKNOWN", sector=None,
                    market_cap_usd=None, avg_daily_volume_20d=None,
                    current_price=None, listing_date=None,
                    risk_level="MED", is_crazy=False, is_moonshot=True,
                ))
                continue
            risk = classify_risk(row.market_cap, 0)  # 가격 0 → MED 기본
            info = TickerInfo(
                ticker=row.symbol, name=row.company_name or "",
                exchange=row.market, sector=row.sector,
                market_cap_usd=row.market_cap,
                avg_daily_volume_20d=None,
                current_price=row.current_price,
                listing_date=None,
                risk_level=risk,
                is_crazy=False, is_moonshot=True,  # Moonshot 은 watchlist 전체 통과 (거래량·상장일 자료 없음)
            )
            universe.append(replace(info, is_crazy=passes_crazy_filter(info)))
    return universe


# ─────────────────────────────────────────────
# Crazy / Moonshot 실행
# ─────────────────────────────────────────────


async def run_crazy_picks_job():
    """Crazy Picks 일일 실행 — Top N + DB + Telegram.

    env:
      CRAZY_SKIP_SLOW=1     SEC/FINRA skip (dry-run 빠른 모드)
      WATCHLIST_LIMIT=N     universe 상위 N 개만 (수동 트리거 데모 용)
    """
    from backend.discovery.crazy_picks import run_crazy_picks
    from backend.services.db import get_session
    from backend.services.models import CrazyPick
    from backend.services.notifier import TelegramNotifier, format_crazy_alert

    skip_slow = os.environ.get("CRAZY_SKIP_SLOW", "0") == "1"
    limit = int(os.environ.get("WATCHLIST_LIMIT", "0"))
    logger.info(f"[crazy] start skip_slow={skip_slow} limit={limit or 'all'}")
    today = datetime.now().strftime("%Y-%m-%d")
    universe = await _load_dry_run_universe()
    if limit:
        universe = universe[:limit]
        logger.info(f"[crazy] universe truncated to {len(universe)}")
    # 1027-03 · 시총·가격 조건으로 빠진 수가 로그에 보이게
    logger.info(f"[crazy] Crazy 대상 {sum(1 for i in universe if i.is_crazy)}/{len(universe)} (시총 ≥ $1B · 가격 ≥ $1)")
    clients = await _enter_clients(_build_clients())

    try:
        picks = await run_crazy_picks(
            universe, clients, top_n=CRAZY_TOP_N, generate_thesis=True, skip_slow=skip_slow,
        )
    finally:
        await _exit_clients(clients)
        await _report_llm_usage("Crazy Picks", clients.get("llm"))

    # close_price=0 인 pick 에 한해 별도 Yahoo fetch (factor 단계 Yahoo timeout 회복)
    picks = await _fill_missing_prices(picks)

    # DB 저장 — 같은 pick_date 의 이전 row 모두 삭제 후 insert (중복 방지)
    from sqlalchemy import delete as _delete
    async with get_session() as session:
        await session.execute(_delete(CrazyPick).where(CrazyPick.pick_date == today))
        for p in picks:
            row = CrazyPick(
                pick_date=today,
                rank=p.rank,
                ticker=p.ticker,
                company_name=p.company_name,
                sector=p.sector,
                market_cap=p.market_cap_usd,
                close_price=p.current_price,
                composite_score=p.total_score,
                factor_breakdown=json.dumps(p.factor_scores.breakdown()),
                thesis=p.thesis,
                catalysts=json.dumps(p.catalysts, ensure_ascii=False),
                risks=json.dumps(p.risks, ensure_ascii=False),
                news_summary=p.news_summary,
            )
            session.add(row)
        await session.commit()
    logger.info(f"[crazy] saved {len(picks)} picks to DB (이전 동일 날짜 삭제)")

    # Telegram
    if picks:
        title, body = format_crazy_alert(picks)
        notifier = TelegramNotifier()
        await notifier.send_info(title, body, category="discovery_crazy")
    return len(picks)


async def run_moonshot_picks_job():
    """Moonshot Picks 일일 실행 — Top N + DB + Telegram.

    env: MOONSHOT_SKIP_SLOW / WATCHLIST_LIMIT
    """
    from backend.discovery.moonshot_picks import run_moonshot_picks
    from backend.services.db import get_session
    from backend.services.models import MoonshotPick
    from backend.services.notifier import TelegramNotifier, format_moonshot_alert

    skip_slow = os.environ.get("MOONSHOT_SKIP_SLOW", "0") == "1"
    limit = int(os.environ.get("WATCHLIST_LIMIT", "0"))
    logger.info(f"[moonshot] start skip_slow={skip_slow} limit={limit or 'all'}")
    today = datetime.now().strftime("%Y-%m-%d")
    universe = await _load_dry_run_universe()
    if limit:
        universe = universe[:limit]
    clients = await _enter_clients(_build_clients())

    try:
        picks = await run_moonshot_picks(
            universe, clients, top_n=MOONSHOT_TOP_N, skip_slow=skip_slow,
        )
    finally:
        await _exit_clients(clients)
        await _report_llm_usage("Moonshot Picks", clients.get("llm"))

    # close_price=0 fallback fetch
    picks = await _fill_missing_prices(picks)

    # 3 가격대도 fallback 후 재계산 (current_price 가 업데이트됐으므로)
    from dataclasses import replace as _replace
    for i, p in enumerate(picks):
        if p.buy_price_market == 0 and p.current_price > 0:
            picks[i] = _replace(
                p,
                buy_price_market=p.current_price,
                buy_price_limit_3pct=round(p.current_price * 0.97, 4),
                buy_price_limit_7pct=round(p.current_price * 0.93, 4),
            )

    # DB 저장 — 같은 pick_date 이전 row 삭제 후 insert (중복 방지)
    from sqlalchemy import delete as _delete
    async with get_session() as session:
        await session.execute(_delete(MoonshotPick).where(MoonshotPick.pick_date == today))
        for p in picks:
            fs = p.factor_scores
            row = MoonshotPick(
                pick_date=today,
                rank=p.rank,
                ticker=p.ticker,
                company_name=p.company_name,
                sector=p.sector,
                market_cap=p.market_cap_usd,
                current_price=p.current_price,
                score_volatility=fs.volatility,
                score_catalyst=fs.catalyst,
                score_squeeze=fs.squeeze,
                score_social=fs.social,
                score_news=fs.news_llm,
                score_technical=fs.technical,
                score_gap_volume=fs.gap_volume,
                score_low_rebound=fs.low_52w,
                score_insider=fs.insider,
                composite_score=p.total_score,
                buy_price_a=p.buy_price_market,
                buy_price_b=p.buy_price_limit_3pct,
                buy_price_c=p.buy_price_limit_7pct,
                target_sell_multiplier=2.0,
                stop_loss_multiplier=0.5,
                time_stop_days=5,
                market_cap_category=p.risk_level,  # HIGH/MED/LOW
                risk_level=p.risk_level,
                manipulation_risk=p.manipulation_risk,
                thesis=p.thesis,
                catalysts=json.dumps(p.catalysts, ensure_ascii=False),
                risks=json.dumps(p.risks, ensure_ascii=False),
                news_summary=p.news_summary,
            )
            session.add(row)
        await session.commit()
    logger.info(f"[moonshot] saved {len(picks)} picks to DB")

    # Telegram
    if picks:
        title, body = format_moonshot_alert(picks)
        notifier = TelegramNotifier()
        await notifier.send_info(title, body, category="discovery_moonshot")
    return len(picks)


# ─────────────────────────────────────────────
# Cron job wrappers (exception swallow)
# ─────────────────────────────────────────────


# 실패 warning dedupe — (잡 이름) → 마지막으로 알린 KST 날짜. 프로세스 메모리 (재시작 시 초기화)
_failure_alerted: dict[str, str] = {}


# 실패 알림 표시 이름 (dedupe 열쇠는 job_name 그대로)
_JOB_DISPLAY = {
    "Crazy Picks": "Crazy 종목",
    "Moonshot Picks": "Moonshot 종목",
    "Sector Leaders 09:05": "섹터 리더 09:05",
    "Sector Leaders 17:05": "섹터 리더 17:05",
    "ETF 이름 목록": "ETF 이름 목록 갱신",
}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _easy_cause(exc: BaseException) -> str:
    """예외 → 쉬운 원인 한 줄 (원래 예외 이름은 괄호)."""
    import httpx

    name = type(exc).__name__
    if isinstance(exc, (httpx.TimeoutException, asyncio.TimeoutError, TimeoutError)):
        return f"외부 응답 시간 초과 ({name})"
    if isinstance(exc, httpx.ConnectError):
        return f"외부 연결 실패 ({name})"
    if isinstance(exc, httpx.HTTPStatusError):
        return f"외부 사이트 오류 응답 (HTTP {exc.response.status_code})"
    return f"프로그램 오류 ({name})"


async def _alert_job_failure(
    job_name: str, exc: BaseException, hour: Optional[int] = None, minute: Optional[int] = None,
) -> None:
    """잡이 처리되지 않은 예외로 실패하면 텔레그램 warning 1회 (같은 잡 · 같은 KST 날짜).

    hour·minute 은 이 잡의 **다음** 실행 시각 (없으면 「다음 실행」 줄 생략).
    알림 자체의 실패는 삼킨다 (잡 wrapper 를 다시 깨뜨리지 않음).
    """
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo("Asia/Seoul")).strftime("%Y-%m-%d")
    if _failure_alerted.get(job_name) == today:
        return
    try:
        from backend.services import alert_text as at
        from backend.services.logging_setup import _mask
        from backend.services.notifier import TelegramNotifier

        # 마스킹 → 자르기 → HTML 이스케이프 (notifier 는 HTML parse_mode)
        msg = _mask(str(exc))[:200]
        title = at.title("system", f"{_JOB_DISPLAY.get(job_name, job_name)} 실패", "⚠️")
        lines = [f"원인: {_easy_cause(exc)}", f"자세한 내용: {at.esc(msg)}"]
        if hour is not None and minute is not None:
            lines.append(f"다음 실행: {at.next_run(hour, minute, now=_now_utc())}")
        lines.append(at.link("system"))
        sent = await TelegramNotifier().send_warning(title, "\n".join(lines), category="system")
        # 발송 성공 때만 기록 — 실패하면 다음 실패 때 다시 시도
        if sent:
            _failure_alerted[job_name] = today
    except Exception as notify_exc:  # noqa: BLE001
        logger.error(f"[cron] 실패 알림 전송 실패 ({job_name}): {notify_exc}")


# LLM 대체 · Finnhub 키 warning dedupe (키 llm · finnhub) — 마지막으로 알린 KST 날짜 (cron 프로세스 하루 1회 · 재시작 시 초기화)
_llm_fallback_alerted: dict[str, str] = {}


async def _report_llm_usage(job_name: str, llm) -> None:
    """FallbackLLM 이면 잡 끝 요약 로그 · 키·인증·잔액 문제나 전부 대체면 하루 1회 warning.

    알림 자체의 실패는 삼킨다 (잡을 깨뜨리지 않음).
    """
    from backend.services.llm import FallbackLLM

    if not isinstance(llm, FallbackLLM):
        return
    summary = llm.summary()
    logger.info(f"[llm] {job_name} · {summary}")
    if not llm.needs_alert():
        return
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo("Asia/Seoul")).strftime("%Y-%m-%d")
    if _llm_fallback_alerted.get("llm") == today:
        return
    try:
        import html

        from backend.services.notifier import TelegramNotifier

        from backend.services import alert_text as at

        title = at.title("system", "AI 를 예비(Z.ai)로 바꿔 씀", "⚠️")
        detail = "\n".join([
            f"{html.escape(_JOB_DISPLAY.get(job_name, job_name))} 분석에서 Anthropic 대신 Z.ai 를 썼습니다.",
            f"집계: {html.escape(summary)}",
            at.link("system"),
        ])
        sent = await TelegramNotifier().send_warning(title, detail, category="system")
        if sent:
            _llm_fallback_alerted["llm"] = today
    except Exception as notify_exc:  # noqa: BLE001
        logger.error(f"[cron] LLM 대체 알림 전송 실패 ({job_name}): {notify_exc}")


async def _alert_finnhub_key(exc: Exception) -> None:
    """Finnhub 키 없음·무효 하루 1회 warning (1023-03 · LLM 대체 알림과 같은 dedupe). 알림 실패는 삼킨다."""
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo("Asia/Seoul")).strftime("%Y-%m-%d")
    if _llm_fallback_alerted.get("finnhub") == today:
        return
    try:
        import html

        from backend.services import alert_text as at
        from backend.services.notifier import TelegramNotifier

        title = at.title("system", "Finnhub 키 없음·무효", "⚠️")
        detail = "\n".join([
            f"종목 정보·실적 발표 일정을 못 받았습니다 ({html.escape(str(exc))}).",
            "Crazy 종목의 회사명·섹터·시총과 실적 임박 점수가 빠집니다. 서버 FINNHUB_API_KEY 를 확인해 주십시오.",
            at.link("system"),
        ])
        sent = await TelegramNotifier().send_warning(title, detail, category="system")
        if sent:
            _llm_fallback_alerted["finnhub"] = today
    except Exception as notify_exc:  # noqa: BLE001
        logger.error(f"[cron] Finnhub 키 알림 전송 실패: {notify_exc}")


async def job_notification_digest():
    """알림 하루 요약 18:00 KST (1022-09) — 요약 발송 · 오래된 기록 정리."""
    try:
        from backend.services import notification_digest

        await notification_digest.run_daily()
    except Exception as e:
        logger.error(f"[cron] notification digest failed: {e}", exc_info=True)
        await _alert_job_failure("알림 하루 요약", e, 18, 0)


async def job_toss_stock_codes():
    """토스증권 미국 종목 코드 07:40 KST (1025-06) — 바이오 레이더 티커 + 미국 보유 종목의 상장일로 코드 후보 · 서버에서만 토스 API."""
    try:
        from backend.services import broker_links

        await broker_links.refresh_toss_stock_codes()
    except Exception as e:
        logger.error(f"[cron] toss stock codes failed: {e}", exc_info=True)
        await _alert_job_failure("토스증권 종목 코드", e, 7, 40)


async def run_holdings_snapshot(market: str) -> dict:
    """토스 실계좌 보유 기록 (1025-08) — 토큰 오류는 1회 다시 시도 (토큰 1개 규칙 · 다른 프로세스가 재발급했을 수 있음)."""
    from backend.execution.exceptions import BrokerCommunicationError
    from backend.services import real_holdings

    try:
        return await real_holdings.snapshot_market(market)
    except BrokerCommunicationError as e:
        logger.warning(f"[cron] holdings snapshot {market} 토스 통신 오류 · 1회 재시도: {type(e).__name__}")
        return await real_holdings.snapshot_market(market)


async def run_swing_followup(market: str, hour: int, minute: int) -> None:
    """1108-02 · 보유 기록이 끝난 뒤 이어 받기 — 공식 종가(국내) · 대형·대표 기준 값 · 긴 일봉. 단계마다 따로 try.

    새 정해진 시각 잡이 아니다 (기존 잡의 늦음 허용·시각을 따름). 실패해도 이미 저장된 보유 기록은 그대로이고,
    같은 이름의 경고는 하루 1회만 나간다 (_alert_job_failure). 화면은 그 종목을 「보류」로 보인다.
    """
    from backend.services import holdings_swing

    steps = []
    if market == "KR":
        steps.append(("공식 종가 받기 (국내)", holdings_swing.fill_official_closes))
    steps.append((f"대형·대표 기준 값 ({'국내' if market == 'KR' else '미국'})", lambda: holdings_swing.refresh_references(market)))
    # 3단계 · 긴 일봉 받기는 맨 뒤 — 종목당 60초 제한(fill_long_closes) · 실패해도 앞 단계 결과는 그대로
    steps.append((f"긴 일봉 받기 ({'국내' if market == 'KR' else '미국'})", lambda: holdings_swing.fill_long_closes(market)))
    for name, step in steps:
        try:
            await step()
        except Exception as e:
            logger.error(f"[cron] swing {name} failed: {e}", exc_info=True)
            await _alert_job_failure(name, e, hour, minute)


async def job_holdings_snapshot_kr():
    """국내 보유 기록 15:50 KST 평일 (국내 장 마감 뒤)."""
    try:
        await run_holdings_snapshot("KR")
    except Exception as e:
        logger.error(f"[cron] holdings snapshot KR failed: {e}", exc_info=True)
        await _alert_job_failure("토스 보유 기록 (국내)", e, 15, 50)
    await run_swing_followup("KR", 15, 50)  # 보유 기록이 실패해도 시도한다 (이전 보유 종목 기준 · 서로 독립)


async def job_holdings_snapshot_us():
    """미국 보유 기록 07:10 KST 화~토 (미국 정규장 마감 뒤 · 05:55–06:45 피함)."""
    try:
        await run_holdings_snapshot("US")
    except Exception as e:
        logger.error(f"[cron] holdings snapshot US failed: {e}", exc_info=True)
        await _alert_job_failure("토스 보유 기록 (미국)", e, 7, 10)
    await run_swing_followup("US", 7, 10)


async def job_outcomes():
    """판정·후보 결과 계산 08:10 KST (1025-05) — 토스 일봉 · 만기가 된 것만 · 서버에서만."""
    try:
        from backend.services import outcomes

        await outcomes.run_outcomes()
    except Exception as e:
        logger.error(f"[cron] outcomes failed: {e}", exc_info=True)
        await _alert_job_failure("판정·후보 결과 계산", e, 8, 10)


async def job_meme_outcomes():
    """밈 알림 성적판 17:35 KST 월~토 (1114-03) — 알림 뒤 결과를 토스 일봉으로 채움 · 첫 실행은 7/03 부터 · 서버에서만."""
    try:
        from backend.services import meme_outcomes

        await meme_outcomes.run_meme_outcomes()
    except Exception as e:
        logger.error(f"[cron] meme outcomes failed: {e}", exc_info=True)
        await _alert_job_failure("밈 알림 성적판", e, 17, 35)


async def job_biotech_quotes():
    """1111-01 · 바이오 후보 종목 시세·전문가 의견·AI 요약 08:45 KST 화~토 (표시 전용 · 점수·경보 미사용).

    받기는 세션 밖에서 끝내고 종목마다 짧게 쓴다 (1102-08 교훈) · 07:10 미국 보유 기록 뒤 yfinance 와 겹치지 않음.
    """
    try:
        from backend.services import biotech_quotes

        await biotech_quotes.run_quotes()
    except Exception as e:
        logger.error(f"[cron] biotech quotes failed: {e}", exc_info=True)
        await _alert_job_failure("바이오 종목 시세·전문가 의견", e, 8, 45)


async def job_universe_refresh():
    try:
        await run_universe_refresh()
    except Exception as e:
        logger.error(f"[cron] universe refresh failed: {e}", exc_info=True)


async def job_crazy_picks():
    try:
        await run_crazy_picks_job()
    except Exception as e:
        logger.error(f"[cron] crazy picks failed: {e}", exc_info=True)
        await _alert_job_failure("Crazy Picks", e, 6, 30)


async def job_moonshot_picks():
    try:
        await run_moonshot_picks_job()
    except Exception as e:
        logger.error(f"[cron] moonshot picks failed: {e}", exc_info=True)
        await _alert_job_failure("Moonshot Picks", e, 16, 50)


# ─────────────────────────────────────────────
# Sector Leaders Top 매력도 알림 (KRX, 일 2회)
# ─────────────────────────────────────────────


async def run_sector_leaders_alert_job(slot: str = "default") -> int:
    """Sector Leaders Top 매력도 알림 — Top N 발송.

    Logic:
        1) compute_top10(session, top_n=10) — 매력도 정렬 Top 10
        2) ≥0.6 항목 추출 — 6개 이상이면 그대로, 5개 이하면 ≥0.5 까지 확장
        3) 매력도 상위 SECTOR_LEADERS_TOP_N (=3) 컷 + rank 재계산
        4) format_sector_leaders_alert → Telegram send_info
    """
    from dataclasses import replace as _replace

    from backend.discovery.sector_leaders.top10 import compute_top10
    from backend.services.db import get_session
    from backend.services.notifier import (
        TelegramNotifier,
        format_sector_leaders_alert,
    )

    logger.info(f"[sector_leaders_alert] start slot={slot}")

    async with get_session() as session:
        items = await compute_top10(session, top_n=10)

    high = [i for i in items if i.attractiveness >= 0.6]
    if len(high) >= 6:
        candidates = high
        bucket = "0.6"
        expanded = False
    else:
        candidates = [i for i in items if i.attractiveness >= 0.5]
        bucket = "0.5"
        expanded = True

    picks = candidates[:SECTOR_LEADERS_TOP_N]
    picks = [_replace(p, rank=i + 1) for i, p in enumerate(picks)]

    if not picks:
        bucket = "empty"

    title, body = format_sector_leaders_alert(picks, bucket, expanded=expanded)
    notifier = TelegramNotifier()
    await notifier.send_info(title, body, category="discovery_sector")

    logger.info(
        f"[sector_leaders_alert] slot={slot} sent={len(picks)} bucket={bucket}"
    )
    return len(picks)


async def job_sector_leaders_alert_0905():
    try:
        await run_sector_leaders_alert_job(slot="09:05")
    except Exception as e:
        logger.error(f"[cron] sector_leaders 09:05 failed: {e}", exc_info=True)
        await _alert_job_failure("Sector Leaders 09:05", e, *SECTOR_SLOTS[1])


async def job_sector_leaders_alert_1705():
    try:
        await run_sector_leaders_alert_job(slot="17:05")
    except Exception as e:
        logger.error(f"[cron] sector_leaders 17:05 failed: {e}", exc_info=True)
        await _alert_job_failure("Sector Leaders 17:05", e, *SECTOR_SLOTS[0])


# ─────────────────────────────────────────────
# VIP 감시 (밈주 워치 P-A · 종목 파라미터화 · 2026-07-08)
# 상세: docs/plans/meme-stock-discovery/05-wen-vip-watch.md
# ─────────────────────────────────────────────


async def job_vip_price_regular():
    """미 정규장 30초 폴러. 정규장 아니면 skip (AH job 담당)."""
    from backend.discovery.vip.vip_watch import (
        is_us_regular_hours,
        run_price_tick,
    )

    if not is_us_regular_hours():
        return
    try:
        result = await run_price_tick()
        if not result.get("skipped"):
            sent = result.get("sent") or []
            if sent:
                logger.info(
                    f"[cron.vip.price.regular] sent={sent} "
                    f"pnl={result.get('pnl'):+.4f}"
                )
    except Exception as e:
        logger.error(f"[cron.vip.price.regular] failed: {e}", exc_info=True)


async def job_vip_price_after():
    """정규장 외(AH·PM·주말·마감) 300초 폴러. 정규장이면 skip."""
    from backend.discovery.vip.vip_watch import (
        is_us_regular_hours,
        run_price_tick,
    )

    if is_us_regular_hours():
        return
    try:
        result = await run_price_tick()
        if not result.get("skipped"):
            sent = result.get("sent") or []
            if sent:
                logger.info(
                    f"[cron.vip.price.after] sent={sent} "
                    f"pnl={result.get('pnl'):+.4f}"
                )
    except Exception as e:
        logger.error(f"[cron.vip.price.after] failed: {e}", exc_info=True)


async def job_vip_activist():
    """SEC EDGAR activist 필링 폴러 — 5분 간격. env 미설정 시 tick 내부에서 skip."""
    from backend.discovery.vip.vip_watch import run_activist_tick

    try:
        result = await run_activist_tick()
        if not result.get("skipped") and result.get("sent"):
            logger.info(
                f"[cron.vip.activist] sent acc={result.get('accession')} "
                f"form={result.get('form')}"
            )
    except Exception as e:
        logger.error(f"[cron.vip.activist] failed: {e}", exc_info=True)


# ─────────────────────────────────────────────
# Activist Radar (2026-07-09~) — 헤지펀드 경영권 매수 초기 신호
# 기획: docs/plans/activist-radar/
# ─────────────────────────────────────────────


async def job_activist_us():
    """미국 SC 13D/G 폴러 (Phase A) — 5분 간격. Universe US 22 CIK 순회."""
    from backend.discovery.activist.radar import run_us_tick

    try:
        result = await run_us_tick()
        if result.get("backfill"):
            logger.info(f"[cron.activist.us] baseline set · detected={result.get('detected')}")
            return
        recent = result.get("recent_processed", 0)
        sent = result.get("sent", 0)
        if recent or sent:
            logger.info(
                f"[cron.activist.us] recent={recent} sent={sent} "
                f"stale_marked={result.get('stale_marked', 0)}"
            )
    except Exception as e:
        logger.error(f"[cron.activist.us] failed: {e}", exc_info=True)


async def job_activist_kr():
    """한국 DART 대량보유공시 폴러 (Phase B) — 5분 간격. Universe KR 15 filer 이름 매칭."""
    from backend.discovery.activist.radar import run_kr_tick

    try:
        result = await run_kr_tick()
        if result.get("skipped"):
            return
        if result.get("backfill"):
            logger.info(f"[cron.activist.kr] baseline set · detected={result.get('detected')}")
            return
        detected = result.get("detected", 0)
        sent = result.get("sent", 0)
        if detected or sent:
            logger.info(f"[cron.activist.kr] detected={detected} sent={sent}")
    except Exception as e:
        logger.error(f"[cron.activist.kr] failed: {e}", exc_info=True)


async def job_activist_us_form4():
    """US Insider Watchlist Form 4 폴러 (Phase F) — 10분 간격 (Form 4 부담 고려)."""
    from backend.discovery.activist.radar import run_us_form4_tick

    try:
        result = await run_us_form4_tick()
        if result.get("skipped"):
            return
        if result.get("backfill"):
            logger.info(
                f"[cron.activist.us_form4] baseline set · watchlist={result.get('watchlist_size')} "
                f"detected={result.get('detected')}"
            )
            return
        detected = result.get("detected", 0)
        sent = result.get("sent", 0)
        if detected or sent:
            logger.info(
                f"[cron.activist.us_form4] watchlist={result.get('watchlist_size')} "
                f"detected={detected} sent={sent}"
            )
    except Exception as e:
        logger.error(f"[cron.activist.us_form4] failed: {e}", exc_info=True)


async def job_etf_names():
    """한국 ETF 이름 목록 주간 갱신 (일요일 12:30 KST · 1119-02). 실패하거나 행이 500개 미만이면 표는 그대로 두고 시스템 알림."""
    from backend.services import etf_names

    try:
        stats = await etf_names.refresh_etf_names()
        logger.info(f"[cron] etf names refreshed {stats}")
    except Exception as e:
        logger.error(f"[cron] etf names failed: {e}", exc_info=True)
        await _alert_job_failure("ETF 이름 목록", e)    # 다음 실행 줄은 일 단위가 아니라 생략


async def job_sprint_weekly():
    """1206-01 · 1억-Sprint 주간 점검 (일요일 20:00 KST) · 텔레그램 1통 (금액 · 명령형 없음) · 진척 %를 로그에 쓰지 않는다."""
    from backend.services import sprint

    try:
        await sprint.run_weekly_check()
    except Exception as e:
        logger.error(f"[cron] sprint weekly failed: {type(e).__name__}")   # 값이 섞일 수 있어 종류만
        await _alert_job_failure("1억-Sprint 주간 점검", e)


async def job_etf_names_startup():
    """서버 시작 때 ETF 이름 표가 비었을 때만 한 번 채운다 (뒤에서 · 시작을 기다리게 하지 않음). 실패해도 시작은 계속."""
    from backend.services import etf_names

    await etf_names.fill_on_start(alert=lambda e: _alert_job_failure("ETF 이름 목록", e))


async def job_company_profiles():
    """국내 종목 기업 정보 하루 한 번 (평일 18:30 KST · 1201-02). 실패하면 표는 그대로 두고 시스템 알림."""
    from backend.services import company_profile

    try:
        stats = await company_profile.refresh_profiles()
        logger.info(f"[cron] company profiles refreshed {stats}")
    except Exception as e:
        logger.error(f"[cron] company profiles failed: {e}", exc_info=True)
        await _alert_job_failure("국내 기업 정보", e)


async def job_company_profiles_startup():
    """서버 시작 때 기업 정보 표가 비었을 때만 한 번 채운다 (뒤에서 · 시작을 기다리게 하지 않음)."""
    from backend.services import company_profile

    await company_profile.fill_on_start(alert=lambda e: _alert_job_failure("국내 기업 정보", e))


# ─────────────────────────────────────────────
# Scheduler + entry
# ─────────────────────────────────────────────


def build_scheduler() -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler(timezone="Asia/Seoul")
    # 1030-03 · 정해진 시각 잡은 늦음 허용 30분 + 건너뛰면 ERROR·텔레그램 (교훈 #3)
    from backend.services.job_watch import GRACE_DEFAULT, attach_missed_alert

    attach_missed_alert(scheduler, process="cron")
    scheduler.add_job(job_universe_refresh, CronTrigger(hour=6, minute=0),
                      id="universe_refresh", name="Universe 갱신", replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_crazy_picks, CronTrigger(hour=6, minute=30),
                      id="crazy_picks", name="Crazy Picks 06:30 KST", replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_moonshot_picks, CronTrigger(hour=16, minute=50),
                      id="moonshot_picks", name="Moonshot Picks 16:50 KST", replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_sector_leaders_alert_0905, CronTrigger(hour=SECTOR_SLOTS[0][0], minute=SECTOR_SLOTS[0][1]),
                      id="sector_leaders_alert_0905",
                      name="Sector Leaders Top — 09:05 KST (개장 안정)",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_sector_leaders_alert_1705, CronTrigger(hour=SECTOR_SLOTS[1][0], minute=SECTOR_SLOTS[1][1]),
                      id="sector_leaders_alert_1705",
                      name="Sector Leaders Top — 17:05 KST (정규장 마감 후)",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_toss_stock_codes, CronTrigger(hour=7, minute=40),
                      id="toss_stock_codes_daily",
                      name="토스증권 미국 종목 코드 07:40 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_holdings_snapshot_kr, CronTrigger(day_of_week="mon-fri", hour=15, minute=50),
                      id="holdings_snapshot_kr",
                      name="토스 보유 기록 국내 15:50 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_holdings_snapshot_us, CronTrigger(day_of_week="tue-sat", hour=7, minute=10),
                      id="holdings_snapshot_us",
                      name="토스 보유 기록 미국 07:10 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_biotech_quotes, CronTrigger(day_of_week="tue-sat", hour=8, minute=45),
                      id="biotech_quotes",
                      name="바이오 종목 시세·전문가 의견 08:45 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_outcomes, CronTrigger(hour=8, minute=10),
                      id="outcomes_daily",
                      name="판정·후보 결과 계산 08:10 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_meme_outcomes, CronTrigger(day_of_week="mon-sat", hour=17, minute=35),
                      id="meme_outcomes_daily",
                      name="밈 알림 성적판 17:35 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_notification_digest, CronTrigger(hour=18, minute=0),
                      id="notification_digest_1800",
                      name="알림 하루 요약 18:00 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    # 1119-02 · 한국 ETF 이름 목록 (주 1회 · 일요일 12:30 · 다른 cron 서비스 잡과 5분 이상 간격)
    scheduler.add_job(job_etf_names, CronTrigger(day_of_week="sun", hour=12, minute=30),
                      id="etf_names_weekly",
                      name="한국 ETF 이름 목록 일요일 12:30 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    # 1206-01 · 1억-Sprint 주간 점검 (일요일 20:00 · 다른 정해진 시각 잡과 5분 이상 간격 · 시험이 확인)
    scheduler.add_job(job_sprint_weekly, CronTrigger(day_of_week="sun", hour=20, minute=0),
                      id="sprint_weekly",
                      name="1억-Sprint 주간 점검 일요일 20:00 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    # 1201-02 · 국내 기업 정보 (평일 18:30 · 18:00 하루 요약과 30분 간격 · 장 마감 뒤 시가총액 파일이 채워진 뒤)
    scheduler.add_job(job_company_profiles, CronTrigger(day_of_week="mon-fri", hour=18, minute=30),
                      id="company_profiles_daily",
                      name="국내 기업 정보 평일 18:30 KST",
                      replace_existing=True, coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    # VIP 감시 (env VIP_ENABLED=true 일 때만 실효 — tick 내부에서 skip)
    scheduler.add_job(
        job_vip_price_regular,
        IntervalTrigger(seconds=30),
        id="vip_price_regular",
        name="VIP 정규장 30s 폴러",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.add_job(
        job_vip_price_after,
        IntervalTrigger(seconds=300),
        id="vip_price_after",
        name="VIP AH/PM 300s 폴러",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.add_job(
        job_vip_activist,
        IntervalTrigger(seconds=300),
        id="vip_activist",
        name="VIP Activist SEC 필링 폴러 (300s)",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    # Activist Radar — 22 CIK 순회 (5분)
    scheduler.add_job(
        job_activist_us,
        IntervalTrigger(seconds=300),
        id="activist_us",
        name="Activist Radar US SC 13D/G 폴러 (300s)",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    # Activist Radar KR — DART 대량보유공시 (5분)
    scheduler.add_job(
        job_activist_kr,
        IntervalTrigger(seconds=300),
        id="activist_kr",
        name="Activist Radar KR DART D001 폴러 (300s)",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    # Activist Radar US Form 4 (Phase F) — 10분 (Watchlist 회사별 fetch · 부담 고려)
    scheduler.add_job(
        job_activist_us_form4,
        IntervalTrigger(seconds=600),
        id="activist_us_form4",
        name="Activist Radar US Form 4 폴러 (600s · Insider Watchlist)",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    # 1116-01 · 계획 실행기 자동 초안 · 실행기가 켜진 곳(TOSS_TOKEN_ISSUE=1)에서만 등록
    from backend.execution.plan.runner import executor_enabled

    if executor_enabled():
        register_plan_jobs(scheduler)
    return scheduler


def register_plan_jobs(scheduler) -> None:
    """계획 실행기 자동 초안 잡 (07:15 · 이후 10분 간격 최대 6번). 키 없이도 부를 수 있어 시험(test_job_watch)이 목록을 본다."""
    from backend.execution.plan.runner import job_plan_draft
    from backend.services.job_watch import GRACE_DEFAULT

    scheduler.add_job(job_plan_draft, CronTrigger(hour=7, minute="15,25,35,45,55"),
                      id="plan_draft_a", name="계획 자동 초안 07시대", replace_existing=True,
                      coalesce=True, misfire_grace_time=GRACE_DEFAULT)
    scheduler.add_job(job_plan_draft, CronTrigger(hour=8, minute=5),
                      id="plan_draft_b", name="계획 자동 초안 08:05 (마지막)", replace_existing=True,
                      coalesce=True, misfire_grace_time=GRACE_DEFAULT)


# 1205-01 · 종료 순서 · 배포 재시작이 돌던 잡을 끊지 않게 한다 (교훈 #31).
# 새 잡 멈춤(pause) → 돌던 잡을 한도 안에서 기다림 → 계획 실행기 멈춤 → 스케줄러 종료.
# APScheduler 3.11 AsyncIOExecutor.shutdown 은 wait 를 무시하고 돌던 잡을 취소하므로 직접 기다린다.
# systemd TimeoutStopSec=300 (deploy/systemd) 보다 짧아야 한다: 기다림 240초 + 실행기 한 바퀴(5초) + 여유.
DRAIN_TIMEOUT_SEC = 240


class RunningJobs:
    """APScheduler 이벤트로 지금 돌고 있는 잡 수를 센다 (executor 내부 집합을 건드리지 않음)."""

    def __init__(self, scheduler):
        from apscheduler.events import EVENT_JOB_ERROR, EVENT_JOB_EXECUTED, EVENT_JOB_MISSED, EVENT_JOB_SUBMITTED

        self.count = 0
        scheduler.add_listener(self._on_submit, EVENT_JOB_SUBMITTED)
        # Fable 2차 막음 A · 늦어서 놓친 실행 시각은 실행기 안에서 MISSED 만 낸다 → 그때도 줄인다
        scheduler.add_listener(self._on_done, EVENT_JOB_EXECUTED | EVENT_JOB_ERROR | EVENT_JOB_MISSED)

    def _on_submit(self, event):
        # 한 번 넘길 때 실행 시각이 여럿이면 끝 · 오류 · 놓침 이벤트가 시각마다 하나씩 나온다
        self.count += max(1, len(getattr(event, "scheduled_run_times", None) or ()))

    def _on_done(self, _event):
        self.count = max(0, self.count - 1)

    async def wait_idle(self, timeout: float, poll: float = 0.5) -> bool:
        """돌던 잡이 모두 끝나면 True · 한도를 넘기면 False."""
        deadline = asyncio.get_event_loop().time() + timeout
        while self.count > 0:
            if asyncio.get_event_loop().time() >= deadline:
                return False
            await asyncio.sleep(poll)
        return True


async def graceful_shutdown(scheduler, running, stop_executor, drain_timeout: float = DRAIN_TIMEOUT_SEC, poll: float = 0.5):
    scheduler.pause()
    logger.info("[cron] 새 잡 멈춤 · 돌던 잡 %s개를 최대 %s초 기다림", running.count, drain_timeout)
    idle = await running.wait_idle(drain_timeout, poll=poll)
    if not idle:
        logger.warning("[cron] 돌던 잡 %s개가 %s초 안에 끝나지 않아 끊고 종료", running.count, drain_timeout)
    await stop_executor()
    scheduler.shutdown(wait=True)


async def main_daemon():
    scheduler = build_scheduler()
    _running = RunningJobs(scheduler)
    scheduler.start()
    # 1116-01 · 계획 실행기 · TOSS_TOKEN_ISSUE=1 일 때만 시작 (아니면 로그 1줄) · 잠금 파일로 하나만
    from backend.execution.plan.runner import start_executor

    _plan_stop = asyncio.Event()
    _plan_task = await start_executor(_plan_stop)
    # 1119-02 · ETF 이름 표가 비었을 때만 한 번 채움 · 뒤에서(start 를 기다리게 하지 않음) · 주간 잡을 등록하는 이 프로세스에서만
    _etf_task = asyncio.create_task(job_etf_names_startup())
    # 1201-02 · 기업 정보 표가 비었을 때만 한 번 채움 (같은 방식)
    _company_task = asyncio.create_task(job_company_profiles_startup())
    logger.info("[cron] Scheduler 시작 — 등록 job:")
    for job in scheduler.get_jobs():
        logger.info(f"  - {job.id}: {job.name} → next {job.next_run_time}")

    stop = asyncio.Event()
    def _shutdown(*_):
        logger.info("[cron] Shutdown signal received")
        stop.set()
    loop = asyncio.get_event_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, _shutdown)
    await stop.wait()

    async def _stop_executor():
        _plan_stop.set()
        if _plan_task is not None:
            await asyncio.gather(_plan_task, return_exceptions=True)
        _etf_task.cancel()      # 시작 채움이 아직 돌고 있으면 멈춘다 (표는 한 번에 쓰므로 반쯤 쓰인 채 남지 않음)
        await asyncio.gather(_etf_task, return_exceptions=True)
        _company_task.cancel()
        await asyncio.gather(_company_task, return_exceptions=True)

    await graceful_shutdown(scheduler, _running, _stop_executor)
    logger.info("[cron] Shutdown complete")


async def main_once(target: str):
    if target == "universe":
        n = await run_universe_refresh()
        print(f"✅ Universe 갱신: {n}/{len(WATCHLIST)} 종목")
    elif target == "crazy":
        n = await run_crazy_picks_job()
        print(f"✅ Crazy Picks: Top {n} 저장 + Telegram 알림")
    elif target == "moonshot":
        n = await run_moonshot_picks_job()
        print(f"✅ Moonshot Picks: Top {n} 저장 + Telegram 알림")
    elif target == "sector_leaders":
        n = await run_sector_leaders_alert_job(slot="manual")
        print(f"✅ Sector Leaders Alert: Top {n} 발송")
    elif target == "vip_price":
        from backend.discovery.vip.vip_watch import run_price_tick

        result = await run_price_tick()
        print(f"✅ VIP price tick: {result}")
    elif target == "vip_activist":
        from backend.discovery.vip.vip_watch import run_activist_tick

        result = await run_activist_tick()
        print(f"✅ VIP activist tick: {result}")
    elif target == "vip_status":
        from backend.discovery.vip.vip_watch import get_status

        result = await get_status()
        print(f"✅ VIP status: {result}")
    elif target == "vip_config":
        from backend.discovery.vip.vip_watch import get_config

        result = get_config()
        print(f"✅ VIP config: {result}")
    elif target == "activist_us":
        from backend.discovery.activist.radar import run_us_tick

        result = await run_us_tick()
        print(f"✅ activist US tick: {result}")
    elif target == "activist_kr":
        from backend.discovery.activist.radar import run_kr_tick

        result = await run_kr_tick()
        print(f"✅ activist KR tick: {result}")
    elif target == "activist_us_form4":
        from backend.discovery.activist.radar import run_us_form4_tick

        result = await run_us_form4_tick()
        print(f"✅ activist US Form 4 tick: {result}")
    elif target == "activist_status":
        from backend.discovery.activist.radar import get_status

        result = await get_status()
        print(f"✅ activist status: universe={result.get('universe_size')}, events={result.get('events_total')}, buckets={ {k: len(v) for k,v in result['buckets'].items()} }")
    elif target == "outcomes":
        from backend.services import outcomes

        print(f"✅ outcomes: {await outcomes.run_outcomes()}")
    elif target == "meme_outcomes":
        from backend.services import meme_outcomes

        print(f"✅ meme_outcomes: {await meme_outcomes.run_meme_outcomes()}")
    elif target in ("holdings_kr", "holdings_us"):
        result = await run_holdings_snapshot(target[-2:].upper())
        print(f"✅ holdings snapshot: {result}")
    else:
        print(f"❌ unknown target: {target}")


def setup_cron_logging() -> None:
    """cron 프로세스 로그 설정 (상주 · --once 공통).

    1201-02 Fable 막음 ㄱ: httpx · httpcore 는 INFO 에서 요청 주소 전체를 남기고 DART 주소에는 crtfc_key 가 들어 있다.
    API 프로세스(main.py 막음 B)와 같이 logging_setup.setup_secure_logging 으로 두 로거를 WARNING 으로 올리고 키 모양을 가린다.
    basicConfig 뒤에 불러야 새 handler 에도 가림 필터가 붙는다.
    """
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
    )
    # 1102-04: 잡 실행·성공 INFO 를 끔 (잡 실패는 ERROR 로 남음)
    logging.getLogger("apscheduler.executors.default").setLevel(logging.WARNING)
    from backend.services.logging_setup import setup_secure_logging

    setup_secure_logging()


if __name__ == "__main__":
    setup_cron_logging()
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--once",
        choices=[
            "universe", "crazy", "moonshot", "sector_leaders",
            "vip_price", "vip_activist", "vip_status", "vip_config",
            "activist_us", "activist_kr", "activist_us_form4", "activist_status",
            "holdings_kr", "holdings_us", "outcomes", "meme_outcomes",
        ],
        help="1회 즉시 실행 (수동 검증). 미지정 시 데몬 모드.",
    )
    args = parser.parse_args()

    if args.once:
        asyncio.run(main_once(args.once))
    else:
        asyncio.run(main_daemon())
