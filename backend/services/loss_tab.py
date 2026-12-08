"""1206-01 ㉡ ① · 「손실 종목」 탭 — 토스(실시간) + 카카오 ISA(최신 캡처) 손실 종목을 한 목록으로.

새 표 · 새 바깥 호출 없음: 토스 보유 조회 1번(호출부) + 기존 sprint 계산(rule_violations · build_advice) + vip_tabs 카드(평균선 그림).
비중 분모 = 1억 탭 요약이 정한 값(summary["weights_basis"] · 보유 평가 + 토스 주문 가능 현금 · 조회 실패면 현금 제외)을 그대로 쓴다. 금액은 응답에 싣지 않는다.
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from backend.services import loss_judgment as lj
from backend.services import real_holdings, sprint, vip_tabs


def toss_items(rows: list[real_holdings.HoldingRow], usd_krw: float) -> list[dict]:
    """sprint.fetch_toss_items 와 같은 규칙으로 원화 평가 목록 (한 번 받은 보유 응답을 다시 쓴다)."""
    out = []
    for r in rows:
        if r.market_value is None:
            continue
        rate = 1.0 if r.currency == "KRW" else usd_krw
        out.append({"name": r.name or r.symbol, "value": round(r.market_value * rate, 0), "pnl_pct": r.pnl_pct,
                    "market": r.market, "symbol": r.symbol.upper()})
    return out


def _violations_for(violations: list[dict], name: str, risk_group: Optional[str]) -> list[dict]:
    out = []
    for v in violations:
        if v["rule"] in ("single", "loss") and v["subject"] == name:
            out.append({"rule": v["rule"], "title": v["title"], "detail": v["detail"]})
        elif v["rule"] == "bucket" and risk_group and v["subject"] == risk_group:
            out.append({"rule": v["rule"], "title": v["title"], "detail": v["detail"]})
    return out


def build_loss(*, summary: dict, items: list[dict], tabs: list[dict], isa_holdings: list[dict],
               mapping: dict[str, dict]) -> dict:
    """토스 보유(items · 원화 평가) + ISA 캡처 종목 → 손실 종목 목록. 순수 함수."""
    basis = summary["weights_basis"]
    holdings_total = basis["value"]   # 분모를 다시 계산하지 않는다 (두 탭 같은 종목 비중이 같아야 함)
    off_target = set(summary.get("off_target_buckets") or [])
    violations = summary["rules"]["violations"]
    advice_lines = {line["bucket"]: line for line in summary["advice"]["lines"]}
    tab_by_key = {(t["market"], t["symbol"].upper()): t for t in tabs}
    pool: list[dict] = []   # 같은 묶음 대체 후보를 찾을 보유 전체 (이름 · 묶음)
    out: list[dict] = []

    def weight(value: Optional[float]) -> Optional[float]:
        return round(value / holdings_total * 100, 2) if (value is not None and holdings_total > 0) else None

    for it in items:
        bucket, group = sprint.classify(it["name"], mapping)
        pool.append({"name": it["name"], "bucket": bucket})
        tab = tab_by_key.get((it["market"], it["symbol"]))
        pnl = it.get("pnl_pct")
        turned = bool(tab and tab["reason"] == "turned" and (pnl is None or pnl >= 0))
        if not ((pnl is not None and pnl < 0) or turned):
            continue
        out.append({"key": f"toss:{it['market']}:{it['symbol']}", "source": "toss", "market": it["market"],
                    "symbol": it["symbol"], "name": it["name"], "loss_pct": round(pnl, 2) if pnl is not None else None,
                    "turned": turned, "turn_date": tab["turn_date"] if turned else None,
                    "weight_pct": weight(it["value"]), "bucket": bucket, "risk_group": group,
                    "chart": tab["chart"] if tab else None, "ma_text": tab["ma_text"] if tab else [],
                    "captured_on": None})

    for h in isa_holdings:
        bucket, group = sprint.classify(h["name"], mapping)
        pool.append({"name": h["name"], "bucket": bucket})
        value, pnl = h.get("value"), h.get("pnl")
        if value is None or pnl is None or pnl >= 0:
            continue
        cost = value - pnl
        out.append({"key": f"isa:{h.get('code') or h['name']}", "source": "isa", "market": None,
                    "symbol": h.get("code"), "name": h["name"],
                    "loss_pct": round(pnl / cost * 100, 2) if cost > 0 else None,
                    "turned": False, "turn_date": None, "weight_pct": weight(value), "bucket": bucket,
                    "risk_group": group, "chart": None, "ma_text": [],
                    "captured_on": summary["accounts"]["isa"]["as_of"]})

    loss_names = {o["name"] for o in out if not o["turned"]}
    for o in out:
        o["violations"] = _violations_for(violations, o["name"], o["risk_group"])
        line = advice_lines.get(o["bucket"])
        o["bucket_diff_pct"] = line["diff_pct"] if line else None
        o["off_target"] = o["bucket"] in off_target
        if o["bucket"] == sprint.UNCLASSIFIED:
            o["replacements"] = []
        else:
            o["replacements"] = sorted({p["name"] for p in pool if p["bucket"] == o["bucket"]
                                        and p["name"] != o["name"] and p["name"] not in loss_names})

    def cleanup_order(o: dict):
        diff = o["bucket_diff_pct"]
        over = diff is not None and diff > 0
        # 목표 밖 묶음 → 넘친 묶음 → 나머지 · 같은 순위에서는 손실 % 큰 순 (목표 밖 여부는 묶음 표만으로 알 수 있어 보류 중에도 쓴다)
        group = 0 if o["off_target"] else (1 if over else 2)
        return (group, -(diff or 0.0), o["loss_pct"] if o["loss_pct"] is not None else 0.0)

    # 목록은 손실 % 큰 순 (흑자 전환 · 비율 없음은 뒤) · 정리 순서는 1억 탭 권고와 같은 계산(목표보다 많은 묶음 먼저)
    out.sort(key=lambda o: (1 if o["turned"] else 0, o["loss_pct"] if o["loss_pct"] is not None else 0.0))
    for o in out:
        o["cleanup_rank"] = None
    for rank, o in enumerate(sorted((o for o in out if not o["turned"]), key=cleanup_order), start=1):
        o["cleanup_rank"] = rank
    n_loss = sum(1 for o in out if not o["turned"])
    return {
        "items": out,
        "counts": {"loss": n_loss, "turned": len(out) - n_loss,
                   "violations": sum(1 for o in out if not o["turned"] and o["violations"])},
        "isa_as_of": summary["accounts"]["isa"]["as_of"],
        "judgment": {"head": lj.HEAD, "entry_check": lj.ENTRY_CHECK, "replace_head": lj.REPLACE_HEAD,
                     "order_rule": lj.ORDER_RULE, "turned_note": lj.TURNED_NOTE, "no_order_button": lj.NO_ORDER_BUTTON,
                     "isa_note": lj.ISA_NOTE},
        "denominator": basis["text"],
        "basis": {"name": basis["name"], "includes_cash": basis["includes_cash"], "cash_note": basis["cash_note"]},
    }


async def build_response(session, rows: list[real_holdings.HoldingRow], usd_krw: float, now_utc: datetime,
                         now_kst: datetime, toss_cash: Optional[float] = None) -> dict:
    """DB 읽기 + 순수 계산. 토스 보유 조회는 호출부가 한 번만 한다(주문 가능 금액은 호출부가 따로 읽어 넘김). now_kst 는 시간대 없는 한국 시각."""
    cfg = await sprint.load_settings(session)
    mapping = await sprint.load_bucket_map(session)
    snap, holdings = await sprint.latest_snapshot(session)
    items = toss_items(rows, usd_krw)
    summary = sprint.compute_summary(
        cfg=cfg, toss_items=[{k: i[k] for k in ("name", "value", "pnl_pct")} for i in items], toss_as_of=now_kst,
        isa_snapshot=snap, isa_holdings=holdings, mapping=mapping, today=now_kst.date(), toss_cash=toss_cash)
    tabs = (await vip_tabs.build_tabs(session, rows, now_kst.date(), now_utc))["tabs"]
    return build_loss(summary=summary, items=items, tabs=tabs, isa_holdings=holdings, mapping=mapping)
