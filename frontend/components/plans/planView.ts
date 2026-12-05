// 1116-01 계획 화면 쉽게 만들기 · 화면 공용 규칙 (서버 값을 그대로 읽어 글로 바꾼다. 새로 계산해 서버로 보내는 값은 없다.)
import { HEARTBEAT_STALE_SEC, heartbeatText, isKrSymbol, num, shares, usd } from "@/lib/plans";
import type { ExecutorStatus, Plan, PlanParams } from "@/lib/plans";

/** 화면에서 보이는 글자만 바꾼 이름 (F) · 서버 기록 코드 · data-testid · aria-label 구조는 그대로 */
export const ADOPT_NAME = "이미 산 종목 맡기기";
export const KILL_NAME = "비상 정지";
/** 정규장 밖 비상 손절(−15% 걸린 주문)은 「비상 정지」와 다른 것이다 */
export const TAG_NAME: Record<string, string> = { regular: "정규장", emergency: "정규장 밖 비상 손절", pre: "장 시작 전", after: "장 마감 뒤" };

export const KILL_TEXT = (k: { active: boolean; sell_allowed: boolean }): string =>
  k.active ? (k.sell_allowed ? "작동 중 · 새 주문 멈춤" : "작동 중 · 매도도 멈춤") : "꺼짐";

/** 손절 줄 · 계획에 손절 폭(ladder_pcts)이 있으면 그 값, 없을 때만 기본 규칙. 기준은 평균 매수가이고 체결 전 달러 값은 계산하지 않는다. */
export function ladderLine(params: PlanParams | undefined): { text: string; isDefault: boolean } {
  const raw = params?.ladder_pcts;
  const nums = Array.isArray(raw) ? raw.map((x) => num(x)).filter((x): x is number => x !== null && x > 0) : [];
  if (nums.length > 0) {
    const t = nums.map((x) => `−${(x * 100).toFixed(1).replace(/\.0$/, "")}%`).join(" · ");
    return { text: `손절: 평균 매수가 기준 ${t}`, isDefault: false };
  }
  return { text: "손절: 평균 매수가 기준 −3 · −5 · −7% (기본 규칙)", isDefault: true };
}

export const PRICE_NOTE = "값은 규칙으로 계산한 것이며 추정 · 보장 아님. 손절 값은 체결된 평균 매수가가 정해진 뒤에 정해집니다.";

/** C · 승인 전에 채워져야 하는 값 · 이미 산 종목 맡기기 계획은 수량 · 평균 단가 */
export interface Missing { key: string; label: string }
export function missingValues(p: Plan): Missing[] {
  const out: Missing[] = [];
  if (p.source === "adopt") {
    const a = p.params.adopt;
    const q = num(a?.qty ?? p.params.qty ?? p.qty);
    if (q === null || q <= 0) out.push({ key: "qty", label: "수량" });
    const avg = num(a?.avg_price ?? p.avg_price);
    if (avg === null || avg <= 0) out.push({ key: "avg_price", label: "평균 단가" });
    return out;
  }
  const q = num(p.qty ?? p.params.qty);
  if (q === null || q <= 0) out.push({ key: "qty", label: "수량" });
  const w = num(p.params.buy_watch);
  if (w === null || w <= 0) out.push({ key: "buy_watch", label: "매수 감시가" });
  const o = num(p.params.buy_order);
  if (o === null || o <= 0) out.push({ key: "buy_order", label: "매수 주문가" });
  return out;
}

/** 1205-02 · 이 한 줄은 이 계획이 아니라 실행기 전체 상태다 (「주문 나감」이 이 계획의 주문으로 읽힌다는 지적) */
export const ORDER_HEAD = "실행기 상태 (모든 계획 공통)";

