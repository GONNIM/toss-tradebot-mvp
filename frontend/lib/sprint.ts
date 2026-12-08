// 1206-01 · 내 계좌 · 1억-Sprint 1단계 — API 호출 · 형식 · 그림 가리기 도우미 (관리자 쿠키 · 공유 주소 없음).
// 그림은 브라우저 canvas 로 다시 그려 계좌번호 영역을 지운 뒤 줄여서 base64 글자로만 보낸다 (파일 올리기 아님 · 앱은 디스크에 쓰지 않음 · 웹 서버 임시 버퍼는 요청이 끝나면 지워짐(추정)).

import examples from "./sprint-examples.json";

const BASE = "/api/v1/account/sprint";

export interface Check { key: string; label: string; ok: boolean; detail: string }
export interface Holding {
  name: string; code: string | null; qty: number | null; avg_price: number | null;
  value: number | null; pnl: number | null; hand_edited: boolean;
}
export interface Preview {
  kind: string | null; as_of: string | null; joined_on: string | null; lock_end: string | null;
  paid_total: number | null; paid_room: number | null; limit_total: number | null;
  total_value: number | null; total_pnl: number | null; holdings: Holding[];
}
export interface ProjectionRow {
  rate_pct: number; months: number | null; date: string | null; formula: string; assumption: string; as_of: string; note: string;
}
export interface Weight { bucket: string; value: number; pct: number | null }
export interface Violation { rule: string; title: string; subject: string; value_pct: number; limit_pct: number; detail: string }
export interface AdviceLine { bucket: string; kind?: "target" | "off_target" | "cash"; current_pct: number | null; target_pct: number; diff_pct: number | null; text: string }
export interface RequiredRow { years: number; rate_pct: number; monthly: number }
export interface WeightsBasis { name: string; value: number; includes_cash: boolean; cash_note: string; text: string }
export interface Concentration {
  top1_pct: number; top5_pct: number; risk_groups: { group: string; pct: number }[] | null;
  risk_groups_pending: boolean; pending_note: string | null; note: string;
}
export interface SprintSummary {
  ok: boolean; generated_at: string; goal_amount: number; monthly_plan: number; total: number;
  progress: { pct: number | null; formula: string; assumption: string; as_of: string; note: string };
  projection: ProjectionRow[];
  required_monthly: { rows: RequiredRow[]; formula: string; assumption: string; as_of: string; note: string } | null;
  weights_basis: WeightsBasis;
  unclassified_pct: number;
  unclassified_gate: { gate_pct: number; suppressed: boolean };
  off_target_buckets: string[];
  concentration: Concentration | null;
  isa_vs_paid: { paid_total: number; value: number; diff: number; as_of: string; label: string; note: string } | null;
  partial: boolean; partial_note: string | null;
  accounts: {
    toss: { total: number | null; sum: number | null; cash: number | null; cash_ok: boolean; cash_note: string | null; as_of: string | null; ok: boolean };
    isa: { total: number | null; as_of: string | null; snapshot_id: number | null; age_days: number | null; stale: boolean };
  };
  isa_holdings: { name: string; qty: number | null; avg_price: number | null; value: number | null; pnl: number | null; bucket: string }[];
  isa_room: { state: "none" | "ok" | "stale_year"; text: string; detail?: string; captured_on?: string; paid_room?: number; paid_total?: number; limit_total?: number };
  isa_lock: { state: "none" | "ok"; text: string; note?: string; days_left?: number; lock_end?: string };
  weights: Weight[];
  rules: { violations: Violation[]; pending: string[] };
  advice: {
    head: string; lines: AdviceLine[]; extra: string[]; order: string; note: string; formula: string;
    suppressed: boolean; withheld: number; unclassified_pct: number; gate_pct: number; new_money_note: string | null;
  };
  unclassified: string[];
  settings: {
    max_single_pct: number; max_bucket_pct: number; loss_flag_pct: number; target_weights: Record<string, number>;
    rates_pct: number[]; unclassified_gate_pct: number;
  };
}
export interface BucketRow { name: string; bucket: string; risk_group: string | null }
export interface BucketsResponse { ok: boolean; rows: BucketRow[]; isa_names: string[]; buckets: string[]; target_buckets: string[]; generic_buckets: string[] }
export interface ReadResponse {
  ok: boolean; error?: string; preview?: Preview; account_like_dropped?: number; checks?: Check[];
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`${res.status}`) as Error & { status?: number; detail?: unknown };
    err.status = res.status;
    try { err.detail = JSON.parse(text)?.detail; } catch { err.detail = text.slice(0, 200); }
    throw err;
  }
  return res.json();
}

