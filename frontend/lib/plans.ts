import type { ThemeRank, TrialDisplay } from "@/lib/biotech-display";
// 1116-01 계획 실행기 화면 · 서버 계약: backend/api/routes/plans.py (응답 모양의 진리)
// 화면 서버는 토스를 부르지 않는다. 쿠키 전용 동작(승인 · 인수 · 재개 · 스위치)은 같은 주소의 로그인 쿠키로만 된다.
// 화면에 예시로 쓰는 종목 · 금액은 가짜 값(TESTA)뿐이다. 실제 종목 · 금액 · 계좌 값은 쓰지 않는다.

import { fmtKstDateTime } from "@/lib/time";

const BASE = "/api/v1/plans";

export type PlanMode = "live" | "test" | "paper";

export interface PlanParams {
  budget_usd?: number | string | null;
  buy_watch?: number | string | null;
  buy_order?: number | string | null;
  qty?: number | string | null;
  tp1_watch?: number | string | null;
  tp1_order?: number | string | null;
  ladder_pcts?: (number | string)[] | null;
  announce_at?: string | null;
  entry_close_at?: string | null;
  entry_window_end?: string | null;
  adopt?: { qty?: number | string; avg_price?: number | string; trailing?: boolean; peak?: number | string } | null;
  /** 1205-02 · 「이 계획을 만드는 까닭」 메모 (200자까지 · 표시 전용 · 승인 값 · 내용 확인값에 들어가지 않음) */
  note?: string | null;
  [k: string]: unknown;
}

/** 서버가 응답에만 붙이는 「언제」 칸 (backend/execution/plan/when.py) · 화면은 날짜를 계산하지 않고 이 값만 읽는다. 날짜는 한국 날짜(KST) 문자열 YYYY-MM-DD. */
export type WhenKind = "confirmed" | "estimated" | "unknown" | "manual" | "edited";
export type WhenStepKey = "window_open" | "entry_close" | "announce" | "timestop";
export interface PlanWhen {
  today: string;
  steps: { key: WhenStepKey; at: string | null; date: string | null; passed: boolean }[];
  window_open_date: string | null;
  entry_close_date: string | null;
  announce_date: string | null;
  announce_at: string | null;
  d_day: number | null;
  timestop_from_date: string | null;
  catalyst_kind: WhenKind;
  catalyst_confirmed: boolean | null;
  basis: string;
  basis_stale: boolean;
  window_text: string | null;
  warnings: string[];
  timestop_applies: { applies: boolean | null; text: string };
  tz: string;
  estimate: boolean;
}

export interface Plan {
  id: number;
  mode: PlanMode;
  source: "manual" | "adopt" | "draft";
  symbol: string;
  name?: string | null;
  state: string;
  revision: number;
  halted_reason: string | null;
  approved_by: string | null;
  avg_price: number | null;
  peak_price: number | null;
  timestop_stage: string;
  params: PlanParams;
  when?: PlanWhen | null;
  created_at: string | null;
  updated_at: string | null;
  approved_at?: string | null;
  qty?: number | string | null;
}