/** A · 「주문 가능 / 불가」 한 줄 (실행기 전체 상태) */
export interface OrderLine { state: "go" | "stop" | "unknown"; head: string; reasons: string[]; note: string | null }
export function orderLine(st: ExecutorStatus | undefined, failed: boolean): OrderLine {
  if (failed || !st) return { state: "unknown", head: "확인 못 함", reasons: ["실행기 상태를 읽지 못했습니다"], note: null };
  const reasons: string[] = [];
  if (!st.switches.live) reasons.push("실거래 주문이 꺼져 있습니다");
  if (st.kill_switch.active) reasons.push(`${KILL_NAME}가 작동 중입니다 · ${st.kill_switch.sell_allowed ? "새 주문 멈춤" : "매도도 멈춤"}`);
  const stale = st.heartbeat_age_sec === null || st.heartbeat_age_sec > HEARTBEAT_STALE_SEC;
  if (stale) reasons.push(`실행기 응답이 끊겼습니다 (마지막 응답 ${heartbeatText(st.heartbeat_age_sec)})`);
  const toss = st.toss?.status;
  if (toss === "error") reasons.push("토스 연결 오류입니다");
  const note = toss === "ok" || toss === "error" ? null : "토스 연결 상태는 확인 못 함";
  if (reasons.length > 0) return { state: "stop", head: `${ORDER_HEAD} · 주문 불가`, reasons, note };
  return { state: "go", head: `${ORDER_HEAD} · 주문 가능`, reasons: ["실거래 켜짐 · 비상 정지 꺼짐 · 실행기 응답 정상"], note };
}

// ───────── 1205-02 계획 화면 고도화 · 공용 조각 ─────────

/** 승인 전 한 줄 · 뜻이 어려운 영어 약어를 쉬운 말로 (서버가 준 문장 속 TP1 만 바꾼다) */
export function easyText(s: string | null | undefined): string {
  return (s ?? "").replace(/\(TP1\)/g, "").replace(/TP1/g, "1차 익절").replace(/\s{2,}/g, " ").replace(/\s+([을를이가은는도])/g, "$1");
}

export const NOTE_MAX = 200;

/** 7일 뒤 한국 시각(분까지) · datetime-local 칸 값 모양 (브라우저 시간대와 상관없이 한국 시각) */
export function sevenDaysLaterKst(now: number = Date.now()): string {
  return new Date(now + 7 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 16);
}

/** 자동(바이오) 초안인가 · 바이오 자료(레이더 · 8-K · 임상)가 하나라도 있는가 */
export function hasBioData(plan: Plan, why: { radar?: unknown; eight_k?: unknown; trial?: unknown } | null | undefined): boolean {
  return plan.source === "draft" || !!(why && (why.radar || why.eight_k || why.trial));
}

export const SOURCE_CHIP: Record<string, string> = { manual: "직접 만듦", draft: "자동(바이오)", adopt: "이미 산 종목 맡기기" };

/** 매수 전 단계 (초안 · 승인됨 · 매수 대기 · 매수 다시 대기) · 이 단계에서만 진입 창 · 매수 마감 경고를 보인다 */
export const PRE_BUY_STATES = ["DRAFT", "APPROVED", "ENTRY_ARMED", "ENTRY_RETRY"];

function emptyVal(v: unknown): boolean {
  return v === null || v === undefined || v === "";
}

/** 진입 창 끝이 없는 매수 전 일반 계획 (국내 보관 초안 · 맡기기 계획은 해당 없음) */
export function noEntryWindow(p: Plan): boolean {
  if (p.source === "adopt" || isKrSymbol(p.symbol) || !PRE_BUY_STATES.includes(p.state)) return false;
  return emptyVal(p.params.entry_window_end);
}

/** 진입 창 끝은 있는데 매수 마감이 없는 매수 전 계획 · 실행기는 「매수 대기」에서 매수 마감 시각만 보고 매수를 취소한다 */
export function noEntryClose(p: Plan): boolean {
  if (p.source === "adopt" || isKrSymbol(p.symbol) || !PRE_BUY_STATES.includes(p.state)) return false;
  if (emptyVal(p.params.entry_window_end)) return false;
  if (emptyVal(p.params.entry_close_at)) return true;
  return closeAfterWindow(p.params.entry_close_at, p.params.entry_window_end);
}

/** 매수 마감이 진입 창 끝보다 늦은가 (시간대 포함 문자열 비교 · 읽지 못하면 false) */
export function closeAfterWindow(close: unknown, windowEnd: unknown): boolean {
  const c = Date.parse(String(close ?? ""));
  const w = Date.parse(String(windowEnd ?? ""));
  return Number.isFinite(c) && Number.isFinite(w) && c > w;
}

export const NO_CLOSE_WARN = "매수 마감이 없거나 진입 창 끝보다 늦습니다 · 진입 창 끝이 지나도 매수 대기 주문은 매수 마감 시각까지(없으면 7일 뒤까지) 취소되지 않습니다.";

