"use client";

// /plans/[id] · 계획 상세 (계획서 11절 · v4 8절 · 8-1)
// 현재가 · 평가 손익 · 다음 전환 시각 · 토스에 실제 걸린 다리 · 계좌 보유 · 앱 조건주문 목록은 서버 값(live · actual_legs · adopt)이다.
// 값이 null 이면 지어내지 않고 「확인 못 함」 으로 보인다.
// 실거래 · 모의 스위치와 비상 정지 해제는 이 화면에 두지 않는다 (관리자 설정 화면).
// 1116-01: C 맨 위 빠진 값 목록 + 고치기(초안만 · PATCH /plans/{id}) + 빠진 값이 있으면 승인 단추 잠금 · G 판 번호 · 확인값 · 영어 기록 코드는 「자세히」 ·
// F 보이는 낱말(다리 → 걸린 주문 · Kill Switch → 비상 정지 · 보유 인수 → 이미 산 종목 맡기기) · I 승인 단추 옆 설정 이동 링크.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  plansApi, MODE_LABEL, MODE_HINT, STATE_LABEL, STATE_FLOW, TERMINAL_STATES, ROLE_LABEL, LEG_STATUS_LABEL, TAG_LABEL, VALUE_LABEL, PLAN_SOURCE_LABEL,
  errText, isKrSymbol, isStale, STALE_MSG, kst, num, pct, qtyText, shares, usd, TP1_MODE_LABEL,
} from "@/lib/plans";
import type { ActualLeg, Leg, Plan, PlanDetail } from "@/lib/plans";
import { upDownText } from "@/lib/updown";
import { AdoptNotice } from "@/components/plans/AdoptNotice";
import { CodeDialog } from "@/components/plans/CodeDialog";
import { UnknownOrdersPanel } from "@/components/plans/UnknownOrders";
import { usePlanStatus } from "@/components/plans/ModeBand";
import {
  ADOPT_NAME, KILL_NAME, closeAfterWindow, NO_CLOSE_WARN, NO_WINDOW_WARN, PRICE_NOTE, TAG_NAME, hasBioData, ladderLine, missingValues, noEntryClose, noEntryWindow, planSummary, windowWarnAction,
  sevenDaysLaterKst, toKstInput,
} from "@/components/plans/planView";
import { StockLabel } from "@/components/stock/StockLabel";
import { WhenPanel } from "@/components/plans/WhenCard";
import { GeneralPriceCard, GeneralReasonCard, GeneralRiskCard, PriceCard, RiskCard, WhyCard } from "@/components/plans/WhyCards";
import { BTN_LINE, BTN_PRIMARY, BTN_WARN, Field, INPUT, Notice, Row } from "@/components/plans/ui";

const HALTABLE = ["APPROVED", "ENTRY_ARMED", "ENTRY_RETRY", "HOLDING", "TP1_WAIT", "TRAILING", "ADOPT_PENDING"];
const POSITION_STATES = ["HOLDING", "TP1_WAIT", "TRAILING"];

const TIMESTOP_LABEL: Record<string, string> = { none: "해당 없음", lift: "손절 끌어올림", clean: "정리 중", stopped: "중지됨" };

const EVENT_LABEL: Record<string, string> = {
  state: "단계 바뀜", draft: "초안 만듦", draft_edit: "초안 고침", leg_missing: "걸린 주문 안 보임", leg_triggered: "조건 닿음",
  leg_filled: "체결", leg_canceled: "취소", leg_expired: "만료", leg_register_fail: "등록 실패", leg_modify_fail: "수정 실패",
  sanity_reject: "값 점검 막음", sell_qty_capped: "매도 수량 줄임", sell_rejected: "매도 거부", sell_cross: "즉시 매도",
  account_short: "계좌 보유 부족", tp1_watch_sell: "1차 익절 매도", timestop_stopped: "시간 손절 중지",
  switch_off_wait: "스위치 꺼짐 대기", kill_wait: `${KILL_NAME} 대기`, confirm_fail: "확인 코드 실패",
  draft_done: "자동 초안 끝", draft_none: "자동 초안 없음", user_removed: "목록에서 뺌", cancel_blocked: "빼기 못 함",
};

function legName(raw: string): string {
  const m = /^(sl|tp1|buy)(\d+)$/.exec(raw);
  return m ? `${ROLE_LABEL[m[1]] ?? m[1]} ${m[2]}번` : raw;
}

/** 빼기 요청이 1분 넘게 대기 중이면 실행기 확인이 늦은 것 (서버 시각은 UTC 로 오므로 Z 를 붙여 읽는다) */
function cancelPendingLate(r: { status: string; ts: string }): boolean {
  if (r.status !== "pending") return false;
  const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(r.ts) ? r.ts : `${r.ts}Z`);
  return Number.isFinite(t) && Date.now() - t > 60_000;
}

function reasonKo(reason: string): string {
  const m = /^approved by (.+)$/.exec(reason);
  return m ? `${m[1]} 승인` : reason;
}