export const sprintApi = {
  summary: () => call<SprintSummary>("GET", "/summary"),
  setMonthly: (monthly_plan: number) => call<unknown>("PUT", "/settings", { monthly_plan }),
  setGate: (unclassified_gate_pct: number) => call<unknown>("PUT", "/settings", { unclassified_gate_pct }),
  buckets: () => call<BucketsResponse>("GET", "/buckets"),
  putBuckets: (rows: BucketRow[]) => call<unknown>("PUT", "/buckets", { rows }),
  delBucket: (name: string) => call<unknown>("DELETE", `/buckets?name=${encodeURIComponent(name)}`),
  read: (images: { media_type: string; data: string; masked: boolean }[]) => call<ReadResponse>("POST", "/isa/read", { images }),
  verify: (p: Preview) => call<{ ok: boolean; checks: Check[] }>("POST", "/isa/verify", p),
  save: (p: Preview) => call<{ ok: boolean; id: number }>("POST", "/isa/snapshots", p),
  snapshots: () => call<{ ok: boolean; snapshots: { id: number; captured_at: string; deleted: boolean }[] }>("GET", "/isa/snapshots"),
  remove: (id: number) => call<unknown>("DELETE", `/isa/snapshots/${id}`),
};

export function errText(e: unknown): string {
  const err = e as { status?: number; detail?: unknown };
  if (err?.status === 429) return "하루 읽기 횟수(10번)를 모두 썼습니다. 내일 다시 시도해 주십시오.";
  if (err?.status === 401 || err?.status === 403) return "로그인이 풀렸습니다. 다시 로그인해 주십시오.";
  const d = err?.detail as { message?: string } | string | undefined;
  if (d && typeof d === "object" && d.message) return d.message;
  if (typeof d === "string" && d) return d;
  return "처리하지 못했습니다. 잠시 뒤 다시 시도해 주십시오.";
}

export function won(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return `${Math.round(v).toLocaleString("ko-KR")}원`;
}

export function monthsText(months: number | null, date: string | null): string {
  if (months === null || !date) return "100년 안에 닿지 않음";
  if (months === 0) return "이미 도달";
  const y = Math.floor(months / 12), m = months % 12;
  const span = y > 0 ? `${y}년 ${m}개월` : `${m}개월`;
  return `${span} 뒤 · ${date.slice(0, 7).replace("-", "년 ")}월쯤`;
}

// ─── 계산식 (서버 backend/services/sprint.py 와 같은 식 · 고정 예시 표 sprint-examples.json 으로 양쪽을 맞춘다) ───

/** 서버와 화면이 같은 입력에 같은 값을 내는지 보는 고정 예시 (backend/tests/test_sprint_phase1.py 가 같은 파일을 읽는다). */
export const FORMULA_EXAMPLES = examples;

/** 월 수익률 = (1 + 연 실효)^(1/12) − 1 */
export const monthlyRate = (annualPct: number): number => Math.pow(1 + annualPct / 100, 1 / 12) - 1;

/** 매달 말 monthly 를 넣는다고 보고 goal 에 닿는 개월 수 · 100년 안에 못 닿으면 null. */
export function monthsToGoal(current: number, monthly: number, annualPct: number, goal: number, cap = 1200): number | null {
  if (goal <= 0 || current >= goal) return 0;
  const r = monthlyRate(annualPct);
  let v = current;
  for (let m = 1; m <= cap; m++) {
    v = v * (1 + r) + monthly;
    if (v >= goal) return m;
  }
  return null;
}

/** N 개월 안에 goal 에 닿으려면 매달 말 넣어야 하는 돈 (원 · 올림). */
export function requiredMonthly(current: number, goal: number, annualPct: number, months: number): number {
  if (months <= 0 || current >= goal) return 0;
  const r = monthlyRate(annualPct);
  let need: number;
  if (r === 0) need = (goal - current) / months;
  else {
    const g = Math.pow(1 + r, months);
    need = ((goal - current * g) * r) / (g - 1);
  }
  return Math.max(0, Math.ceil(need - 1e-9));
}

export interface SeriesPoint { year: number; [key: string]: number }

/** 연 단위 점 · key = `r<수익률>` · 가정 범위 그림용 (매달 말 넣음). */
export function projectSeries(current: number, monthly: number, rates: number[], years: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  const state = rates.map(() => current);
  out.push({ year: 0, ...Object.fromEntries(rates.map((r, i) => [`r${r}`, state[i]])) });
  for (let y = 1; y <= years; y++) {
    rates.forEach((rate, i) => {
      const r = monthlyRate(rate);
      for (let m = 0; m < 12; m++) state[i] = state[i] * (1 + r) + monthly;
    });
    out.push({ year: y, ...Object.fromEntries(rates.map((r, i) => [`r${r}`, state[i]])) });
  }
  return out;
}

export function manText(v: number): string {
  if (v <= 0) return "0";
  return v >= 10000 ? `${Math.round(v / 10000).toLocaleString("ko-KR")}만` : `${Math.round(v).toLocaleString("ko-KR")}원`;
}

