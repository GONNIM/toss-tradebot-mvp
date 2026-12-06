// 1206-01 · 내 계좌 · 1억-Sprint 1단계 — API 호출 · 형식 · 그림 가리기 도우미 (관리자 쿠키 · 공유 주소 없음).
// 그림은 브라우저 canvas 로 다시 그려 계좌번호 영역을 지운 뒤 줄여서 base64 글자로만 보낸다 (파일 올리기 아님 · 앱은 디스크에 쓰지 않음 · 웹 서버 임시 버퍼는 요청이 끝나면 지워짐(추정)).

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
export interface AdviceLine { bucket: string; current_pct: number | null; target_pct: number; diff_pct: number | null; text: string }
export interface SprintSummary {
  ok: boolean; generated_at: string; goal_amount: number; monthly_plan: number; total: number;
  progress: { pct: number | null; formula: string; assumption: string; as_of: string; note: string };
  projection: ProjectionRow[];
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
  advice: { head: string; lines: AdviceLine[]; extra: string[]; order: string; note: string; formula: string };
  unclassified: string[];
  settings: { max_single_pct: number; max_bucket_pct: number; loss_flag_pct: number; target_weights: Record<string, number> };
}
export interface BucketRow { name: string; bucket: string; risk_group: string | null }
export interface BucketsResponse { ok: boolean; rows: BucketRow[]; isa_names: string[]; buckets: string[] }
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