/** 1125-02 · 서버가 응답에만 붙이는 「오른 까닭」 표시 값 (backend/execution/plan/why.py) · 주문 · 승인 값에 쓰이지 않는다. 자료가 없으면 null. */
export interface WhyBrief { rank: number | null; total: number; asof: string | null; pcd: string | null }
export interface WhyFactor { key: string; label: string; value: number | null; meaning: string }
export interface WhyEightK {
  date: string; items: string; items_text: string; direction: "positive" | "mixed" | "negative" | null; direction_ko: string | null;
  quote: string | null; keywords: string[]; accession: string | null; url: string; has_body_tag: boolean;
  decision: { clinical: boolean; direction: string | null; direction_ko: string | null } | null;
}
export interface WhyTrial { nct_id: string; phase: string; phase_ko: string; pcd: string; days_to: number | null; url: string; note: string }
export interface WhyRisk { key: string; label: string; value: string; tone: "ok" | "mid" | "bad" | "none"; note: string; url?: string | null }
/** 레이더 카드와 같은 재료 · 서버 helper 결과를 그대로 싣는다 (표시 전용) */
export interface WhyCompany { name: string; mcap_bucket: string; mcap_asof: string; mcap_shares_asof: string }
export interface WhyMention { stage: string; baseline_n: number | null; st_24h: number; mult: string; baseline_mean: number | null }
export interface WhyInsiderTx { shares: number | null; price: number | null; tx_date: string; filing_date: string; filer_type: string }
export interface PlanWhy {
  asof: string | null;
  trial_detail?: TrialDisplay | null;
  theme?: (ThemeRank & { theme?: string }) | null;
  company?: WhyCompany | null;
  mention?: WhyMention | null;
  insider?: WhyInsiderTx[];
  in_radar: boolean;
  radar: { rank: number; total: number; score: number | null; factors: WhyFactor[]; why_easy: string | null } | null;
  eight_k: WhyEightK | null;
  trial: WhyTrial | null;
  risks: WhyRisk[];
}

/** 목록 한 줄 · 서버가 더해 준 칸 (live_cond_count · tp1_mode · price · price_at) */
export interface PlanRow extends Plan {
  /** 1205-02 · 끝난 계획만 · 서버가 마지막 단계 기록에서 읽어 준 끝난 까닭 · 시각 (없으면 null) */
  ended?: { reason: string | null; at: string | null } | null;
  live_cond_count?: number;
  tp1_mode?: "register" | "watch" | null;
  price?: number | null;
  price_at?: string | null;
  why?: WhyBrief | null;
}

export interface TossState {
  status: string;
  last_ok_at: string | null;
}

export interface Leg {
  id: number;
  role: "buy" | "sl" | "tp1" | string;
  seq: number;
  kind: string;
  qty: number;
  watch: number | null;
  order: number | null;
  status: string;
  tag: string;
}

export interface PlanEventRow {
  ts: string;
  kind: string;
  detail: string;
}

export interface ActualLeg {
  toss_id?: string;
  role?: string;
  qty: number;
  watch: number | null;
  order: number | null;
}

export interface ForeignCond {
  toss_id?: string;
  qty: number;
  watch: number | null;
  order: number | null;
  side?: string;
}

export interface PlanLive {
  price: number | null;
  price_at: string | null;
  pnl: { usd: number; pct: number; estimate: boolean } | null;
  next_swap_at: string | null;
  tp1_gap_pct: number | null;
  trailing: { peak: number | null; stop: number | null } | null;
  tp1_mode: "register" | "watch" | null;
  plan_qty: number | null;
  account_qty: number | null;
  account_qty_at: string | null;
  outside_qty: number | null;
}

export interface AdoptWait {
  foreign_conds: ForeignCond[];
  checked_at: string | null;
  seconds_left: number | null;
  max_gap_sec: number;
  waiting_minutes: number | null;
}

export interface ValidateCheck {
  key: string;
  label: string;
  status: "ok" | "warn" | "fail" | "unknown" | string;
  message: string;
}

export interface ValidateResult {
  ok: boolean;
  checks: ValidateCheck[];
  values: { order_usd: number; qty: number; qty_source?: "server" | "given"; qty_given?: number | null };
}

export interface UnknownOrder {
  id: number;
  role: string;
  side: string;
  kind: string;
  qty: number;
  price: number | null;
  watch: number | null;
  state: string;
  client_order_id?: string;
  toss_id: string | null;
  leg_id: number | null;
  replaces_id: number | null;
  parent_id: number | null;
  sent_at: string | null;
  reason: string | null;
  candidates: { toss_id: string; qty: number; watch: number | null; order: number | null }[];
  human: unknown;
}

export interface UnknownOrders {
  orders: UnknownOrder[];
  settle_sec: number;
  list_searchable: boolean;
  list_paging_known: boolean;
}