/** 이벤트 한 줄: 한국어 문장 + (원문이 다르면) 접힌 「자세히」 · 모르는 종류는 「기타 기록」 */
function eventView(kind: string, detail: string): { label: string; text: string; raw: string | null } {
  const label = EVENT_LABEL[kind] ?? "기타 기록";
  const d = detail ?? "";
  let m: RegExpExecArray | null;
  let text: string | null = null;
  if (kind === "state") {
    try {
      const j = JSON.parse(d) as { from?: string; to?: string; reason?: string };
      text = `${STATE_LABEL[j.from ?? ""] ?? "알 수 없는 단계"} → ${STATE_LABEL[j.to ?? ""] ?? "알 수 없는 단계"}${j.reason ? ` · ${reasonKo(j.reason)}` : ""}`;
    } catch { /* 아래 기타 처리 */ }
  } else if (kind === "draft") text = `초안을 만들었습니다 (${d === "adopt" ? ADOPT_NAME : PLAN_SOURCE_LABEL[d] ?? "자동"})`;
  else if ((m = /^revision (\d+)$/.exec(d)) && kind === "draft_edit") text = `초안 값을 고쳤습니다 (판 번호 ${m[1]})`;
  else if (kind === "leg_missing") text = `${legName(d)} 걸린 주문이 토스에서 보이지 않습니다`;
  else if (kind === "leg_triggered") text = `${legName(d)} 조건에 닿았습니다`;
  else if (kind === "leg_filled") text = `${legName(d)} 체결되었습니다`;
  else if (kind === "leg_canceled") text = `${legName(d)} 취소되었습니다`;
  else if (kind === "leg_expired") text = `${legName(d)} 만료되었습니다`;
  else if ((m = /^(\S+) (\S+)$/.exec(d)) && kind === "leg_register_fail") text = `${legName(m[1])} 조건주문 등록에 실패했습니다`;
  else if ((m = /^(\S+) (\S+) #(\d+)$/.exec(d)) && kind === "leg_modify_fail") text = `${legName(m[1])} 조건주문 수정에 실패했습니다 (연속 ${m[3]}번째)`;
  else if (kind === "sanity_reject") text = `값 점검에서 막았습니다 · ${d}`;
  else if ((m = /^(\S+) (\d+) → (\d+)$/.exec(d)) && kind === "sell_qty_capped") text = `${legName(m[1])} 매도 수량을 ${m[2]}주에서 ${m[3]}주로 줄였습니다`;
  else if ((m = /^(\S+) (\S+)$/.exec(d)) && kind === "sell_rejected") text = `${legName(m[1])} 매도 주문이 거부되었습니다`;
  else if ((m = /^(\S+) qty (\d+)$/.exec(d)) && kind === "sell_cross") text = `${legName(m[1])} 즉시 매도 ${m[2]}주를 요청했습니다`;
  else if ((m = /^plan_qty (\d+) account (\d+)$/.exec(d)) && kind === "account_short") text = `계좌 보유가 계획 수량보다 적습니다 (계획 ${m[1]}주 · 계좌 ${m[2]}주)`;
  else if ((m = /^qty (\d+)$/.exec(d)) && kind === "tp1_watch_sell") text = `1차 익절 감시가에 닿아 ${m[1]}주 매도를 요청했습니다`;
  else if (kind === "timestop_stopped") text = "시간 손절을 중지했습니다";
  else if (kind === "user_removed") text = "화면에서 뺐습니다. 진입 창이 끝날 때까지 같은 종목 자동 초안을 다시 만들지 않습니다";
  else if (kind === "cancel_blocked") text = `걸린 주문이 남아 있어 빼지 않았습니다 · ${d}`;
  else if (["switch_off_wait", "kill_wait", "confirm_fail", "draft_done", "draft_none"].includes(kind)) text = d || label;
  if (text === null) return { label: "기타 기록", text: "자세한 내용은 아래 「자세히」 에서 볼 수 있습니다", raw: `${kind} · ${d}` };
  return { label, text, raw: d && d !== text && !/[가-힣]/.test(d) ? d : null };
}

type Dlg = null | "approve" | "resume" | "stop" | "adopt-cancel" | "timestop";

function legKey(l: { qty: number; watch: number | null; order: number | null }): string {
  return `${l.qty}|${l.watch ?? ""}|${l.order ?? ""}`;
}

function valueText(k: string, v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (k === "mode") return MODE_LABEL[String(v)] ?? "알 수 없는 종류";
  if (k === "adopt" && typeof v === "object") {
    const a = v as { qty?: unknown; avg_price?: unknown; trailing?: boolean; peak?: unknown };
    return `수량 ${shares(a.qty)} · 평균 단가 ${usd(a.avg_price, 4)}${a.trailing ? ` · 고점 ${usd(a.peak, 4)}부터 따라 올림` : ""}`;
  }
  if (k === "ladder_pcts" && Array.isArray(v)) return v.map((x) => `${(Number(x) * 100).toFixed(1).replace(/\.0$/, "")}%`).join(" · ");
  if (k.endsWith("_at") || k === "entry_window_end") return kst(String(v));
  if (["budget_usd", "buy_watch", "buy_order", "tp1_watch", "tp1_order"].includes(k)) return usd(v, 4);
  if (k === "qty") return shares(v);
  return typeof v === "object" ? "기타 값" : String(v);
}

function ValuesList({ values }: { values: Record<string, unknown> | undefined }) {
  if (!values) return <p className="text-sm text-muted-foreground">값이 없습니다</p>;
  const label: Record<string, string> = { ...VALUE_LABEL, adopt: "맡기기 값" };

  return (
    <dl>
      {Object.entries(values).map(([k, v]) => (
        <Row
          key={k}
          k={label[k] ?? "기타 값"}
          testid={`val-${k}`}
          v={valueText(k, v)}
        />
      ))}
    </dl>
  );
}

function LegTable({ legs, testid, label }: { legs: { key: string; role: string; qty: number; watch: number | null; order: number | null; extra?: string }[]; testid: string; label: string }) {
  if (legs.length === 0) return <p data-testid={`${testid}-empty`} className="text-sm text-muted-foreground">걸려 있어야 할 주문이 없습니다</p>;
  return (
    <div className="overflow-x-auto" aria-label={label}>
      <table data-testid={testid} className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr><th className="py-1 pr-2">종류</th><th className="pr-2 text-right">수량</th><th className="pr-2 text-right">감시가</th><th className="text-right">주문가</th></tr>
        </thead>
        <tbody className="tabular-nums">
          {legs.map((l) => (
            <tr key={l.key} className="border-t border-border/60">
              <td className="py-1.5 pr-2">{ROLE_LABEL[l.role] ?? "기타"}{l.extra ? <span className="ml-1 text-xs text-muted-foreground">{TAG_NAME[l.extra] ?? TAG_LABEL[l.extra] ?? l.extra}</span> : null}</td>
              <td className="pr-2 text-right">{shares(l.qty)}</td>
              <td className="pr-2 text-right">{usd(l.watch, 4)}</td>
              <td className="text-right">{usd(l.order, 4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AdoptList({ adopt }: { adopt: PlanDetail["adopt"] }) {
  if (!adopt) return <Notice testid="adopt-pending-list">확인 못 함 · 앱 조건주문 목록을 실행기가 아직 남기지 않았습니다.</Notice>;
  const conds = adopt.foreign_conds;
  return (
    <div data-testid="adopt-pending-list" className="space-y-2 rounded-[14px] border border-border bg-card p-3">
      <h4 className="text-sm font-semibold">앱에 남은 조건주문 {conds.length}건</h4>
      {conds.length === 0 ? (
        <p data-testid="adopt-conds-empty" className="text-sm text-muted-foreground">남은 앱 조건주문이 없습니다.</p>
      ) : (
        <div className="overflow-x-auto" aria-label="앱에 남은 조건주문">
          <table data-testid="adopt-conds" className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-1 pr-2">방향</th><th className="pr-2 text-right">수량</th><th className="pr-2 text-right">감시가</th><th className="text-right">주문가</th></tr>
            </thead>
            <tbody className="tabular-nums">
              {conds.map((c, i) => (
                <tr key={c.toss_id ?? i} className="border-t border-border/60">
                  <td className="py-1.5 pr-2">{c.side === "BUY" ? "매수" : c.side === "SELL" ? "매도" : c.side ?? "—"}</td>
                  <td className="pr-2 text-right">{shares(c.qty)}</td>
                  <td className="pr-2 text-right">{usd(c.watch, 4)}</td>
                  <td className="text-right">{usd(c.order, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p data-testid="adopt-seconds" className="text-sm tabular-nums">
        {adopt.seconds_left != null ? `다음 확인까지 최대 ${adopt.seconds_left}초 (확인 간격 ${adopt.max_gap_sec}초)` : "마지막 확인 시각 확인 못 함"}
        {adopt.checked_at ? ` · 마지막 확인 ${kst(adopt.checked_at)}` : ""}
        {adopt.waiting_minutes != null ? ` · 대기 ${adopt.waiting_minutes}분` : ""}
      </p>
      <p className="text-xs text-muted-foreground">지운 뒤 실행기가 10초마다 확인합니다. 10분이 넘어도 대기를 유지하고 알림이 한 번 갑니다.</p>
    </div>
  );
}

function Progress({ plan }: { plan: Plan }) {
  const side = plan.state === "HALTED" || plan.state === "CANCELLED" || plan.state === "ADOPT_PENDING";
  const idx = STATE_FLOW.indexOf(plan.state);
  return (
    <div aria-label="계획 단계" data-testid="plan-progress">
      <ol className="flex flex-wrap gap-1.5 text-xs">
        {STATE_FLOW.map((s, i) => {
          const on = s === plan.state;
          const done = idx >= 0 && i < idx;
          return (
            <li
              key={s}
              aria-current={on ? "step" : undefined}
              className={`rounded-full border px-2.5 py-1 ${on ? "border-primary bg-primary/10 font-bold text-primary" : done ? "border-border text-foreground" : "border-border text-muted-foreground"}`}
            >
              {STATE_LABEL[s]}
            </li>
          );
        })}
      </ol>
      {side && (
        <p data-testid="plan-side-state" className={`mt-2 text-sm font-semibold ${plan.state === "ADOPT_PENDING" ? "" : "text-warn"}`}>
          지금 단계: {STATE_LABEL[plan.state]}
          {plan.halted_reason && /[가-힣]/.test(plan.halted_reason) ? ` · 까닭: ${plan.halted_reason}` : ""}
          {plan.halted_reason && !/[가-힣]/.test(plan.halted_reason) && (
            <details className="mt-1 text-xs font-normal text-muted-foreground" data-testid="halted-raw">
              <summary className="cursor-pointer" aria-label="정지 까닭 원문 펼치기">까닭 · 자세히</summary>
              <p className="break-all">{plan.halted_reason}</p>
            </details>
          )}
        </p>
      )}
    </div>
  );
}

export default function PlanDetailPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["plans", "detail", id], queryFn: () => plansApi.detail(id), refetchInterval: 10_000, staleTime: 0, retry: false, enabled: Number.isFinite(id) });
  const [dlg, setDlg] = useState<Dlg>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [editErr, setEditErr] = useState<string | null>(null);
  const [announceErr, setAnnounceErr] = useState<string | null>(null);
  const [resyncBusy, setResyncBusy] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const status = usePlanStatus();
  // C · 초안 고치기 입력 (빠진 값을 채운다)
  const [fixOpen, setFixOpen] = useState(false);
  const [fx, setFx] = useState({ budget: "", watch: "", order: "", qty: "", avg: "", win: "" });
  const [winInit, setWinInit] = useState(""); // 고치기를 열 때 진입 창 끝 칸에 채운 값 (바뀌었을 때만 시각 값을 보낸다)

  // 승인 대화상자 입력
  const [tickerIn, setTickerIn] = useState("");
  const [thesis, setThesis] = useState("");
  const [invalid, setInvalid] = useState("");
  const [target, setTarget] = useState("");
  const [approver, setApprover] = useState("대표");

  const d: PlanDetail | undefined = q.data;
  const p = d?.plan;

  useEffect(() => {
    if (dlg === "approve" && p) {
      setTickerIn("");
      setTarget(String(p.params.tp1_watch ?? ""));
      setApprover("대표");
    }
  }, [dlg, p]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["plans"] });

  // 1205-02b · 어느 「고치기」 단추를 눌러도 열린 입력 칸으로 스크롤하고 첫 칸에 포커스를 둔다
  const fixRef = useRef<HTMLElement | null>(null);
  const [fixTick, setFixTick] = useState(0); // 단추를 누를 때마다 올려, 이미 열려 있어도 다시 스크롤한다
  useEffect(() => {
    if (!fixOpen) return;
    const t = setTimeout(() => {
      fixRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      (fixRef.current?.querySelector("input,textarea") as HTMLElement | null)?.focus?.({ preventScroll: true });
    }, 50);
    return () => clearTimeout(t);
  }, [fixOpen, fixTick]);

  // 고치기 입력 칸은 열 때 지금 값으로 채운다
  useEffect(() => {
    if (fixOpen && p) {
      const pos = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? String(n) : ""; };
      const a = p.params.adopt;
      setFx({ budget: pos(p.params.budget_usd), watch: pos(p.params.buy_watch), order: pos(p.params.buy_order), qty: pos(a?.qty ?? p.params.qty ?? p.qty), avg: pos(a?.avg_price ?? p.avg_price), win: toKstInput(p.params.entry_window_end) });
      setWinInit(toKstInput(p.params.entry_window_end));
    }
    // 처음 열 때만 채운다 (입력 중에 서버 값이 새로 와도 덮어쓰지 않는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixOpen]);

  if (!Number.isFinite(id)) return <Notice tone="warn">계획 번호가 올바르지 않습니다.</Notice>;
  if (q.isLoading) return <p className="text-sm text-muted-foreground">계획을 읽는 중입니다</p>;
  if (q.error || !d || !p) return <Notice tone="warn" testid="detail-error">{errText(q.error)}</Notice>;

  const isPaper = p.mode === "paper";
  const isAdopt = p.source === "adopt";
  const terminal = TERMINAL_STATES.includes(p.state);
  const expectedLegs = d.legs.filter((l: Leg) => l.status === "WATCHING");
  const actual: ActualLeg[] | null = Array.isArray(d.actual_legs) ? d.actual_legs : null;
  const live = d.live;
  const adopt = d.adopt ?? null;
  const expectedKeys = expectedLegs.map((l) => legKey(l)).sort();
  const actualKeys = actual ? actual.map((l) => legKey(l)).sort() : [];
  const legMismatch = actual !== null && expectedKeys.join(",") !== actualKeys.join(",");
  const unknownN = d.unknown_orders ?? 0;
  const invBad = d.invariant.status !== "ok";
  const qty = num(p.qty ?? p.params.qty ?? p.params.adopt?.qty);
  const pnl = live?.pnl ?? null;
  const kstNow = (iso: string | null | undefined) => (iso ? kst(iso) : "확인 못 함");

  /** 409 stale: 재시도하지 않고 계획을 다시 읽어 새 값으로 바꾼 뒤 안내한다 (대화상자는 닫는다) */
  async function guarded(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      if (!isStale(e)) throw e;
      await qc.invalidateQueries({ queryKey: ["plans"] });
      await q.refetch();
      setDlg(null);
      setEditErr(null);
      setMsg(STALE_MSG);
    }
  }

  async function resync() {
    setResyncBusy(true);
    setEditErr(null);
    try {
      await guarded(async () => {
        await plansApi.resync(id);
        setMsg("토스와 다시 맞추기를 요청했습니다. 실행기가 처리한 뒤 위 값이 바뀝니다.");
        await refresh();
      });
    } catch (e) {
      setEditErr(errText(e));
    } finally {
      setResyncBusy(false);
    }
  }

  async function removeFromList() {
    const approved = p?.state === "APPROVED";
    const ask = approved
      ? "이 계획을 끝내고 「끝난 계획」으로 옮깁니다. 되돌릴 수 없습니다. 실행기가 걸린 매수 주문이 없는 것을 확인한 뒤에만 뺍니다. 주문이 남아 있으면 빼지 않고, 계획은 그대로 진행합니다. 멈추려면 정지를 쓰십시오. 진행할까요?"
      : "이 초안을 끝내고 「끝난 계획」으로 옮깁니다. 되돌릴 수 없습니다. 진행할까요?";
    if (!window.confirm(ask)) return;
    setRemoveBusy(true);
    setEditErr(null);
    try {
      await guarded(async () => {
        const r = await plansApi.cancel(id);
        setMsg(r.cancelled ? "목록에서 뺐습니다." : r.message ?? "빼기를 요청했습니다.");
        await refresh();
      });
    } catch (e) {
      setEditErr(errText(e));
    } finally {
      setRemoveBusy(false);
    }
  }

  async function saveAnnounce() {
    setAnnounceErr(null);
    try {
      await guarded(async () => {
        await plansApi.edit(id, { announce_at: announce ? `${announce}:00+09:00` : null });
        setMsg("발표 시각을 저장했습니다. 판 번호가 바뀌었으면 승인 때 새 값으로 확인 코드를 받습니다.");
        setAnnounce("");
        await refresh();
      });
    } catch (e) {
      setAnnounceErr(errText(e));
    }
  }

  async function saveFix() {
    if (!p) return;
    setEditErr(null);
    const pos = (v: string) => { const n = num(v); return n !== null && n > 0 ? n : null; };
    const values: Record<string, unknown> = {};
    const bad: string[] = [];
    const put = (key: string, raw: string, label: string, int = false) => {
      if (raw.trim() === "") return;
      const n = pos(raw);
      if (n === null || (int && !Number.isInteger(n))) { bad.push(`${label}은 0 보다 큰 ${int ? "정수" : "숫자"}여야 합니다.`); return; }
      values[key] = n;
    };
    if (isAdopt) {
      put("qty", fx.qty, "수량", true);
      put("avg_price", fx.avg, "평균 단가");
      const a = p.params.adopt ?? {};
      if ("qty" in values || "avg_price" in values) {
        values.adopt = { ...a, ...("qty" in values ? { qty: values.qty } : {}), ...("avg_price" in values ? { avg_price: values.avg_price } : {}) };
      }
    } else {
      put("budget_usd", fx.budget, "예산");
      put("buy_watch", fx.watch, "매수 감시가");
      put("buy_order", fx.order, "매수 주문가");
      put("qty", fx.qty, "수량", true);
      if (fx.win && fx.win !== winInit && !isKrSymbol(p.symbol)) {
        values.entry_window_end = `${fx.win}:00+09:00`;
        // 실행기는 「매수 대기」에서 매수 마감 시각만 보고 매수를 취소한다 · 비어 있거나 새 진입 창 끝보다 늦으면 같은 시각을 함께 보낸다(더 이르면 그대로)
        if (!p.params.entry_close_at || closeAfterWindow(p.params.entry_close_at, values.entry_window_end)) values.entry_close_at = `${fx.win}:00+09:00`;
      }
    }
    if (bad.length > 0) { setEditErr(bad.join(" ")); return; }
    if (Object.keys(values).length === 0) { setEditErr("고칠 값을 한 칸 이상 넣어 주십시오."); return; }
    try {
      await guarded(async () => {
        await plansApi.edit(id, values);
        setMsg("초안을 고쳤습니다 · 판 번호가 바뀌어 앞서 받은 확인 코드는 쓸 수 없습니다. 승인 때 「코드 받기」로 새 코드를 받아 주십시오.");
        setFixOpen(false);
        await refresh();
      });
    } catch (e) {
      setEditErr(errText(e));
    }
  }

  async function doApprove(c: { challenge_id?: number; code?: string }) {
    if (!p || locked) return; // 빠진 값이 있으면 보내지 않는다 (화면 잠금 · 서버 검사는 다음 서버 단계)
    await guarded(async () => {
    // 판단 3줄은 승인 요청 본문으로 보낸다 · 서버가 승인과 한 번에 저장한다 (둘 중 하나가 실패하면 둘 다 남지 않는다)
    await plansApi.approve(id, {
      ...c, approver: isPaper ? approver : "대표",
      ticker: tickerIn.trim().toUpperCase(), thesis: thesis.trim(), invalidation_price: num(invalid), target_price: num(target),
    });
    setMsg(isAdopt ? "인수를 승인했습니다. 실행기가 앱 조건주문을 확인합니다." : "승인했습니다. 실거래 스위치가 꺼져 있으면 주문은 나가지 않습니다.");
    await refresh();
    });
  }

  const missing = missingValues(p);
  const bio = hasBioData(p, d.why);
  const noWindow = noEntryWindow(p);
  const noClose = noEntryClose(p);
  const kr = isKrSymbol(p.symbol);
  const noAnnounce = !p.params.announce_at;
  const locked = p.state === "DRAFT" && missing.length > 0;
  const lad = ladderLine(p.params);
  // 조회가 실패했으면 옛 값이 남아 있어도 단정하지 않는다 (위쪽 띠 ModeBand 와 같은 기준)
  const liveKnown = !!status.data && !status.error;
  const liveOff = liveKnown && status.data?.switches.live === false;
  const approveReady =
    tickerIn.trim().toUpperCase() === p.symbol &&
    thesis.trim().length > 0 &&
    num(invalid) !== null && (num(invalid) ?? 0) > 0;

  const challengeAction = isAdopt ? "adopt" : "approve";
  // 스위치 값은 위쪽 띠(ModeBand)와 같은 usePlanStatus 에서 읽는다. 읽지 못했으면(로딩·오류) 단정하지 않고 조건문으로만 안내한다.
  const showNoLiveWarn = liveOff || !liveKnown;
  const noLiveWarn = liveOff
    ? "실거래 꺼짐 · 주문 안 냄: 실거래 스위치가 꺼져 있어 승인은 저장되지만 주문은 나가지 않습니다 (관리자 설정에서 켭니다)."
    : "실거래 스위치가 꺼져 있으면 승인은 저장되지만 주문은 나가지 않습니다.";
  const stopVisible = HALTABLE.includes(p.state) && p.state !== "ADOPT_PENDING";
  const removeVisible = p.state === "DRAFT" || p.state === "APPROVED";

  return (
    <div className="space-y-4">
      <section aria-label="계획 종류 띠" data-testid="plan-mode-band" className={`rounded-lg border px-3 py-2 text-sm font-semibold ${isPaper ? "border-warn/40 bg-warn/5 text-warn" : "border-primary/40 bg-primary/10 text-primary"}`}>
        {isPaper ? "모의 시험 · 토스 주문 없음" : p.mode === "test" ? "실제 주문 시험" : p.state === "DRAFT" ? "실전 계획 · 승인 전에는 주문 없음" : "실전 계획"}
        {isAdopt ? ` · ${ADOPT_NAME}` : ""}
        {MODE_HINT[p.mode] && <span className="mt-0.5 block text-xs font-normal" data-testid="mode-hint">{MODE_HINT[p.mode]}</span>}
      </section>

      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-xl font-bold" data-testid="plan-title">#{p.id} <StockLabel code={p.symbol} name={p.name} market={kr ? "KR" : "US"} layout="inline" /></h2>
        <span data-testid="plan-state" className="text-sm font-semibold">{STATE_LABEL[p.state] ?? "알 수 없는 단계"}</span>
        <details className="text-xs text-muted-foreground" data-testid="plan-internal">
          <summary className="cursor-pointer" aria-label="판 번호와 내용 확인값 펼치기">자세히</summary>
          <p className="tabular-nums">판 번호 {p.revision} · 내용 확인값 {d.content_hash}</p>
        </details>
        <Link href={`/stock/${encodeURIComponent(p.symbol)}`} aria-label={`${p.symbol} 종목 하나 보기`} data-testid="link-stock" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary hover:opacity-75">
          종목 하나 보기 →
        </Link>
      </header>

      <p data-testid="plan-summary" className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
        <span className="font-semibold">이 계획 한 줄 · </span>{planSummary(p)}
      </p>

      {/* 1125-02 · 표시 전용 카드 (서버 why · 기존 시세 API) · 승인 값 · 주문과 무관 */}
      {bio ? (
        <>
          <WhyCard plan={p} why={d.why} />
          <PriceCard plan={p} />
          <RiskCard why={d.why} />
        </>
      ) : (
        <>
          <GeneralReasonCard plan={p} />
          <GeneralPriceCard plan={p} />
          <GeneralRiskCard />
        </>
      )}

      {(noWindow || noClose) && (
        <Notice tone="warn" testid="no-entry-window">
          {noWindow ? NO_WINDOW_WARN : NO_CLOSE_WARN}
          {windowWarnAction(p.state)}
        </Notice>
      )}

      <WhenPanel when={p.when}>
        {p.state === "DRAFT" && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="결과 발표 시각 입력 (실적 · 임상 등 · 한국 시각)">
              <input type="datetime-local" value={announce} onChange={(e) => setAnnounce(e.target.value)} aria-label="발표 시각" data-testid="in-announce" className={INPUT} />
            </Field>
            <button type="button" onClick={saveAnnounce} disabled={!announce} aria-label="발표 시각 저장" data-testid="btn-save-announce" className={BTN_LINE}>
              발표 시각 저장
            </button>
          </div>
        )}
        {announceErr && <Notice tone="warn" testid="edit-error-when">{announceErr}</Notice>}
      </WhenPanel>

      {p.state === "DRAFT" && missing.length > 0 && (
        <section aria-label="빠진 값" data-testid="missing-values" role="alert" className="space-y-2 rounded-[14px] border border-warn/40 bg-warn/5 p-3 text-sm text-warn">
          <p className="font-semibold">
            빠진 값이 있어 승인할 수 없습니다 ·{" "}
            <span data-testid="missing-list">{missing.map((m) => m.label).join(" · ")}</span>
          </p>
          {!isAdopt && (
            <details className="text-xs" data-testid="qty-rule">
              <summary className="min-h-[32px] cursor-pointer" aria-label="수량이 정해지는 방식 펼치기">수량은 어떻게 정해지나요</summary>
              <p>서버가 예산을 매수가로 나눠 정합니다 (예산 ÷ (매수가 × 1.001) 을 6 의 배수로 내림). 예산이 작으면 수량이 정해지지 않습니다.</p>
            </details>
          )}
          <button type="button" onClick={() => { setFixOpen((v) => !v); setFixTick((t) => t + 1); }} aria-label="빠진 값 고치기" data-testid="btn-fix" className={BTN_LINE}>
            {fixOpen ? "고치기 닫기" : "고치기"}
          </button>
        </section>
      )}
      {p.state === "DRAFT" && missing.length === 0 && !fixOpen && (
        <button type="button" onClick={() => { setFixOpen(true); setFixTick((t) => t + 1); }} aria-label="초안 값 고치기" data-testid="btn-fix-open" className={`${BTN_LINE} w-fit`}>
          초안 값 고치기
        </button>
      )}
      {p.state === "DRAFT" && fixOpen && (
        <section ref={fixRef} aria-label="초안 고치기" data-testid="fix-form" className="space-y-3 rounded-[14px] border border-border bg-card p-3">
          <p className="text-sm text-muted-foreground">고치면 판 번호가 바뀌어 이미 받은 확인 코드는 쓸 수 없습니다 · 승인 때 새 코드를 받습니다. 초안일 때만 고칠 수 있습니다.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {!isAdopt && (
              <>
                <Field label="예산 (달러)"><input inputMode="decimal" value={fx.budget} onChange={(e) => setFx({ ...fx, budget: e.target.value })} aria-label="고칠 예산" data-testid="fx-budget" className={INPUT} /></Field>
                <Field label="매수 감시가 (달러)"><input inputMode="decimal" value={fx.watch} onChange={(e) => setFx({ ...fx, watch: e.target.value })} aria-label="고칠 매수 감시가" data-testid="fx-watch" className={INPUT} /></Field>
                <Field label="매수 주문가 (달러)"><input inputMode="decimal" value={fx.order} onChange={(e) => setFx({ ...fx, order: e.target.value })} aria-label="고칠 매수 주문가" data-testid="fx-order" className={INPUT} /></Field>
              </>
            )}
            <Field label="수량 (주)" hint={isAdopt ? undefined : "예산과 매수 주문가가 있으면 서버가 수량을 다시 정합니다."}>
              <input inputMode="numeric" value={fx.qty} onChange={(e) => setFx({ ...fx, qty: e.target.value })} aria-label="고칠 수량" data-testid="fx-qty" className={INPUT} />
            </Field>
            {!isAdopt && !kr && (
              <div className="space-y-2 sm:col-span-2" data-testid="fx-window">
                <Field label="진입 창 끝 (한국 시각 · 꼭 넣어 주십시오)" hint="저장하면 매수 마감도 같은 시각으로 함께 저장됩니다(매수 마감이 비었거나 이 시각보다 늦을 때만 · 더 이르면 그대로). 이 시각이 지나면 실행기가 아직 안 산 매수 주문을 취소합니다.">
                  <input type="datetime-local" value={fx.win} onChange={(e) => setFx({ ...fx, win: e.target.value })} aria-label="고칠 진입 창 끝" data-testid="fx-window-end" className={INPUT} />
                </Field>
                <p className="rounded-lg border border-warn/40 bg-warn/5 px-3 py-2 text-sm font-bold text-warn" data-testid="fx-window-warn">
                  주의 · 이 칸이 비어 있으면 매수 주문이 7일 뒤 만료되어 위 경고가 계속 보입니다.
                </p>
                <button type="button" onClick={() => setFx({ ...fx, win: sevenDaysLaterKst() })} aria-label="진입 창 끝을 7일 뒤로 넣기" data-testid="fx-window-7d" className={BTN_LINE}>7일 뒤로 넣기</button>
              </div>
            )}
            {isAdopt && (
              <Field label="평균 단가 (달러)"><input inputMode="decimal" value={fx.avg} onChange={(e) => setFx({ ...fx, avg: e.target.value })} aria-label="고칠 평균 단가" data-testid="fx-avg" className={INPUT} /></Field>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={saveFix} aria-label="고친 값 저장" data-testid="btn-fix-save" className={BTN_PRIMARY}>고친 값 저장</button>
            <button type="button" onClick={() => setFixOpen(false)} aria-label="고치기 닫기" data-testid="btn-fix-cancel" className={BTN_LINE}>닫기</button>
          </div>
        </section>
      )}

      <Progress plan={p} />

      <UnknownOrdersPanel planId={id} count={d.unknown_orders ?? 0} isPaper={isPaper} guard={guarded} onChanged={refresh} />

      {msg && <Notice testid="detail-msg">{msg}</Notice>}
      {d.cancel_request && (
        <Notice tone={d.cancel_request.status === "failed" || cancelPendingLate(d.cancel_request) ? "warn" : "plain"} testid="cancel-request">
          {d.cancel_request.status === "pending" && !cancelPendingLate(d.cancel_request) && "빼기 요청을 실행기가 확인하는 중입니다. 걸린 매수 주문이 없는 것을 확인한 뒤에만 뺍니다."}
          {d.cancel_request.status === "pending" && cancelPendingLate(d.cancel_request) && "실행기 확인이 늦습니다. 요청은 남아 있고 실행기가 돌아오면 확인합니다. 빼지 못하면 계획은 그대로 진행합니다. 멈추려면 정지를 쓰십시오."}
          {d.cancel_request.status === "failed" && `빼지 못했습니다 · ${d.cancel_request.result ?? "까닭을 남기지 못했습니다"}`}
          {d.cancel_request.status === "done" && "빼기 요청을 처리했습니다."}
        </Notice>
      )}
      {p.state === "ADOPT_PENDING" && (
        <section className="space-y-2" aria-label="인수 대기">
          <AdoptNotice />
          <AdoptList adopt={adopt} />
        </section>
      )}
      {p.state === "DRAFT" && !isPaper && showNoLiveWarn && <Notice testid="no-live-warn">{noLiveWarn}</Notice>}

      <section aria-label="계획 값" className="rounded-[14px] border border-border bg-card px-3">
        <dl>
          <Row k="수량" v={qtyText(qty)} testid="val-qty" />
          <Row k="예산" v={usd(p.params.budget_usd)} testid="val-budget" />
          <Row k="매수 감시가 / 주문가" v={`${usd(p.params.buy_watch, 4)} / ${usd(p.params.buy_order, 4)}`} testid="val-buy" />
          <Row k="1차 익절 감시가 / 주문가" v={`${usd(p.params.tp1_watch, 4)} / ${usd(p.params.tp1_order, 4)}`} testid="val-tp1" />
          <Row k="손절" v={lad.text.replace("손절: ", "")} testid="val-ladder" />
          <Row k="평균 단가" v={usd(p.avg_price, 4)} testid="val-avg" />
          <Row k="고점" v={usd(p.peak_price, 4)} testid="val-peak" />
          {!noAnnounce && <Row k="결과 발표 시각" v={kst(p.params.announce_at as string | null)} testid="val-announce" />}
          <Row k="매수 마감 · 진입 창 끝" v={`${kst(p.params.entry_close_at as string | null)} · ${noWindow ? "없음 (7일 뒤 만료)" : kst(p.params.entry_window_end as string | null)}`} testid="val-close" />
          {!noAnnounce && <Row k="시간 손절 단계" v={TIMESTOP_LABEL[p.timestop_stage] ?? "알 수 없음"} testid="val-timestop" />}
          <Row k="승인한 사람" v={p.approved_by ?? "아직 승인 전"} testid="val-approver" />
        </dl>
        <p className="pb-2 text-xs text-muted-foreground" data-testid="val-note">{PRICE_NOTE}</p>
      </section>

      <section aria-label="시세 기준 값" className="rounded-[14px] border border-border bg-card px-3">
        <dl>
          <Row k="현재가" v={live?.price != null ? `${usd(live.price, 4)} · ${kstNow(live.price_at)}` : p.state === "DRAFT" ? "승인 전이라 실행기가 아직 시세를 읽지 않습니다" : "확인 못 함"} testid="val-price" />
          <Row
            k="계획 평가 손익 (추정 · 보장 아님)"
            v={pnl ? `${pnl.usd > 0 ? "+" : ""}${usd(pnl.usd)} · ${pct(pnl.pct)}` : "확인 못 함"}
            testid="val-pnl"
            tone={upDownText(pnl ? pnl.usd : null)}
          />
          <Row k="주문 시간대가 바뀌는 다음 시각 (정규장 · 장 전 · 장 후 · 한국 시각)" v={kstNow(live?.next_swap_at)} testid="val-next-switch" />
          <Row k="1차 익절까지 %" v={live?.tp1_gap_pct != null ? pct(live.tp1_gap_pct) : "확인 못 함"} testid="val-to-tp1" />
          <Row k="1차 익절 방식" v={live?.tp1_mode ? TP1_MODE_LABEL[live.tp1_mode] ?? "알 수 없음" : "아직 정해지지 않음"} testid="val-tp1-mode" />
          {live?.trailing && (
            <Row k="고점 · 따라 올린 손절 감시가" v={`${usd(live.trailing.peak, 4)} · ${usd(live.trailing.stop, 4)}`} testid="val-trailing" />
          )}
          <Row
            k="계획 보유 / 계좌 보유 / 계획 밖 보유"
            v={`${shares(live?.plan_qty)} / ${live?.account_qty != null ? shares(live.account_qty) : "확인 못 함"} / ${live?.outside_qty != null ? shares(live.outside_qty) : "확인 못 함"}`}
            testid="val-holdings"
          />
        </dl>
        <p className="pb-2 text-xs text-muted-foreground">
          값은 규칙 계산이며 추정 · 보장 아님. 현재가와 계좌 보유는 실행기가 마지막으로 남긴 값입니다 (계좌 보유 확인 {kstNow(live?.account_qty_at)}).
        </p>
      </section>

      <section aria-label="다리 비교" className="space-y-2">
        <h3 className="text-base font-bold">걸려 있어야 할 주문과 토스에 실제 걸린 주문</h3>
        {(legMismatch || invBad) && (
          <Notice tone="warn" testid="leg-mismatch">
            {legMismatch ? "불일치: 두 목록이 다릅니다. " : ""}
            {invBad ? `수량 점검 ${d.invariant.status === "shortage" ? "부족" : d.invariant.status === "excess" ? "초과" : "이상"}: 손절 합계 ${shares(d.invariant.sl_sum)} · 목표 ${shares(d.invariant.target)}` : ""}
          </Notice>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          <div className={`rounded-[14px] border bg-card p-3 ${legMismatch || invBad ? "border-warn/60" : "border-border"}`}>
            <h4 className="mb-1 text-sm font-semibold">지금 걸려 있어야 할 주문 (계획 기준)</h4>
            <LegTable testid="legs-expected" label="걸려 있어야 할 다리" legs={expectedLegs.map((l) => ({ key: String(l.id), role: l.role, qty: l.qty, watch: l.watch, order: l.order, extra: l.tag || undefined }))} />
          </div>
          <div className={`rounded-[14px] border bg-card p-3 ${legMismatch ? "border-warn/60" : "border-border"}`}>
            <h4 className="mb-1 text-sm font-semibold">토스에 실제 걸린 주문</h4>
            {actual === null ? (
              <p data-testid="legs-actual-unknown" className="text-sm text-muted-foreground">확인 못 함 · 실행기가 토스에서 읽은 값이 아직 없습니다.</p>
            ) : (
              <>
                <LegTable testid="legs-actual" label="토스에 실제 걸린 다리" legs={actual.map((l, i) => ({ key: l.toss_id ?? String(i), role: l.role ?? "", qty: l.qty, watch: l.watch, order: l.order }))} />
                <p data-testid="legs-actual-at" className="mt-1 text-xs text-muted-foreground">마지막 확인 {kstNow(d.actual_at)}</p>
              </>
            )}
          </div>
        </div>
        <details className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
          <summary className="min-h-[32px] cursor-pointer font-semibold" aria-label="모든 다리 기록 펼치기">모든 걸린 주문 기록 {d.legs.length}건</summary>
          <ul data-testid="legs-all" className="mt-2 space-y-1 tabular-nums">
            {d.legs.map((l) => (
              <li key={l.id}>
                {ROLE_LABEL[l.role] ?? "기타"} {l.seq} · {shares(l.qty)} · 감시 {usd(l.watch, 4)} · 주문 {usd(l.order, 4)} · {LEG_STATUS_LABEL[l.status] ?? "기타 상태"}
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-label="버튼" className="space-y-2">
        <div className="flex flex-wrap gap-2" data-testid="plan-actions">
          {p.state === "DRAFT" && (
            <button type="button" onClick={() => setDlg("approve")} disabled={locked} aria-disabled={locked} aria-label={isAdopt ? "보유 인수 승인" : "계획 승인"} data-testid="btn-approve" className={BTN_PRIMARY}>
              {isAdopt ? `${ADOPT_NAME} 승인` : "계획 승인"}
            </button>
          )}
          {p.state === "DRAFT" && (
            <button type="button" onClick={() => { setFixOpen((v) => !v); setFixTick((t) => t + 1); }} aria-label="초안 값 고치기 (승인 단추 옆)" aria-expanded={fixOpen} data-testid="btn-fix-near-approve" className={BTN_LINE}>
              {fixOpen ? "고치기 닫기" : "고치기"}
            </button>
          )}
          {p.state === "DRAFT" && locked && (
            <p data-testid="approve-locked" className="w-full text-sm text-warn">빠진 값({missing.map((m) => m.label).join(" · ")})을 채운 뒤 승인할 수 있습니다 · 위 「고치기」</p>
          )}
          {p.state === "DRAFT" && !isPaper && liveOff && (
            <Link href="/admin/settings" aria-label="실거래 켜러 가기 (관리자 설정으로 이동)" data-testid="link-live-settings" className={BTN_LINE}>
              주문 안 나감 · 켜러 가기
            </Link>
          )}
          {p.state === "HALTED" && (
            <>
              <button
                type="button" onClick={() => setDlg("resume")} disabled={unknownN > 0} aria-disabled={unknownN > 0}
                aria-label="정지 풀고 재개" data-testid="btn-resume" className={BTN_PRIMARY}
              >
                정지 풀고 재개
              </button>
              {unknownN > 0 && <p data-testid="resume-blocked" className="w-full text-sm text-warn">결과 모르는 주문을 먼저 확정해 주십시오</p>}
            </>
          )}
          {p.state === "ADOPT_PENDING" && (
            <button type="button" onClick={() => setDlg("adopt-cancel")} aria-label="인수 취소" data-testid="btn-adopt-cancel" className={BTN_LINE}>
              인수 취소
            </button>
          )}
          {POSITION_STATES.includes(p.state) && p.timestop_stage !== "stopped" && (
            <button type="button" onClick={() => setDlg("timestop")} aria-label="시간 손절 중지" data-testid="btn-timestop-stop" className={BTN_LINE}>
              시간 손절 중지
            </button>
          )}
          {stopVisible && (
            <button type="button" onClick={() => setDlg("stop")} aria-label={p.state === "ADOPT_PENDING" ? "인수 취소로 정지" : "이 계획 정지"} data-testid="btn-stop" className={BTN_WARN}>
              {p.state === "ADOPT_PENDING" ? "정지 (인수 취소)" : "이 계획 정지"}
            </button>
          )}
          {removeVisible && (
            <button type="button" onClick={removeFromList} disabled={removeBusy} aria-label="목록에서 빼기" data-testid="btn-remove" className={BTN_LINE}>
              {removeBusy ? "요청 중" : "목록에서 빼기"}
            </button>
          )}
          {!terminal && p.state !== "DRAFT" && (
            <button type="button" onClick={resync} disabled={resyncBusy} aria-label="토스와 다시 맞추기" data-testid="btn-resync" className={BTN_LINE}>
              {resyncBusy ? "요청 중" : "토스와 다시 맞추기"}
            </button>
          )}
        </div>
        {editErr && <Notice tone="warn" testid="edit-error">{editErr}</Notice>}
        <p className="text-xs text-muted-foreground">실거래 · 모의 스위치와 비상 정지는 이 화면에서 바꾸지 않습니다. 관리자 설정의 「계획 실행기」 칸에서 바꿉니다.</p>
        {removeVisible && (
          <p data-testid="remove-note" className="text-xs text-muted-foreground">
            「목록에서 빼기」 를 누르면 이 계획을 끝내고 「끝난 계획」으로 옮깁니다. 되돌릴 수 없습니다.
            {p.state === "APPROVED" && " 실행기가 걸린 매수 주문이 없는 것을 확인한 뒤에만 빼고, 주문이 남아 있으면 빼지 않습니다."}
          </p>
        )}
        {stopVisible && (
          <p data-testid="stop-note" className="text-xs text-muted-foreground">「이 계획 정지」 는 새 등록과 매수를 멈추고 대기 중인 매수를 취소합니다. 걸린 매도 주문은 지우지 않습니다.</p>
        )}
      </section>

      <section aria-label="이벤트 기록" className="space-y-2">
        <h3 className="text-base font-bold">이벤트 기록 <span className="text-sm font-normal tabular-nums text-muted-foreground">{d.events.length}건</span></h3>
        {d.events.length === 0 ? (
          <Notice>아직 기록이 없습니다.</Notice>
        ) : (
          <ul data-testid="plan-events" className="divide-y divide-border rounded-[14px] border border-border bg-card">
            {d.events.map((e, i) => (
              <li key={`${e.ts}-${i}`} className="px-3 py-2 text-sm">
                <span className="tabular-nums text-muted-foreground">{kst(e.ts)}</span>
                {(() => {
                  const v = eventView(e.kind, e.detail);
                  return (
                    <>
                      <span className="ml-2 text-xs text-muted-foreground">{v.label}</span>
                      <p className="break-words">{v.text}</p>
                      {v.raw && (
                        <details className="text-xs text-muted-foreground">
                          <summary className="cursor-pointer" aria-label="이 기록의 원문 펼치기">자세히</summary>
                          <p className="break-all tabular-nums">{v.raw}</p>
                        </details>
                      )}
                    </>
                  );
                })()}
              </li>
            ))}
          </ul>
        )}
      </section>

      <CodeDialog
        testid="dlg-approve"
        open={dlg === "approve"}
        onClose={() => setDlg(null)}
        title={isAdopt ? `${ADOPT_NAME} 승인` : "계획 승인"}
        requireCode={!isPaper}
        requestCode={() => plansApi.confirmChallenge(challengeAction, id)}
        renderValues={(v) => <ValuesList values={v} />}
        confirmLabel={isAdopt ? "인수 승인하기" : "승인하기"}
        extraReady={approveReady}
        onConfirm={doApprove}
      >
        {isPaper && <ValuesList values={d.approval_values} />}
        {!isPaper && showNoLiveWarn && <Notice testid="dlg-approve-note">{noLiveWarn}</Notice>}
        <Field label={`종목 이름을 직접 입력하십시오 (${p.symbol})`}>
          <input value={tickerIn} onChange={(e) => setTickerIn(e.target.value)} aria-label="승인할 종목 이름 직접 입력" data-testid="in-approve-ticker" className={INPUT} autoComplete="off" />
        </Field>
        <Field label="판단 기록 1 · 이 계획을 세운 근거">
          <input value={thesis} onChange={(e) => setThesis(e.target.value)} aria-label="판단 기록 근거" data-testid="in-approve-thesis" className={INPUT} />
        </Field>
        <Field label="판단 기록 2 · 이 가격(달러)에 닿으면 계획이 틀린 것">
          <input inputMode="decimal" value={invalid} onChange={(e) => setInvalid(e.target.value)} aria-label="판단 기록 무효 가격" data-testid="in-approve-invalid" className={INPUT} />
        </Field>
        <Field label="판단 기록 3 · 목표 가격(달러 · 비워도 됨)">
          <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="판단 기록 목표 가격" data-testid="in-approve-target" className={INPUT} />
        </Field>
        {isPaper && (
          <Field label="승인 주체">
            <select value={approver} onChange={(e) => setApprover(e.target.value)} aria-label="승인 주체" data-testid="in-approver" className={INPUT}>
              <option value="대표">대표</option>
              <option value="Aside(대표 지시)">Aside(대표 지시)</option>
            </select>
          </Field>
        )}
      </CodeDialog>

      <CodeDialog
        testid="dlg-resume"
        open={dlg === "resume"}
        onClose={() => setDlg(null)}
        title="정지 풀고 재개"
        requireCode={!isPaper}
        requestCode={() => plansApi.confirmChallenge("resume", id)}
        renderValues={(v) => <ValuesList values={v} />}
        confirmLabel="재개하기"
        onConfirm={async (c) => {
          await guarded(async () => {
            await plansApi.resume(id, c);
            setMsg("재개를 요청했습니다. 실행기가 토스와 맞춘 뒤 수량 점검을 통과하면 이어 갑니다.");
            await refresh();
          });
        }}
      >
        <Notice>재개 요청은 실행기가 처리합니다. 정지된 사이에도 손절 주문 다시 걸기는 계속됩니다.</Notice>
      </CodeDialog>

      <CodeDialog
        testid="dlg-stop"
        open={dlg === "stop"}
        onClose={() => setDlg(null)}
        title={p.state === "ADOPT_PENDING" ? "인수 취소" : "이 계획 정지"}
        requireCode={false}
        confirmLabel={p.state === "ADOPT_PENDING" ? "인수 취소하기" : "정지하기"}
        onConfirm={async () => {
          await guarded(async () => {
            await plansApi.stop(id);
            setMsg(p.state === "ADOPT_PENDING"
              ? "인수를 취소했습니다. 앱에서 건 조건주문은 건드리지 않았습니다."
              : "계획을 정지했습니다. 대기 중인 매수 취소는 실행기가 처리합니다. 매도 주문은 지우지 않았습니다.");
            await refresh();
          });
        }}
      >
        {p.state === "ADOPT_PENDING" ? (
          <p className="text-sm">인수를 취소합니다. 인수 대기가 끝나고 계획이 취소됨으로 바뀝니다. 앱에서 건 조건주문은 이 화면에서 건드리지 않습니다.</p>
        ) : (
          <p className="text-sm">새 등록과 매수를 멈추고 대기 중인 매수를 취소합니다. 걸린 매도 주문은 지우지 않습니다.</p>
        )}
      </CodeDialog>

      <CodeDialog
        testid="dlg-adopt-cancel"
        open={dlg === "adopt-cancel"}
        onClose={() => setDlg(null)}
        title="인수 취소"
        requireCode={false}
        confirmLabel="인수 취소하기"
        onConfirm={async () => {
          await guarded(async () => {
            await plansApi.adoptCancel(id);
            setMsg("인수 취소를 요청했습니다.");
            await refresh();
          });
        }}
      >
        <p className="text-sm">인수 대기를 끝냅니다. 앱에서 건 조건주문은 이 화면에서 건드리지 않습니다.</p>
      </CodeDialog>

      <CodeDialog
        testid="dlg-timestop"
        open={dlg === "timestop"}
        onClose={() => setDlg(null)}
        title="시간 손절 중지"
        requireCode={false}
        confirmLabel="시간 손절 중지하기"
        onConfirm={async () => {
          await guarded(async () => {
            await plansApi.timestopStop(id);
            setMsg("시간 손절 중지를 요청했습니다.");
            await refresh();
          });
        }}
      >
        <p className="text-sm">이 계획의 시간 손절 단계를 더 진행하지 않도록 실행기에 요청합니다.</p>
      </CodeDialog>
    </div>
  );
}