export function spanText(months: number | null): string {
  if (months === null) return "닿지 않음";
  if (months === 0) return "이미 도달";
  const y = Math.floor(months / 12), m = months % 12;
  return y > 0 ? (m > 0 ? `${y}년 ${m}개월` : `${y}년`) : `${m}개월`;
}

// ─── 「지금 할 일」 1개 · 순서는 이 상수 한 곳 (조회 실패 → 오래된 캡처 → 규칙 위반 → 미분류 → 비중 차이) ───

export const HEADLINE_ORDER = ["toss_fail", "stale_capture", "violation", "unclassified", "bucket_diff", "clear"] as const;
export type HeadlineKind = (typeof HEADLINE_ORDER)[number];
export interface Headline { kind: HeadlineKind; tone: "warn" | "primary" | "muted"; title: string; detail: string; action?: { label: string; target: "retry" | "isa" | "buckets" | "weights" | "checks" } }

export function pickHeadline(s: SprintSummary): Headline {
  if (s.partial) {
    return { kind: "toss_fail", tone: "warn", title: "토스에서 값을 받지 못했습니다.", detail: "합계 · 비중 · 권고를 내지 않았습니다. 잠시 뒤 다시 불러와 주십시오.", action: { label: "다시 불러오기", target: "retry" } };
  }
  const isa = s.accounts.isa;
  if (isa.snapshot_id === null || isa.stale) {
    return {
      kind: "stale_capture", tone: "warn",
      title: isa.snapshot_id === null ? "ISA 캡처가 없습니다." : `ISA 캡처가 ${isa.age_days}일 지났습니다.`,
      detail: "오래된 값으로 계산한 비중 · 규칙 판정은 틀릴 수 있습니다. 새 캡처를 올려 주십시오.",
      action: { label: "ISA 탭에서 캡처 올리기", target: "isa" },
    };
  }
  const v = s.rules.violations[0];
  if (v) {
    return { kind: "violation", tone: "warn", title: v.title, detail: v.detail, action: { label: "점검 목록 보기", target: "checks" } };
  }
  if (s.unclassified.length > 0) {
    return {
      kind: "unclassified", tone: "warn",
      title: `묶음 표에 없는 종목이 ${s.unclassified.length}개(보유의 ${s.unclassified_pct}%)입니다.`,
      detail: s.unclassified_gate.suppressed ? "미분류가 문턱을 넘어 비중 비교를 보류했습니다. 표를 먼저 채워 주십시오." : "표를 채우면 비중 비교가 더 정확해집니다.",
      action: { label: "묶음 표 채우기", target: "buckets" },
    };
  }
  const lines = s.advice.lines.filter((l) => l.kind !== "cash" && l.diff_pct !== null && Math.abs(l.diff_pct) >= 1);
  lines.sort((a, b) => Math.abs(b.diff_pct ?? 0) - Math.abs(a.diff_pct ?? 0));
  if (!s.advice.suppressed && lines[0]) {
    const l = lines[0];
    return { kind: "bucket_diff", tone: "primary", title: `${l.bucket} · 현재 ${l.current_pct}% · 목표 ${l.target_pct}%`, detail: l.text, action: { label: "목표 대비 비중 보기", target: "weights" } };
  }
  return { kind: "clear", tone: "muted", title: "지금은 손댈 곳이 없습니다.", detail: "넘은 규칙과 목표에서 크게 벗어난 묶음이 없습니다 · 추정 · 보장 아님" };
}

// ─── 그림 가리기 (canvas) ────────────────────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number }
export const MAX_SIDE = 1600;
export const MAX_BYTES = 1 * 1024 * 1024; // 운영 요청 상한 10MB · 6장 base64 ≈ 8MB

export function paintMasked(ctx: CanvasRenderingContext2D, img: CanvasImageSource, w: number, h: number, rects: Rect[]): void {
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  ctx.fillStyle = "#000";
  for (const r of rects) ctx.fillRect(r.x, r.y, r.w, r.h);
}

/** 가린 그림을 다시 그려 JPEG base64 로 만든다 (1MB 를 넘으면 화질을 낮춤). 계좌번호 영역은 픽셀 자체가 검게 칠해진 상태. */
export function exportMasked(img: CanvasImageSource, w: number, h: number, rects: Rect[]): { media_type: string; data: string } | null {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  paintMasked(ctx, img, w, h, rects);
  for (const q of [0.85, 0.7, 0.55, 0.4, 0.3]) {
    const url = c.toDataURL("image/jpeg", q);
    const data = url.slice(url.indexOf(",") + 1);
    if (data.length * 0.75 <= MAX_BYTES) return { media_type: "image/jpeg", data };
  }
  return null;
}