export interface PlanDetail {
  plan: Plan;
  /** 「목록에서 빼기」 요청의 마지막 결과 (APPROVED 에서만 생김) */
  cancel_request?: { id: number; status: "pending" | "done" | "failed" | string; result: string | null; ts: string } | null;
  approval_values: Record<string, unknown>;
  content_hash: string;
  legs: Leg[];
  events: PlanEventRow[];
  invariant: { status: "ok" | "shortage" | "excess" | string; plan_qty: number; accepted_sell: number; sl_sum: number; target: number };
  /** 실행기가 토스에서 마지막으로 읽은 다리 · null 이면 확인 못 함 */
  actual_legs?: ActualLeg[] | null;
  actual_at?: string | null;
  unknown_orders?: number;
  why?: PlanWhy | null;
  live?: PlanLive;
  adopt?: AdoptWait | null;
}

export interface ExecutorStatus {
  switches: { live: boolean; paper: boolean };
  last_change: { actor: string; ts: string; reason: string; switch: string; new: boolean } | null;
  kill_switch: { active: boolean; sell_allowed: boolean };
  heartbeat_age_sec: number | null;
  ws_status: string | null;
  last_resync_at: string | null;
  /** PLAN_PAPER_TEST_ENABLED 이거나 모의 스위치가 켜졌을 때만 true */
  paper_test_enabled?: boolean;
  toss?: TossState;
}

export interface Challenge {
  challenge_id: number;
  expires_in_sec: number;
  revision?: number;
  content_hash?: string;
  values?: Record<string, unknown>;
}

export class PlanApiError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string, message: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    let reason = "";
    let message = `요청이 실패했습니다 (${res.status})`;
    try {
      const j = (await res.json()) as { detail?: unknown };
      const d = j?.detail;
      if (typeof d === "string") message = d;
      else if (d && typeof d === "object") {
        const o = d as { reason?: string; message?: string };
        reason = o.reason ?? "";
        if (o.message) message = o.message;
      }
    } catch {
      // 본문이 없으면 기본 문구
    }
    if (res.status === 422) message = "입력한 값의 형식이 서버 기준에 맞지 않습니다 · 값을 다시 확인해 주십시오 (토스 주문 번호는 영문 · 숫자 · - 만 쓸 수 있습니다).";
    if (res.status === 401) message = "관리자 로그인이 필요합니다. 오른쪽 위 「관리자 로그인」 에서 로그인한 뒤 다시 하십시오.";
    if (res.status === 403) message = "이 동작은 같은 주소에서 로그인한 브라우저(쿠키)로만 됩니다.";
    throw new PlanApiError(res.status, reason, message);
  }
  return (await res.json()) as T;
}

