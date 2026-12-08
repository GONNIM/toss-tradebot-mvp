// 1206-01 ㉡ ① · 「손실 종목」 탭 도우미. 서버: GET /account/loss (금액 없음 · 비율만).
// 판단 문구는 서버(backend/services/loss_judgment.py)가 준다 — 이 파일에는 명령문을 두지 않는다.

import type { Chart, SwingMa } from "@/lib/holdings-swing";

export interface LossViolation { rule: string; title: string; detail: string }

export interface LossItem {
  key: string;
  source: "toss" | "isa";
  market: "KR" | "US" | null;
  symbol: string | null;
  name: string;
  loss_pct: number | null;
  turned: boolean;
  turn_date: string | null;
  weight_pct: number | null;
  bucket: string;
  risk_group: string | null;
  chart: Chart | null;
  ma_text: SwingMa[];
  captured_on: string | null;
  violations: LossViolation[];
  bucket_diff_pct: number | null;
  off_target?: boolean;
  replacements: string[];
  cleanup_rank: number | null;
}

export interface LossResponse {
  ok: boolean;
  fetched_at: string;
  error_reason?: string;
  items: LossItem[];
  counts?: { loss: number; turned: number; violations: number };
  isa_as_of?: string | null;
  judgment?: {
    head: string; entry_check: string; replace_head: string; order_rule: string;
    turned_note: string; no_order_button: string; isa_note: string;
  };
  denominator?: string;
  basis?: { name: string; includes_cash: boolean; cash_note: string };
}

export const LOSS_EMPTY_TEXT = "지금 손실 종목이 없습니다.";

export function sourceLabel(i: Pick<LossItem, "source" | "captured_on">): string {
  return i.source === "toss" ? "토스증권 · 실시간" : `카카오 ISA · 캡처 기준 ${i.captured_on ?? "날짜 없음"}`;
}

export function lossPctText(v: number | null): string {
  return v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}

export function weightText(v: number | null): string {
  return v === null ? "비중 계산 보류" : `${v.toFixed(2)}%`;
}

export function turnedLabel(i: Pick<LossItem, "turn_date">): string {
  if (!i.turn_date) return "흑자 전환";
  const [, m, d] = i.turn_date.slice(0, 10).split("-");
  return `흑자 전환 ${Number(m)}/${Number(d)}`;
}