/** 단계에 맞는 안내 (초안 · 승인됨은 고치기 · 목록에서 빼기 / 매수 대기는 이 계획 정지) */
export function windowWarnAction(state: string): string {
  if (state === "DRAFT") return " 아래 「고치기」에서 진입 창 끝을 넣어 주십시오(매수 마감은 같은 시각으로 함께 저장됩니다).";
  if (state === "APPROVED") return " 승인 뒤에는 값을 고칠 수 없습니다. 「목록에서 빼기」 또는 「이 계획 정지」로 끝낼 수 있습니다.";
  return " 값을 고칠 수 없습니다. 「이 계획 정지」로 멈출 수 있습니다.";
}
export const NO_WINDOW_WARN = "진입 창 없음 · 매수 주문은 7일 뒤 만료되고, 계획은 매수 대기로 남습니다.";

/** 승인 전 한 줄 요약 · 값이 비면 채워야 한다는 말 */
export function planSummary(p: Plan): string {
  const sym = p.symbol;
  if (isKrSymbol(sym)) return `${sym} · 국내 종목 보관 초안 · 계획 실행기는 지금 미국 종목만 주문하므로 승인할 수 없습니다.`;
  if (p.source === "adopt") {
    const a = p.params.adopt;
    const q = num(a?.qty ?? p.params.qty ?? p.qty);
    const avg = num(a?.avg_price ?? p.avg_price);
    if (q === null || q <= 0 || avg === null || avg <= 0) return `${sym} · 이미 산 종목 맡기기 · 수량과 평균 단가를 넣어야 승인할 수 있습니다.`;
    return `${sym} · 이미 산 종목 ${shares(q)} (평균 단가 ${usd(avg, 4)}) 맡기기 · ${ladderLine(p.params).text.replace("손절: ", "손절은 ")}`;
  }
  const missing = missingValues(p);
  const parts: string[] = [sym];
  const w = num(p.params.buy_watch);
  const o = num(p.params.buy_order);
  if (w !== null && w > 0) parts.push(`매수 감시가 ${usd(w, 4)}`);
  if (o !== null && o > 0) parts.push(`매수 주문가 ${usd(o, 4)}`);
  const b = num(p.params.budget_usd);
  if (b !== null && b > 0) parts.push(`예산 ${usd(b)}`);
  const q = num(p.qty ?? p.params.qty);
  if (q !== null && q > 0) parts.push(shares(q));
  parts.push(ladderLine(p.params).text.replace("손절: ", "손절은 "));
  const t1 = num(p.params.tp1_watch);
  parts.push(t1 !== null && t1 > 0 ? `1차 익절 감시가 ${usd(t1, 4)}` : "1차 익절 주문 없음");
  if (!p.params.announce_at) parts.push("시간 손절 없음");
  if (p.state === "DRAFT") parts.push("승인 전이라 주문 없음");
  const line = parts.join(" · ");
  return missing.length > 0 && p.state === "DRAFT" ? `${line} · 값을 넣어야 승인할 수 있습니다 (${missing.map((m) => m.label).join(" · ")}).` : line;
}

/** 목록 위 띠 · 값이 채워진 초안과 값 빠진 초안 수 */
export function draftCounts(plans: Plan[]): { filled: number; missing: number } {
  let filled = 0;
  let missing = 0;
  for (const p of plans) {
    if (p.state !== "DRAFT") continue;
    if (missingValues(p).length > 0) missing += 1;
    else filled += 1;
  }
  return { filled, missing };
}

/** 끝난 계획 줄 · 끝난 까닭과 시각 */
export function endedLine(p: { ended?: { reason: string | null; at: string | null } | null; halted_reason?: string | null; updated_at?: string | null }, fmt: (iso: string | null | undefined) => string): string {
  const e = p.ended;
  const reason = e?.reason && /[가-힣]/.test(e.reason) ? e.reason : p.halted_reason && /[가-힣]/.test(p.halted_reason) ? p.halted_reason : null;
  const at = fmt(e?.at ?? p.updated_at ?? null);
  return `끝난 까닭: ${reason ?? "기록된 까닭 없음"} · 끝난 시각 ${at}`;
}

/** 서버가 저장한 진입 창 끝(시간대 포함 문자열) → datetime-local 칸 값 (한국 시각 · 분까지) */
export function toKstInput(v: unknown): string {
  if (typeof v !== "string" || !v) return "";
  if (/\+09:00$/.test(v)) return v.slice(0, 16);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16);
}