export const plansApi = {
  list: () => call<{ plans: PlanRow[]; toss?: TossState }>("GET", ""),
  detail: (id: number) => call<PlanDetail>("GET", `/${id}`),
  status: () => call<ExecutorStatus>("GET", "/executor/status"),
  create: (b: { symbol: string; mode: PlanMode; source: "manual" | "adopt"; params: PlanParams }) =>
    call<{ plan: Plan }>("POST", "", b),
  edit: (id: number, values: Record<string, unknown>) => call<{ plan: Plan }>("PATCH", `/${id}`, { values }),
  /** 1205-02 · 메모만 고친다 (판 번호 · 내용 확인값은 그대로 · 끝난 계획은 서버가 막음) */
  editNote: (id: number, note: string) => call<{ plan: Plan }>("PATCH", `/${id}/note`, { note }),
  stop: (id: number) => call<{ halted: boolean; plan: Plan }>("POST", `/${id}/stop`),
  cancel: (id: number) =>
    call<{ cancelled?: boolean; queued?: number; executor_enabled?: boolean; message?: string; plan?: Plan }>("POST", `/${id}/cancel`),
  adoptCancel: (id: number) => call<{ queued: number }>("POST", `/${id}/adopt-cancel`),
  timestopStop: (id: number) => call<{ queued: number }>("POST", `/${id}/timestop-stop`),
  confirmChallenge: (action: "approve" | "adopt" | "resume" | "resolve_order", plan_id: number) =>
    call<Challenge>("POST", "/confirm/challenge", { action, plan_id }),
  validate: (b: { symbol: string; mode: PlanMode; source: "manual" | "adopt"; params: PlanParams }) =>
    call<ValidateResult>("POST", "/validate", b),
  unknownOrders: (id: number) => call<UnknownOrders>("GET", `/${id}/unknown-orders`),
  resolveOrder: (
    id: number,
    lineId: number,
    b: { decision: "filled" | "not_created" | "open"; filled_qty?: number; toss_id?: string; kind?: "cond" | "limit"; remainder_cancelled?: boolean; challenge_id?: number; code?: string; approver?: string },
  ) => call<{ order: UnknownOrder; remaining: number; warning?: string | null }>("POST", `/${id}/unknown-orders/${lineId}/resolve`, { approver: "대표", ...b }),
  resync: (id: number) => call<{ queued: number }>("POST", `/${id}/resync`),
  approve: (
    id: number,
    b: {
      challenge_id?: number; code?: string; approver: string;
      ticker?: string; thesis?: string; invalidation_price?: number | null; target_price?: number | null;
    },
  ) => call<{ plan: Plan; judgment_saved?: boolean }>("POST", `/${id}/approve`, b),
  resume: (id: number, b: { challenge_id?: number; code?: string }) =>
    call<{ queued: number }>("POST", `/${id}/resume`, { approver: "대표", ...b }),
  liveChallenge: () => call<Challenge>("POST", "/switches/live/challenge"),
  setLive: (b: { on: boolean; reason: string; challenge_id?: number; code?: string }) =>
    call<{ live: boolean; previous: boolean }>("POST", "/switches/live", b),
  setPaper: (b: { on: boolean; reason: string }) => call<{ paper: boolean; previous: boolean }>("POST", "/switches/paper", b),
};

export const TP1_MODE_LABEL: Record<string, string> = { register: "조건주문 등록", watch: "감시 모드" };

export function pct(v: unknown, digits = 2): string {
  const n = num(v);
  return n === null ? "확인 못 함" : `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

export const MODE_LABEL: Record<string, string> = {
  live: "실전",
  test: "실제 주문 시험",
  paper: "모의 시험 · 토스 주문 없음",
};

// 종목 묶음 줄에 종류가 둘 이상 섞일 때 쓰는 짧은 이름 (1202-02 · Fable 권고 ㄱ · 「 · 」 구분과 겹치지 않게)
export const MODE_SHORT: Record<string, string> = {
  live: "실전",
  test: "실제 주문 시험",
  paper: "모의 시험",
};

export const STATE_LABEL: Record<string, string> = {
  DRAFT: "초안",
  APPROVED: "승인됨",
  ENTRY_ARMED: "매수 대기",
  ENTRY_RETRY: "매수 다시 시도",
  HOLDING: "보유 중",
  TP1_WAIT: "1차 익절 대기",
  TRAILING: "고점 따라 손절 올림",
  CLOSED: "끝남",
  CANCELLED: "취소됨",
  ADOPT_PENDING: "인수 대기",
  HALTED: "정지됨",
};

/** 상세 화면 단계 표시줄 순서 (정지 · 인수 대기는 별도 표시) */
export const STATE_FLOW = ["DRAFT", "APPROVED", "ENTRY_ARMED", "HOLDING", "TP1_WAIT", "TRAILING", "CLOSED"];

export const TERMINAL_STATES = ["CLOSED", "CANCELLED"];

export const ROLE_LABEL: Record<string, string> = { buy: "매수", sl: "손절", tp1: "1차 익절" };
/** 손절 다리에 붙는 시간대 이름표 (regular = 정규장 사다리 · emergency = 정규장 밖 비상 손절) */
export const ORDER_KIND_LABEL: Record<string, string> = { cond: "조건주문", limit: "지정가 주문" };
export const ORDER_SIDE_LABEL: Record<string, string> = { BUY: "매수", SELL: "매도" };
export const ORDER_ROLE_LABEL: Record<string, string> = { buy: "매수", sl: "손절", tp1: "1차 익절", sell: "매도" };
export const TAG_LABEL: Record<string, string> = { regular: "정규장", emergency: "정규장 밖 비상", pre: "장 시작 전", after: "장 마감 뒤" };
export const WS_LABEL: Record<string, string> = { connected: "연결됨", down: "끊김", none: "확인 못 함" };
/** 1205-02c · 두 시험은 다른 것이다: 실제 주문 시험은 토스에 실제 주문이 나가고(소액 한도), 모의 시험은 주문이 나가지 않는다 */
export const MODE_HINT: Record<string, string> = {
  test: "뜻: 토스에 실제 주문이 나갑니다 · 소액 한도 안에서만",
  paper: "뜻: 토스에 주문이 나가지 않고 가상으로만 처리합니다",
};
export const PLAN_SOURCE_LABEL: Record<string, string> = { manual: "직접 입력", adopt: "보유 인수" };
export const VALUE_LABEL: Record<string, string> = {
  symbol: "종목", mode: "종류", budget_usd: "예산", buy_watch: "매수 감시가", buy_order: "매수 주문가", qty: "수량",
  tp1_watch: "1차 익절 감시가", tp1_order: "1차 익절 주문가", announce_at: "발표 시각", entry_close_at: "매수 마감",
  entry_window_end: "진입 창 끝", ladder_pcts: "손절 폭 목록", adopt: "인수 값",
};
export const LEG_STATUS_LABEL: Record<string, string> = {
  WATCHING: "감시 중",
  TRIGGERED: "조건 닿음",
  FILLED: "체결",
  CANCELED: "취소",
  EXPIRED: "만료",
};

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 1205-02 · 국내 종목 코드 (영문 대문자 · 숫자 6자 · 숫자 하나 이상 · 서버 broker_links.is_kr_code 와 같은 기준) */
export function isKrSymbol(sym: string | null | undefined): boolean {
  return /^(?=.*\d)[A-Z0-9]{6}$/.test((sym ?? "").trim().toUpperCase());
}

export function usd(v: unknown, digits = 2): string {
  const n = num(v);
  return n === null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function shares(v: unknown): string {
  const n = num(v);
  return n === null ? "—" : `${n.toLocaleString("ko-KR")}주`;
}

/** 1205-02 · 수량 표기 하나: 없거나 0 이면 「정해지지 않음」 · 있으면 「N주」 */
export function qtyText(v: unknown): string {
  const n = num(v);
  return n === null || n <= 0 ? "정해지지 않음" : shares(n);
}

export function kst(iso: string | null | undefined): string {
  return iso ? fmtKstDateTime(iso) : "—";
}

export function heartbeatText(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "기록 없음";
  if (sec < 90) return `${Math.round(sec)}초 전`;
  if (sec < 5400) return `${Math.round(sec / 60)}분 전`;
  return `${Math.round(sec / 3600)}시간 전`;
}

/** 실행기가 멈춘 것으로 보는 기준 (초) · 화면 표시용 · 서버 기준과 같지 않을 수 있다 */
export const HEARTBEAT_STALE_SEC = 120;

/** 낙관적 잠금: 화면과 실행기가 같은 계획을 동시에 고치면 서버가 409 stale 을 준다 (자동 재시도 없음) */
export const STALE_MSG = "다른 곳에서 값이 바뀌어 새로 읽었습니다 · 확인 뒤 다시 눌러 주십시오";
export function isStale(e: unknown): boolean {
  return e instanceof PlanApiError && e.status === 409 && e.reason === "stale";
}

/** 서버 오류 반응이 확인 코드 거부일 때 쓰는 문구 보강 */
export function errText(e: unknown): string {
  if (e instanceof PlanApiError) return e.message;
  return e instanceof Error ? e.message : "알 수 없는 오류";
}
