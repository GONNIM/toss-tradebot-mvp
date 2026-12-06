import type { BrokerLinkInfo } from "@/lib/broker-link";
import type { SwingResponse } from "@/lib/holdings-swing";
import type { LossResponse } from "@/lib/loss-tab";
import type { VipTabsResponse } from "@/lib/vip-tabs";
export type { BrokerLinkInfo } from "@/lib/broker-link";
/**
 * API 클라이언트 (FastAPI 백엔드).
 * next.config.ts rewrites 로 /api/v1/* → http://localhost:8000/api/v1/* 프록시.
 */

const BASE = "/api/v1";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json();
}

// 인증 필요 GET · httpOnly 쿠키 자동 전송 (2026-08-13 Fable 5 · dashboard toss-account)
async function getWithSession<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    // 401 은 그대로 노출 · 프론트가 로그인 유도 UI 표시
    const body = await res.text().catch(() => "");
    const err = new Error(`API ${path} failed: ${res.status}${body ? " · " + body.slice(0, 200) : ""}`);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return res.json();
}

async function patch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API PATCH ${path} failed: ${res.status}`);
  }
  return res.json();
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API PUT ${path} failed: ${res.status}`);
  }
  return res.json();
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API POST ${path} failed: ${res.status}`);
  }
  return res.json();
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API DELETE ${path} failed: ${res.status}`);
  }
  return res.json();
}

// ─────────────────────────────────────────────
// 타입
// ─────────────────────────────────────────────

export type RiskLevel = "HIGH" | "MED" | "LOW";

// 1114-03 · 밈 알림 성적판 (수익률은 비용 0.25% 뺀 값 · 30건 미만 칸 숫자는 null)
export interface MemeOutcomeCell {
  label: string;
  n: number;
  median: number | null;
  up_share: number | null;
  median_max_down: number | null;
  n_paired?: number;
  diff_vs_kosdaq?: number | null;
}
export interface MemeOutcomeVerdict {
  code: "hold_count" | "hold_missing" | "higher" | "none";
  label: string;
  horizon: number;
  n_paired: number;
  missing: number;
  denominator: number;
  missing_share: number | null;
  net_median: number | null;
  kosdaq_median: number | null;
  up_share: number | null;
  min_n: number;
  missing_max: number;
  up_share_min: number;
}
export interface MemeOutcomesSummary {
  as_of: string;
  horizon: number;
  cost: number;
  period: { start: string | null; end: string | null; distinct_dates: number; alerts: number };
  kosdaq: { median: number | null; n: number };
  verdict: MemeOutcomeVerdict;
  status_counts: Record<string, number>;
  overall: MemeOutcomeCell;
  breakdowns: { key: string; title: string; cells: MemeOutcomeCell[] }[];
  notes: string[];
}
export interface MemeOutcomeItem {
  signal_date: string;
  ticker: string;
  name?: string | null;
  market: "KR" | "US";
  alert_type: string | null;
  score: number | null;
  signal_day_ret: number | null;
  entry_date: string | null;
  entry_open: number | null;
  send_result: string | null;
  ret_1d: number | null;
  ret_3d: number | null;
  ret_5d: number | null;
  ret_10d: number | null;
  max_up: number | null;
  max_down: number | null;
  status: string;
  status_note: string | null;
  bars_after: number;
}
export interface MemeOutcomesRecent {
  cost: number;
  items: MemeOutcomeItem[];
}

// 과거 실현 결과 요약 · 20건 미만이면 median null (1025-03)
export type PickSummary = Record<string, { n: number; median: number | null }>;

export interface CrazyPick {
  id: number;
  pick_date: string;
  rank: number;
  ticker: string;
  company_name: string | null;
  sector: string | null;
  close_price: number | null;
  market_cap: number | null;          // USD (millions 단위 아님 — 일관성 위해 USD)
  composite_score: number | null;
  thesis: string | null;
  catalysts: string | null;            // JSON string
  risks: string | null;
  news_summary: string | null;
  // Phase B 주 4-1 · outcome UI 노출 (cherry-pick 방지)
  perf_1w: number | null;
  perf_1m: number | null;
  created_at: string;
}

export interface MoonshotPick {
  id: number;
  pick_date: string;
  rank: number;
  ticker: string;
  company_name: string | null;
  sector: string | null;
  market_cap: number | null;
  current_price: number | null;
  risk_level: RiskLevel | null;
  market_cap_category: string | null;
  manipulation_risk: number | null;
  composite_score: number | null;
  // Phase B 주 4-1 · outcome UI 노출
  perf_1d: number | null;
  perf_3d: number | null;
  perf_5d: number | null;
  max_price_after: number | null;
  // 9 인자 점수
  score_volatility: number | null;
  score_catalyst: number | null;
  score_squeeze: number | null;
  score_social: number | null;
  score_news: number | null;
  score_technical: number | null;
  score_gap_volume: number | null;
  score_low_rebound: number | null;
  score_insider: number | null;
  // 매수 3 가격대 (Decision 33)
  buy_price_a: number | null;          // 시장가
  buy_price_b: number | null;          // 현재가 -3% 지정가
  buy_price_c: number | null;          // 현재가 -7% 지정가
  // 매도 정책 (Decision 34)
  target_sell_multiplier: number | null;
  stop_loss_multiplier: number | null;
  time_stop_days: number | null;
  // LLM 콘텐츠
  thesis: string | null;
  catalysts: string | null;
  risks: string | null;
  news_summary: string | null;
  high_52w: number | null;
  low_52w: number | null;
  created_at: string;
}

export interface Position {
  ticker: string;
  shares: number;
  avg_cost: number;
  current_price: number | null;
  unrealized_pnl_pct: number | null;
  risk_level: RiskLevel;
}

export interface DashboardSummary {
  total_value_usd: number;
  total_cost_usd: number;
  realized_pnl_usd: number;
  unrealized_pnl_usd: number;
  open_positions: number;
  last_trade_at: string | null;
  engine_status: string;
}

// Toss 실계좌 · '내 계좌' 미러링 (2026-08-13 · Fable 5)
export interface TossHolding {
  symbol: string;
  name: string | null;
  currency: "KRW" | "USD";
  qty: number;
  avg_price: number;
  current_price: number | null;
  market_value: number | null;
  cost_basis: number;
  unrealized_pnl: number | null;
  unrealized_pnl_pct: number | null;
  market_value_krw: number | null;
  journal_recorded: boolean;
}

export interface TossAccountSnapshot {
  ok: boolean;
  error_reason: string | null;
  last_success_at: string | null;
  fetched_at: string;
  market_open: boolean;
  price_source: "realtime" | "prior_close";

  // 층 1 · 총 자산 (배지 없음)
  total_asset_krw: number | null;

  // 층 2A · 주문 가능 (손익 없음)
  order_available_krw: number | null;
  cash_krw: number | null;
  cash_usd: number | null;

  // 층 2B · 내 투자 (손익 배지 · 분모 = 투자 원금)
  investment_market_value_krw: number | null;
  investment_cost_krw: number | null;
  investment_pnl_krw: number | null;
  investment_pnl_pct: number | null;
  investment_pnl_source: "api" | "computed";

  // 층 3A · 국내주식
  kr_market_value: number | null;
  kr_cost: number | null;
  kr_pnl: number | null;
  kr_pnl_pct: number | null;
  kr_holdings: TossHolding[];

  // 층 3B · 해외주식
  us_market_value_krw: number | null;
  us_cost_krw: number | null;
  us_pnl_krw: number | null;
  us_pnl_pct: number | null;
  us_holdings: TossHolding[];

  // 회계 항등식 게이트 (±1원)
  identity_asset_ok: boolean;
  identity_asset_diff: number | null;
  identity_investment_ok: boolean;
  identity_investment_diff: number | null;

  // 1025-08 · 토스 참고 환율 (서버 0.3.6 부터)
  fx_rate?: number | null;
  fx_source?: "toss" | "cached" | "fallback" | null;
}

// ─── 1025-08 · 「내 계좌」 토스 실계좌 보유 (/account/holdings · 관리자) ───────
export interface AccountHolding {
  symbol: string;
  name: string | null;
  market: "KR" | "US";
  currency: string;
  qty: number;
  avg_price: number;
  current_price: number | null;
  market_value: number | null;
  purchase_amount: number;
  pnl: number | null;
  pnl_pct: number | null;
  pnl_source: "api" | "computed";
  market_value_krw: number | null;
  pnl_krw: number | null;
  basis_date: string | null;
  basis_source: "journal" | "record" | null;
  days_held: number | null;
  peak_close: number | null;
  peak_date: string | null;
  from_peak_pct: number | null;
  peak_complete: boolean;
  record_started: string | null;
  has_exit_plan: boolean;
  link: BrokerLinkInfo;
}

export interface AccountHoldingsResponse {
  ok: boolean;
  error_reason: string | null;
  fetched_at: string;
  fx_rate: number | null;
  fx_source: "toss" | "cached" | "fallback" | null;
  fx_valid_from: string | null;
  holdings: AccountHolding[];
}

// ─── 보유 작전실 (2026-08-14 · Fable 5) ───────────────────────────────
export interface PositionExitPlan {
  has_plan: boolean;
  invalidation_price: number | null;
  target_price: number | null;
  price_condition: string | null;   // 하위 호환 · UI 는 raw + fmt 사용
  event_condition: string | null;
  deadline: string | null;
  thesis_full: string | null;       // 원문 전체 (whitespace-pre-wrap)
  judgment_id: number | null;
  horizon_days: number | null;
  trigger_hit: boolean;
  trigger_reason: string | null;
}

export interface SerenitySignalPreview {
  ts: string;
  sentiment: "bullish" | "bearish" | "neutral" | "calibration" | string;
  thesis_type: string | null;
  reasoning: string | null;
}

export interface PositionTranche {
  judgment_id: number;
  strategy: "core" | "swing" | "event" | string;
  qty: number | null;
  mood: string;
}

export interface PositionCard {
  symbol: string;
  name: string | null;
  currency: "KRW" | "USD";
  qty: number;
  avg_price: number;
  current_price: number | null;
  market_value: number | null;
  market_value_krw: number | null;
  unrealized_pnl: number | null;
  unrealized_pnl_pct: number | null;
  exit_plan: PositionExitPlan;
  activist_symbol: boolean;
  recent_filings: unknown[];
  serenity_recent_signals: SerenitySignalPreview[];
  serenity_bearish_alert: boolean;
  tranches: PositionTranche[];
  qty_sum_declared: number | null;
  qty_mismatch: boolean;
}

export interface PositionsPlanResponse {
  ok: boolean;
  error_reason: string | null;
  fetched_at: string;
  positions: PositionCard[];
  total_missing_plans: number;
}

export interface LogEntry {
  id: number;
  timestamp: string;
  level: string;
  module: string;
  message: string;
  context: string | null;
}

export interface Setting {
  key: string;
  value: string;
  description: string | null;
}

// ─── 메뉴 보이기 (1120-01 · /admin/menu) ───────────────
export interface MenuVisibilityResponse {
  screens: { key: string; visible: boolean; locked: boolean }[];
}

// ─── 알림 설정 (1022-09 · /admin/notifications) ───────────────
export type NotificationMode = "immediate" | "digest";
export type NotificationLevel = "info" | "warning" | "critical";

export interface NotificationSettingRow {
  category: string;
  label: string;
  group: string;
  page: string;
  locked: boolean;
  configurable: boolean;
  editable: ("enabled" | "mode" | "resend_minutes" | "min_level")[];
  recommended: Partial<Pick<NotificationSettingRow, "enabled" | "mode" | "resend_minutes" | "min_level">>;
  reason: string;
  enabled: boolean;
  mode: NotificationMode;
  resend_minutes: number;
  min_level: NotificationLevel;
  last_sent_at: string | null;
  last_failed_at: string | null;
  last_error: string | null;
  skipped_today: number;
}

export type NotificationSettingPatch = Partial<Pick<NotificationSettingRow, "enabled" | "mode" | "resend_minutes" | "min_level">>;

export interface NotificationLogItem {
  category: string;
  title: string;
  result: "sent" | "failed" | "skipped" | "queued";
  error: string | null;
  created_at: string | null;
}

// ─── Sector Leaders (B-2e) ────────────────────────────────────

export type Confidence = "strong" | "medium" | "weak";

export interface SectorLeader {
  item: string;
  ticker: string;
  name: string;
  rank: number;
  score: number;
  market_cap_krw: number | null;
  export_ratio_hint: number | null;
  pearson_r0: number | null;
  best_r: number | null;
  best_lag_months: number | null;
  sample_n: number | null;
  confidence: Confidence;
  computed_at: string;
}

export interface ExportSeriesPoint {
  month: string;
  value_musd: number;
  yoy_pct: number | null;
}

export interface PriceSeriesPoint {
  date: string;
  close: number;
  return_pct: number | null;
}

export interface SectorItemSummary {
  item: string;
  latest_value_musd: number | null;
  latest_yoy_pct: number | null;
  top_confidence: Confidence;
  leader_count: number;
}

export interface SectorItemDetail {
  item: string;
  description: string | null;
  export_series: ExportSeriesPoint[];
  leaders: SectorLeader[];
}

export interface TickerDetail {
  leader: SectorLeader;
  price_series: PriceSeriesPoint[];
  export_series: ExportSeriesPoint[];
}

// ─── Sector Leader Analysis Panel (B-2f) ─────────────────────

export interface BacktestBucket {
  label: string;
  threshold_low: number | null;
  threshold_high: number | null;
  n_months: number;
  mean_return_pct: number;
  cumulative_return_pct: number;
}

export type JoinSignal =
  | "agree_up"
  | "agree_down"
  | "disagree"
  | "neutral"
  | "no_data"
  | "interim_01_10"
  | "interim_01_20"
  | "interim_01_31";

export interface MonthlyJoinRow {
  month: string;
  export_value_musd: number | null;
  export_yoy_pct: number | null;
  price_close: number | null;
  return_pct: number | null;
  signal: JoinSignal;
  // 2026-08-15 · customs_interim (TOTAL) 부분 수출 fallback
  interim_value_musd: number | null;
  interim_yoy_pct: number | null;
  interim_period: string | null;  // '01~10' / '01~20' / '01~31'
}

export interface LatestSignalHint {
  month: string;
  export_yoy_pct: number | null;
  bucket_label: string;
  expected_window: string;
  regime: string;
  direction: "up" | "down";
  based_on_lag: number;
}

export interface TickerAnalysis {
  leader: SectorLeader;
  correlation_sign: number;       // +1 / -1
  export_series: ExportSeriesPoint[];
  monthly_close: PriceSeriesPoint[];
  backtest_lag0: BacktestBucket[];
  backtest_best_lag: BacktestBucket[];
  monthly_join: MonthlyJoinRow[];
  latest_signal: LatestSignalHint | null;
}

// ─── Forecast (B-2g) ──────────────────────────────────────────

export interface HorizonForecast {
  horizon_months: number;
  n_samples: number;
  alpha: number;
  beta: number;
  r_squared: number;
  p_value_approx: number;
  rmse: number;
  hit_rate: number;
  latest_input_yoy: number;
  point_estimate_pct: number;
  ci_low_pct: number;
  ci_high_pct: number;
  sample_warning: boolean;
}

export interface FanChartPoint {
  month_offset: number;
  target_month: string;
  point_estimate_pct: number;
  sigma_pct: number;
  ci_low_pct: number;
  ci_high_pct: number;
}

export interface OOSMetrics {
  train_n: number;
  test_n: number;
  mae: number;
  rmse: number;
  hit_rate: number;
  directional_accuracy: number | null;
}

export interface HistoricalBand {
  horizon_months: number;
  n_windows: number;
  p10_pct: number;
  p50_pct: number;
  p90_pct: number;
}

export interface Verdict {
  color: "green" | "amber" | "red";
  label: string;
  context: string;
  action_hint: string;
  // 1101-01 · 색·아이콘은 이 값으로 고른다 (color red 는 하락·경고 두 뜻) · 배포 사이 잠깐 없을 수 있음
  kind?: "up" | "down" | "warning" | "neutral";
}

export interface RiskReward {
  ratio: number;
  grade: "excellent" | "good" | "weak" | "too_high";
  grade_label: string;
  upside_pct: number;
  downside_pct: number;
}

export interface StopTakeProfit {
  stop_price: number;
  stop_pct: number;
  stop_basis: string;
  take_price: number;
  take_pct: number;
  take_basis: string;
}

export interface HorizonAdvice {
  horizon_months: number;
  verdict: Verdict;
  risk_reward: RiskReward | null;
  stop_take: StopTakeProfit | null;
}

// ─── Confluence (B-2i-a) ──────────────────────────────────────

export interface SignalContribution {
  name: string;
  label: string;
  raw_value: number | null;
  raw_label: string;
  normalized: number;
  weight: number;
  contribution: number;
  detail: string;
  direction: "bullish" | "bearish" | "neutral";
}

export interface Confluence {
  score: number;          // -1 ~ +1
  score_pct: number;      // 0 ~ 100
  direction: "bullish" | "bearish" | "neutral";
  agreement_count: number;
  disagreement_count: number;
  total_signals: number;
  contributions: SignalContribution[];
  grade: string;
  grade_label: string;
  grade_color: "green" | "amber" | "red";
  interpretation: string;
}

export interface TickerConfluence {
  leader: SectorLeader;
  correlation_sign: number;
  latest_data_month: string;
  confluence: Confluence;
}

// ─── Top 10 (B-2j) ────────────────────────────────────────────

export interface Top10Item {
  rank: number;
  ticker: string;
  name: string;
  item: string;
  market_cap_krw: number | null;

  current_price: number;
  entry_price: number | null;      // v2.0: 과열 시 null
  entry_status: string;
  entry_gap_pct: number | null;    // v2.0: 과열 시 null

  point_price: number;
  point_pct: number;
  stop_price: number | null;
  stop_pct: number | null;
  take_price: number | null;
  take_pct: number | null;

  confluence_score: number;
  confidence_stars: string;
  confidence_label: string;
  attractiveness: number;

  horizon_months: number;
  best_r: number | null;
  sample_warning: boolean;

  price_source: "live" | "fallback";
  price_at: string | null;
  price_market_status: string | null;

  // v2.0 진입가 근거 (2026-07-08~)
  high_52w: number;
  low_52w: number;
  pos_52w: number;                 // 0.0 ~ 1.0
  atr14: number;
  ma200: number | null;
  ma200_deviation: number | null;
  overheat: boolean;
  entry_method: string;
}

export interface SectorStatus {
  latest_export_month: string | null;
  latest_report_month: string | null;
  computed_at: string | null;
}

export interface Top10Response {
  items: Top10Item[];
  total_candidates: number;
  computed_at: string;
}

export interface ForecastDisclaimer {
  method: string;
  ci_method: string;
  sample_window: string;
  limitations: string[];
}

export interface TickerForecast {
  leader: SectorLeader;
  correlation_sign: number;
  latest_data_month: string;
  latest_input_yoy: number;
  latest_close_krw: number | null;
  latest_close_date: string | null;
  horizons: HorizonForecast[];
  fan_chart: FanChartPoint[];
  historical_bands: HistoricalBand[];
  advice_by_horizon: HorizonAdvice[];
  oos_metrics: OOSMetrics | null;
  disclaimer: ForecastDisclaimer;

  price_source: "live" | "fallback";
  price_at: string | null;
  price_market_status: string | null;
}

// ─────────────────────────────────────────────
// 메소드
// ─────────────────────────────────────────────

// 1022-10 3단계 · 종목 하나 보기 (/stock/[ticker]) · 계약은 서버 routes/stock.py 와 같다
export interface StockHolding {
  qty: number;
  avg_price: number | null;
  currency: string | null;
  as_of: string | null;
  sold: boolean;
}
// user_judgments 의 실제 열 (backend/api/schemas.py StockJudgment)
export interface StockJudgment {
  id: number;
  ts: string | null;
  page_source: string;
  strategy: string | null;
  thesis_md: string;
  entry_price: number | null;
  invalidation_price: number | null;
  target_price: number | null;
  horizon_days: number;
  qty: number | null;
  result_at_horizon: number | null;
}
export interface StockSignal {
  source: string;
  label: string;
  as_of: string | null;
  summary: string;
  link: string;
  locked: boolean;
  explain?: string | null; // 1119-01 · 뜻 설명
}
// 1119-01 · 임상 완료 예정일 (결과 발표일이 아님) · days_to 음수 = 지남
export interface StockCatalyst {
  nct_id: string;
  phase: string;
  event_date: string;
  days_to: number;
  past: boolean;
}
// 1119-01 · 계속기업 문구 · scope=out 이면 장부에 이 회사 행이 없음 (확인 대상 밖)
export interface StockGoingConcern {
  scope: "checked" | "out" | "unreadable" | "no_cik";
  detail: import("./biotech-display").GoingConcern | null;
}
export interface StockOverview {
  ticker: string;
  market: "KR" | "US";
  name: string | null;
  is_admin: boolean;
  fetched_at: string;
  broker_link: BrokerLinkInfo | null;
  holding: StockHolding | null;
  judgments: StockJudgment[] | null;
  signals: StockSignal[];
  catalysts?: StockCatalyst[] | null; // null = 자료 없음 · 해당 없음 (화면은 그 칸을 숨김)
  going_concern?: StockGoingConcern | null;
  quote_available?: boolean | null; // 바이오 후보 여부 · 국내는 목록에 있는 6자리 코드면 true (1128-01)
  market_label?: "KOSPI" | "KOSDAQ" | "KONEX" | null; // 1128-01 · 국내 시장 이름 (없으면 null) · 1201-02 코넥스 더함
  us_quote_available?: boolean; // 1128-01 ㉣ · 미국 비후보가 이 사이트 저장 목록에 있어 관리자에게 가격 칸을 열 수 있음 (저장 표만 읽은 값)
  company?: StockCompany | null; // 1201-02 · 국내 기업 정보 (공개 자료 · 저장 표) · 미국 · 아직 못 받음은 null
  open_plan?: StockOpenPlan | null; // 1201-02 · 같은 종목의 끝나지 않은 계획 (관리자만 값)
}

// 1201-02 · 국내 기업 정보 · 서버 schemas.StockCompany 와 같은 칸 (값이 없으면 null)
export interface StockCompany {
  name: string | null;
  name_eng: string | null;
  market: string | null;
  dept: string | null;
  industry: string | null;
  products: string | null;
  listing_date: string | null;
  est_date: string | null;
  settle_month: string | null;
  representative: string | null;
  homepage: string | null;
  market_cap_krw: number | null;
  shares: number | null;
  cap_as_of: string | null;
  krx_as_of: string | null;
  dart_as_of: string | null;
}

export interface StockOpenPlan {
  id: number;
  state: string;
}

// 1022-10 4단계 · 오늘 (홈) · 계약은 서버 routes/today.py 와 같다
export interface TodaySafety {
  live_enabled: boolean;
  sniper_enabled: boolean;
  kill_switch_active: boolean;
  kill_switch_sell_allowed?: boolean;  // 1105-05 · 없으면 서버 기본 (매도 허용)
  order_target: string;
}
export interface TodayFailure {
  title: string;
  category: string;
  at: string;
  count: number;
}
export interface TodayJudgmentDue {
  id: number;
  ticker: string;
  name?: string | null;
  strategy: string | null;
  ts: string | null;
  due_date: string;
  overdue: boolean;
}
export interface TodayHoldingAlert {
  symbol: string;
  name?: string | null;
  market: string;
  kind: "stop_hit" | "stop_near" | "deadline";
  price: number | null;
  price_date: string | null;
  price_source: "candle" | "holding";
  invalidation_price: number | null;
  gap_pct: number | null;
  deadline: string | null;
  currency: string | null;
}
export interface TodayCandidateItem {
  ticker: string | null;
  name: string | null;
  note: string | null;
}
export interface TodayCandidateBlock {
  source: string;
  label: string;
  as_of: string | null;
  link: string;
  locked: boolean;
  items: TodayCandidateItem[];
}
export interface TodayResponse {
  is_admin: boolean;
  fetched_at: string;
  today_kst: string;
  safety: TodaySafety | null;
  failures: TodayFailure[] | null;
  failures_scope: string | null;
  judgments_due: TodayJudgmentDue[] | null;
  holding_alerts: TodayHoldingAlert[] | null;
  near_stop_pct: number;
  candidates: TodayCandidateBlock[];
}

export const api = {
  today: () => getWithSession<TodayResponse>(`/today`),
  stock: {
    overview: (ticker: string) => getWithSession<StockOverview>(`/stock/${encodeURIComponent(ticker)}`),
  },
  crazy: {
    // 조회 전부 로그인 필수 (1025-03)
    list: (limit = 10) => getWithSession<CrazyPick[]>(`/crazy?limit=${limit}`),
    byTicker: (ticker: string) => getWithSession<CrazyPick>(`/crazy/${ticker}`),
    history: (days = 7) => getWithSession<CrazyPick[]>(`/crazy/history?days=${days}`),
    summary: () => getWithSession<PickSummary>(`/crazy/summary`),
  },
  moonshot: {
    list: (limit = 3, risk?: RiskLevel) => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (risk) q.set("risk_level", risk);
      return getWithSession<MoonshotPick[]>(`/moonshot?${q.toString()}`);
    },
    byTicker: (ticker: string) => getWithSession<MoonshotPick>(`/moonshot/${ticker}`),
    history: (days = 7) => getWithSession<MoonshotPick[]>(`/moonshot/history?days=${days}`),
    summary: () => getWithSession<PickSummary>(`/moonshot/summary`),
  },
  positions: {
    list: () => get<Position[]>(`/positions`),
    plan: () => getWithSession<PositionsPlanResponse>(`/positions/plan`),
  },
  dashboard: {
    summary: () => getWithSession<DashboardSummary>(`/dashboard`),
    tossAccount: () => getWithSession<TossAccountSnapshot>(`/dashboard/toss-account`),
  },
  settings: {
    list: () => get<Setting[]>(`/settings`),
  },
  menuVisibility: {
    // 1120-01 · GET 은 공개(비로그인 메뉴도 같은 값) · 쓰기 3개는 관리자 쿠키 (알림 설정과 같은 방식)
    list: () => get<MenuVisibilityResponse>(`/menu-visibility`),
    update: (key: string, visible: boolean) =>
      putWithToken<MenuVisibilityResponse>(`/menu-visibility/${key.replace(/^\//, "")}`, "", { visible }),
    applyRecommended: () => postWithToken<MenuVisibilityResponse & { applied: number }>(`/menu-visibility/apply-recommended`, ""),
    showAll: () => postWithToken<MenuVisibilityResponse>(`/menu-visibility/show-all`, ""),
  },
  notifications: {
    list: () => getWithSession<NotificationSettingRow[]>(`/notifications/settings`),
    update: (category: string, patch: NotificationSettingPatch) =>
      putWithToken<NotificationSettingRow>(`/notifications/settings/${encodeURIComponent(category)}`, "", patch),
    applyRecommended: () => postWithToken<{ applied: number }>(`/notifications/settings/apply-recommended`, ""),
    log: (category: string, limit = 10) =>
      getWithSession<NotificationLogItem[]>(`/notifications/log?category=${encodeURIComponent(category)}&limit=${limit}`),
  },
  logs: {
    list: (limit = 50, hours = 24, module?: string) => {
      const q = new URLSearchParams({
        limit: String(limit),
        hours: String(hours),
      });
      if (module) q.set("module", module);
      return get<LogEntry[]>(`/logs?${q.toString()}`);
    },
  },
  sectorLeaders: {
    items: () => get<SectorItemSummary[]>(`/sector-leaders/`),
    status: () => get<SectorStatus>(`/sector-leaders/status`),
    itemDetail: (item: string, topN = 3) =>
      get<SectorItemDetail>(
        `/sector-leaders/items/${encodeURIComponent(item)}?top_n=${topN}`,
      ),
    tickerDetail: (ticker: string, item?: string) => {
      const q = item ? `?item=${encodeURIComponent(item)}` : "";
      return get<TickerDetail>(`/sector-leaders/tickers/${ticker}${q}`);
    },
    tickerAnalysis: (ticker: string, item?: string) => {
      const q = item ? `?item=${encodeURIComponent(item)}` : "";
      return get<TickerAnalysis>(
        `/sector-leaders/tickers/${ticker}/analysis${q}`,
      );
    },
    // 1201-03 · 분석 그림 아래 월 거래량 (로그인 전용 · 저장된 KRX 일봉 합계)
    tickerMonthlyVolume: (ticker: string) =>
      getWithSession<TickerMonthlyVolume>(`/sector-leaders/tickers/${encodeURIComponent(ticker)}/monthly-volume`),
    tickerForecast: (ticker: string, item?: string, horizons = "1,3,6") => {
      const params = new URLSearchParams({ horizons });
      if (item) params.set("item", item);
      return get<TickerForecast>(
        `/sector-leaders/tickers/${ticker}/forecast?${params.toString()}`,
      );
    },
    tickerConfluence: (ticker: string, item?: string) => {
      const q = item ? `?item=${encodeURIComponent(item)}` : "";
      return get<TickerConfluence>(
        `/sector-leaders/tickers/${ticker}/confluence${q}`,
      );
    },
    top10: (limit = 10) =>
      get<Top10Response>(`/sector-leaders/top10?limit=${limit}`),
  },
  memeWatch: {
    top: (limit = 20, market?: "US" | "KRX") => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (market) q.set("market", market);
      return get<MemeWatchTopResponse>(`/meme-watch/top?${q.toString()}`);
    },
    scoreHistory: (ticker: string, hours = 24) =>
      get<MemeScoreHistoryResponse>(
        `/meme-watch/tickers/${encodeURIComponent(ticker)}/history?hours=${hours}`,
      ),
    outcomes: {
      summary: (horizon = 5) => getWithSession<MemeOutcomesSummary>(`/meme-watch/outcomes/summary?horizon=${horizon}`),
      recent: (limit = 50) => getWithSession<MemeOutcomesRecent>(`/meme-watch/outcomes/recent?limit=${limit}`),
    },
    vip: {
      status: () => getWithSession<VipStatus>(`/meme-watch/vip/status`),
      getConfig: () => getWithSession<VipConfig>(`/meme-watch/vip/config`),
      patchConfig: (body: VipConfigPatch) =>
        patch<VipConfigPatchResponse>(`/meme-watch/vip/config`, body),
    },
    activist: {
      status: () => get<ActivistStatusResponse>(`/meme-watch/activist/status`),
      wolfPacks: () => get<ActivistWolfPacksResponse>(`/meme-watch/activist/wolf-packs`),
      universe: () => get<ActivistUniverseResponse>(`/meme-watch/activist/universe`),
      patchUniverse: (entry: ActivistUpsert) =>
        patch<ActivistUniverseMutateResponse>(`/meme-watch/activist/universe`, entry),
      deleteUniverse: async (key: string) => {
        const res = await fetch(`${BASE}/meme-watch/activist/universe/${encodeURIComponent(key)}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`DELETE universe/${key} failed: ${res.status}`);
        return res.json() as Promise<ActivistUniverseMutateResponse>;
      },
    },
  },
  superSignals: {
    list: (limit = 30) => get<SuperSignalRow[]>(`/super-signals?limit=${limit}`),
    hits: (opts?: { ticker?: string; days?: number; limit?: number }) => {
      const q = new URLSearchParams();
      if (opts?.ticker) q.set("ticker", opts.ticker);
      if (opts?.days) q.set("days", String(opts.days));
      if (opts?.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<SignalHitRow[]>(`/super-signals/hits${qs ? `?${qs}` : ""}`);
    },
    promote: () =>
      post<{ count: number; results: unknown[] }>(`/super-signals/promote`),
  },
  backtest: {
    run: (opts: {
      days?: number;
      sources?: string[];
      tickers?: string[];
      holding_days?: number;
      take_profit_pct?: number;
      stop_loss_pct?: number;
    }) => post<BacktestReport>(`/backtest/run`, opts),
  },
  // 1025-08 · 토스 실계좌 보유 + 보유 일수 · 최고가 대비 (관리자 · 쿠키)
  account: {
    holdings: () => getWithSession<AccountHoldingsResponse>(`/account/holdings`),
    // 1108-02 · 보유 종목 사실 (DB 만 읽음) + 보유 성격 바꾸기 (long · short · unset)
    swing: () => getWithSession<SwingResponse>(`/account/swing`),
    // 1110-02 · VIP 적자 종목 탭 (토스 보유 조회 1번 + DB)
    vip: () => getWithSession<VipTabsResponse>(`/account/vip`),
    // 1206-01 ㉡ ① · 손실 종목 탭 (토스 + ISA 캡처 · 금액 없음)
    loss: () => getWithSession<LossResponse>(`/account/loss`),
    // 3단계 · 본문 {horizon, deadline?, memo?} — 보내지 않은 칸은 그대로 · deadline null = 기본값 · memo "" = 지움
    setHorizon: (
      market: string,
      ticker: string,
      body: { horizon: "long" | "short" | "unset"; deadline?: string | null; memo?: string },
    ) =>
      patchWithToken<{ market: string; ticker: string; horizon: string | null; deadline?: string | null; memo?: string | null }>(
        `/account/swing/${market}/${encodeURIComponent(ticker)}`, "", body),
  },
  // 1025-06 · 토스증권 이동 주소 (공개 읽기 · 관리자 수정)
  brokerLinks: {
    get: (symbols: string[]) =>
      get<{ links: BrokerLinkInfo[] }>(`/broker-links?symbols=${encodeURIComponent(symbols.join(","))}`),
    codes: () => getWithSession<{ codes: TossStockCodeRow[] }>(`/broker-links/codes`),
    put: (symbol: string, body: { toss_url: string | null; verified: boolean }) =>
      putWithToken<TossStockCodeRow>(`/broker-links/${encodeURIComponent(symbol)}`, "", body),
  },
  sniper: {
    status: () => get<SniperStatus>(`/sniper/status`),
    // 1025-01 · /lab/execution 에서 옮김 · 인증 라우트라 쿠키를 보내는 헬퍼
    killSwitch: {
      status: () => getWithSession<KillSwitchStatus>(`/sniper/kill-switch/status`),
      activate: (reason: string, sellAllowed = true, actor = "user:manual") =>
        postWithToken<{ active: boolean; reason: string; activated_by: string; sell_allowed: boolean }>(
          `/sniper/kill-switch`, "", { reason, actor, sell_allowed: sellAllowed },
        ),
      deactivate: (actor = "user:manual") =>
        delWithToken<{ active: boolean; deactivated_by: string }>(`/sniper/kill-switch?actor=${encodeURIComponent(actor)}`, ""),
    },
    params: () => get<SniperParams>(`/sniper/params`),
    universe: (opts?: { squeeze_only?: boolean; limit?: number }) => {
      const q = new URLSearchParams();
      if (opts?.squeeze_only) q.set("squeeze_only", "true");
      if (opts?.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<{ size: number; items: SniperUniverseItem[] }>(
        `/sniper/universe${qs ? `?${qs}` : ""}`,
      );
    },
    signals: (opts?: { hours?: number; limit?: number }) => {
      const q = new URLSearchParams();
      if (opts?.hours) q.set("hours", String(opts.hours));
      if (opts?.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<SniperSignalRow[]>(
        `/sniper/signals/recent${qs ? `?${qs}` : ""}`,
      );
    },
    candidates: (top_n = 10) =>
      get<SniperCandidateRow[]>(`/sniper/candidates?top_n=${top_n}`),
    updateParams: (token: string, updates: Partial<SniperParams>) =>
      putWithToken<{ ok: boolean; params: SniperParams }>(
        `/sniper/params`,
        token,
        updates,
      ),
    refreshUniverse: (token: string) =>
      postWithToken<{ total: number; passed: number; squeeze: number; refreshed_at: string }>(
        `/sniper/universe/refresh`,
        token,
      ),
    manualEntry: (token: string, ticker: string, broker: "paper" | "toss" = "paper") =>
      postWithToken<{
        ok: boolean;
        reason: string | null;
        order_uuid: string | null;
        entry_price: number | null;
        filled_qty: number;
        candidate_passed: boolean;
        candidate_reject_reason: string | null;
      }>(`/sniper/entry`, token, { ticker, broker }),
  },
  watchlist: {
    list: (trade_date?: string) => {
      const qs = trade_date ? `?trade_date=${encodeURIComponent(trade_date)}` : "";
      return get<{ trade_date: string; size: number; items: WatchlistItem[] }>(
        `/watchlist${qs}`,
      );
    },
    signals: (opts: { trade_date?: string; hours?: number; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.trade_date) q.set("trade_date", opts.trade_date);
      if (opts.hours) q.set("hours", String(opts.hours));
      if (opts.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<{ count: number; items: WatchlistSignal[] }>(
        `/watchlist/signals${qs ? `?${qs}` : ""}`,
      );
    },
    dates: () => get<string[]>(`/watchlist/dates`),
    sources: () => get<{ sources: WatchlistSourceStatus[]; score_version?: string | null }>(`/watchlist/sources`),
    finalize: (token: string, opts: { trade_date?: string; top_n?: number } = {}) =>
      postWithToken<{
        trade_date: string;
        signals_read: number;
        candidates_scored: number;
        locked_kept: number;
        auto_picked: number;
        written: number;
        top_n: number;
      }>(`/watchlist/finalize`, token, opts),
    addManual: (
      token: string,
      opts: { ticker: string; trade_date?: string; name?: string },
    ) =>
      postWithToken<{ id: number; ticker: string; trade_date: string; locked: boolean }>(
        `/watchlist/manual`,
        token,
        opts,
      ),
    toggleLock: (token: string, id: number, locked: boolean) =>
      patchWithToken<{ id: number; locked: boolean }>(
        `/watchlist/${id}/lock`,
        token,
        { locked },
      ),
    remove: (token: string, id: number) =>
      delWithToken<{ deleted: boolean; id: number }>(`/watchlist/${id}`, token),
    report: (days = 30) =>
      get<WatchlistReport>(`/watchlist/report?days=${days}`),
  },
  powderkeg: {
    disclaimer: () => get<{ disclaimer: string }>(`/powderkeg/disclaimer`),
    list: (opts: { run_id?: string; status?: string; limit?: number; union_last_n_runs?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.run_id) q.set("run_id", opts.run_id);
      if (opts.status) q.set("status", opts.status);
      if (opts.limit) q.set("limit", String(opts.limit));
      if (opts.union_last_n_runs) q.set("union_last_n_runs", String(opts.union_last_n_runs));
      const qs = q.toString();
      return get<PowderKegListResponse>(`/powderkeg/list${qs ? `?${qs}` : ""}`);
    },
    events: (opts: { ticker?: string; event_type?: string; hours?: number; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.ticker) q.set("ticker", opts.ticker);
      if (opts.event_type) q.set("event_type", opts.event_type);
      if (opts.hours) q.set("hours", String(opts.hours));
      if (opts.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<PowderKegEventsResponse>(`/powderkeg/events${qs ? `?${qs}` : ""}`);
    },
    report: (event_type: string) =>
      get<PowderKegReport>(`/powderkeg/report/${event_type}`),
    tickerDetail: (ticker: string) =>
      get<PowderKegTickerDetail>(`/powderkeg/ticker/${ticker}/detail`),
    tickets: (opts: { status?: string; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.status) q.set("status", opts.status);
      if (opts.limit) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<PowderKegTicketsResponse>(`/powderkeg/tickets${qs ? `?${qs}` : ""}`);
    },
    runScreener: (token: string, tickers: string[], year = 2026, universe_type: string = "custom") =>
      postWithToken<{ run_id: string; total: number; passed: number; rejected: number; cash_suspect?: number; universe_type?: string; universe_size?: number }>(
        `/powderkeg/screener/run`, token, { tickers, year, universe_type },
      ),
    processTriggers: (token: string) =>
      postWithToken<Record<string, number>>(`/powderkeg/triggers/process`, token),
    runBacktest: (token: string, event_type: string) =>
      postWithToken<PowderKegReport>(`/powderkeg/backtest/${event_type}`, token),
    approveTicket: (token: string, id: number, approver: string) =>
      patchWithToken<{ id: number; status: string }>(
        `/powderkeg/ticket/${id}/approve`, token, { approver },
      ),
    rejectTicket: (token: string, id: number, reason: string) =>
      patchWithToken<{ id: number; status: string }>(
        `/powderkeg/ticket/${id}/reject`, token, { reason },
      ),
    // 리스트 편집 (P7-2 UI 편집)
    toggleListLock: (token: string, id: number, locked: boolean) =>
      patchWithToken<{ id: number; locked: boolean }>(
        `/powderkeg/list/${id}/lock`, token, { locked },
      ),
    setListNote: (token: string, id: number, note: string) =>
      patchWithToken<{ id: number; user_note: string | null }>(
        `/powderkeg/list/${id}/note`, token, { note },
      ),
    removeListItem: (token: string, ticker: string, reason: string, run_id?: string) =>
      postWithToken<{ deleted: number; run_id: string; snapshot: Record<string, unknown> }>(
        `/powderkeg/admin/list/remove`, token, { ticker, reason, run_id },
      ),
    addManualToList: (token: string, opts: { ticker: string; note?: string; run_id?: string }) =>
      postWithToken<{ id: number; ticker: string; name: string; run_id: string; locked: boolean }>(
        `/powderkeg/list/manual`, token, opts,
      ),
    migrateSchema: (token: string) =>
      postWithToken<{ applied: string[]; errors: string[] }>(
        `/powderkeg/admin/migrate-schema`, token,
      ),
    lowPbrCandidates: (opts: { max_pbr?: number; market?: string; min_market_cap?: number; max_market_cap?: number; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.max_pbr != null) q.set("max_pbr", String(opts.max_pbr));
      if (opts.market) q.set("market", opts.market);
      if (opts.min_market_cap != null) q.set("min_market_cap", String(opts.min_market_cap));
      if (opts.max_market_cap != null) q.set("max_market_cap", String(opts.max_market_cap));
      if (opts.limit != null) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<{
        count: number;
        snapshot_date: string;
        items: { ticker: string; name: string; pbr: number; market_cap: number; pbr_source: string }[];
      }>(`/powderkeg/candidates/low-pbr${qs ? `?${qs}` : ""}`);
    },
    listFunnel: (run_id?: string) => {
      const qs = run_id ? `?run_id=${encodeURIComponent(run_id)}` : "";
      return get<{
        run_id: string | null;
        universe_size: number;
        data_incomplete: number;
        evaluable: number;
        per_condition: { id: string; label: string; passed: number; failed: number; missing: number }[];
        final_passed: number;
        cash_suspect: number;
        rejected: number;
      }>(`/powderkeg/list/funnel${qs}`);
    },
    // P4-1 · Provenance + Run diff
    tickerProvenance: (ticker: string) =>
      get<PowderKegProvenanceResponse>(`/powderkeg/ticker/${ticker}/provenance`),
    runDiffLatest: (ticker: string, limit = 50) =>
      get<PowderKegRunDiffLatestResponse>(`/powderkeg/run-diff/latest?ticker=${encodeURIComponent(ticker)}&limit=${limit}`),
    runDiffSummary: (run_id?: string) => {
      const qs = run_id ? `?run_id=${encodeURIComponent(run_id)}` : "";
      return get<PowderKegRunDiffSummaryResponse>(`/powderkeg/run-diff/summary${qs}`);
    },
  },
};

// ─────────────────────────────────────────────
// Admin API helpers — Phase D 주 7 (2026-07-31)
// 쿠키 세션(sniper_session) 우선 · token 인자는 하위 호환용(빈 문자열 허용).
// credentials: "include" 로 httpOnly 쿠키 자동 전송.
// ─────────────────────────────────────────────

function adminHeaders(token?: string): HeadersInit {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (token && token.length > 0) h["X-API-Token"] = token;
  return h;
}

async function putWithToken<T>(path: string, token: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: adminHeaders(token),
    credentials: "include",
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API PUT ${path} failed: ${res.status} · ${await res.text()}`);
  return res.json();
}

async function patchWithToken<T>(path: string, token: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PATCH",
    headers: adminHeaders(token),
    credentials: "include",
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API PATCH ${path} failed: ${res.status} · ${await res.text()}`);
  return res.json();
}

async function delWithToken<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "DELETE",
    headers: adminHeaders(token),
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API DELETE ${path} failed: ${res.status} · ${await res.text()}`);
  return res.json();
}

async function postWithToken<T>(path: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: adminHeaders(token),
    credentials: "include",
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API POST ${path} failed: ${res.status} · ${await res.text()}`);
  return res.json();
}

// ─────────────────────────────────────────────
// Execution Layer 타입 (v2 트랙 C · Phase 1)
// ─────────────────────────────────────────────

export interface ThresholdSet {
  take_profit_pct: number | null;
  stop_loss_pct: number | null;
  trailing_arm_pct: number | null;
  trailing_giveback_pct: number | null;
}

export interface RiskBudget {
  per_ticker_max_pct: number;
  daily_loss_limit: number;
  ticker_dd_limit: number;
}

export interface ExecutionParams {
  global: ThresholdSet;
  risk_budget: RiskBudget;
  tickers: Record<string, ThresholdSet>;
  signals: Record<string, ThresholdSet>;
}

export interface KillSwitchStatus {
  active: boolean;
  reason: string | null;
  activated_at: string | null;
  activated_by: string | null;
  deactivated_at: string | null;
  deactivated_by: string | null;
  /** 1105-02 · 켜진 동안 보유 종목 매도 허용 (옛 서버는 없음 → 허용으로 봄) */
  sell_allowed?: boolean;
}

export interface ExecutionStatus {
  execution_enabled: boolean;
  broker: string;
  kill_switch: KillSwitchStatus;
}

export interface PaperPosition {
  qty: number;
  avg_price: number;
  currency: string;
}

export interface PaperState {
  cash_krw: number;
  cash_usd: number;
  fx_usd_krw: number;
  positions: Record<string, PaperPosition>;
  pending_orders: Record<string, unknown>;
  filled_orders: Record<string, unknown>;
  idempotency: Record<string, unknown>;
  order_seq: number;
  synced_at: string | null;
  synced_from: string;
}

export interface MarketWindow {
  start: string;
  end: string;
}

export interface MarketWindowSet {
  state: "closed" | "pre_market" | "regular" | "after_hours" | "halt";
  pre_market: MarketWindow | null;
  regular_market: MarketWindow | null;
  after_market: MarketWindow | null;
}

export interface MarketStatus {
  KR: MarketWindowSet;
  US: MarketWindowSet;
}

// ─────────────────────────────────────────────
// Sniper 타입 (Sprint 1)
// ─────────────────────────────────────────────
export interface SniperParams {
  seed_cap_krw: number;
  per_order_krw: number;
  max_concurrent_positions: number;
  trailing_giveback_pct: number;
  hard_stop_loss_pct: number;
  daily_loss_limit_pct: number;
  weekly_loss_limit_pct: number;
  active_start_kst: string;
  active_end_kst: string;
  force_close_enabled: boolean;
  force_close_kst: string;
  universe_market_cap_min_krw: number;
  universe_market_cap_max_krw: number;
  universe_adv_20d_min_krw: number;
  universe_float_max_shares: number;
  universe_price_min_krw: number;
  universe_squeeze_float_max: number;
  tape_score_threshold: number;
  rank_velocity_z_min: number;
  trades_intensity_z_min: number;
  orderbook_z_min: number;
  score_weight_rank: number;
  score_weight_trades: number;
  score_weight_orderbook: number;
  entry_return_min_pct: number;
  entry_return_max_pct: number;
  sustained_rise_min_sec: number;
  same_ticker_daily_limit: number;
  rank_target_min: number;
  rank_target_max: number;
  poll_rankings_sec: number;
  poll_trades_sec: number;
  poll_orderbook_sec: number;
  poll_trailing_price_sec: number;
  enabled: boolean;
  watchlist_min_composite_score: number;
  watchlist_chase_max_change_pct: number;
}

export interface TossStockCodeRow {
  symbol: string;
  name?: string | null;
  toss_code: string | null;
  list_date: string | null;
  source: "api" | "manual";
  verified: boolean;
  updated_at: string | null;
}

export interface SniperStatus {
  live_enabled: boolean;
  sniper_enabled: boolean;
  kill_switch_active: boolean;
  /** 1105-02 · Kill Switch 켜진 동안 보유 종목 매도 허용 (옛 서버는 없음 → 허용) */
  kill_switch_sell_allowed?: boolean;
  order_target?: "paper" | "toss";
  signal_router_enabled?: boolean; // 1025-07 · 셋째 자동 경로 (EXECUTION_ENABLED)
  universe_size: number;
  seed_cap_krw: number;
  per_order_krw: number;
  max_concurrent_positions: number;
  trailing_giveback_pct: number;
  hard_stop_loss_pct: number;
  active_window_kst: { start: string; end: string };
  force_close_enabled: boolean;
  force_close_kst: string;
  watchlist_execute?: {
    enabled: boolean;
    start_kst: string;
    end_kst: string;
    gap_min_pct: number;
    gap_max_pct: number;
    min_composite_score: number;
    use_rankings_confirm: boolean;
  };
}

export interface SniperUniverseItem {
  ticker: string;
  name: string;
  close_price: number | null;
  market_cap_krw: number | null;
  shares: number | null;
  amount_today: number | null;
  is_squeeze: boolean;
}

export interface SniperSignalRow {
  id: number;
  ticker: string;
  name?: string | null;
  detected_at: string | null;
  tape_score: number | null;
  rank_velocity: number | null;
  trades_intensity: number | null;
  orderbook_imbalance: number | null;
  entry_order_uuid: string | null;
  entry_price: number | null;
  exit_order_uuid: string | null;
  exit_price: number | null;
  peak_price: number | null;
  pnl_pct: number | null;
  reason: string | null;
}

export interface SniperCandidateRow {
  ticker: string;
  name: string;
  tape_score: number;
  rank_velocity_score: number;
  trades_intensity_score: number;
  orderbook_score: number;
  last_price: number;
  return_pct: number | null;
  candidate: boolean;
  reject_reason: string | null;
}

export interface BacktestSourceStats {
  trades: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_return_pct: number;
  total_return_pct: number;
}

export interface BacktestTrade {
  ticker: string;
  source: string;
  signal_id: string;
  entry_at: string | null;
  entry_price: number;
  exit_at: string | null;
  exit_price: number | null;
  pnl_pct: number | null;
  reason: string;
}

export interface BacktestReport {
  config: Record<string, unknown>;
  generated_at: string;
  summary: {
    total_trades: number;
    win_rate: number;
    avg_return_pct: number;
    total_return_pct: number;
    max_drawdown_pct: number;
    sharpe: number;
  };
  by_source: Record<string, BacktestSourceStats>;
  by_ticker: Record<string, BacktestSourceStats>;
  trades: BacktestTrade[];
}

export interface SuperSignalRow {
  id: number;
  ticker: string;
  intensity: number;
  sources: string;
  hit_count: number;
  first_hit_at: string | null;
  last_hit_at: string | null;
  promoted_at: string | null;
  order_uuid: string | null;
  oco_id: string | null;
  oco_status: string | null;
  metadata: {
    hits?: Array<{ source: string; signal_id: string; score: number; at: string | null }>;
    oco?: {
      tp_price: string;
      sl_price: string;
      tp_pct: number;
      sl_pct: number;
      entry_price: number;
      request_id: string | null;
    };
  };
}

export interface SignalHitRow {
  id: number;
  ticker: string;
  source: string;
  signal_id: string;
  score: number;
  action: string;
  hit_at: string | null;
}

export interface OrderAuditRow {
  order_uuid: string;
  broker_kind: string;
  broker_order_id: string | null;
  ticker: string;
  side: string;
  order_type: string;
  qty: number;
  price: number | null;
  signal_source: string | null;
  signal_id: string | null;
  status: string;
  filled_qty: number;
  avg_fill_price: number | null;
  total_fee: number;
  error_code: string | null;
  error_message: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string | null;
}

export interface ActivistUpsert {
  key: string;
  name?: string;
  country?: string;
  tier?: number;
  cik?: string;
  corp_code?: string;
  keywords?: string[];
  enabled?: boolean;
}

export interface ActivistUniverseMutateResponse {
  overrides: Record<string, unknown>;
  universe: ActivistUniverseResponse;
}

// ─── Wolf Pack 그룹 ──────────────────────

export interface WolfPackEntry {
  filer_key: string;
  filer_name: string;
  tier: number;
  form: string;
  filing_date: string;
  detected_at: number;
  accession: string;
  intensity_label: string;
}

export interface WolfPackGroup {
  target_ticker: string;
  target_desc: string;
  target_cik: string | null;
  country: string;
  activist_count: number;
  tier1_count: number;
  days_span: number;
  first_entry_at: number;
  latest_entry_at: number;
  intensity_score: number;
  intensity_label: "CRITICAL_PACK" | "STRONG_PACK" | "PACK";
  entries: WolfPackEntry[];
}

export interface ActivistWolfPacksResponse {
  total: number;
  critical_count: number;
  strong_count: number;
  groups: WolfPackGroup[];
}

// ─── Activist Radar ──────────────────────────────────

export type ActivistIntensity =
  | "REGIME_CHANGE"   // Phase D · 13G→13D 태세 전환
  | "CRITICAL"
  | "STRONG"
  | "INSIDER"          // Phase E · 임원 매매
  | "WATCH"
  | "NOTE";

export interface ActivistEventItem {
  id: string;
  country: string;
  filer_key: string;
  filer_name: string;
  filer_cik?: string | null;
  filer_tier?: number | null;
  form: string;
  form_hint?: string;
  action_hint?: string;
  accession: string;
  filing_date: string;
  target_desc: string;
  target_ticker: string | null;
  score: number;
  wolf_pack: string[];
  detected_at: number;
  event_type?: "ACTIVIST" | "REGIME_CHANGE" | "INSIDER";
  filing_detail_url?: string;
  filer_search_url?: string;
  details?: {
    issuer_name?: string;
    issuer_cik?: string;
    issuer_cusip?: string;
    securities_class_title?: string;
    percent_of_class?: number | null;
    aggregate_amount_owned?: number | null;
    amendment_no?: number | null;
    date_of_event?: string;
    transaction_purpose?: string;
    reporting_persons_count?: number;
  };
}

export interface UsInsiderWatchEntry {
  ticker: string;
  cik: string;
  name: string;
}

export interface ActivistStatusResponse {
  universe_size: number;
  universe_us: number;
  universe_kr: number;
  events_total: number;
  insider_watchlist_kr?: string[];
  insider_watchlist_kr_names?: Record<string, string>;   // 1119-02 · 코드 → 종목 이름 (못 찾은 코드는 빠짐)
  insider_watchlist_us?: UsInsiderWatchEntry[];
  buckets: Record<ActivistIntensity, ActivistEventItem[]>;
}

export interface ActivistEntry {
  key: string;
  name: string;
  country: string;
  tier: number;
  cik: string | null;
  corp_code: string | null;
  keywords: string[];
  enabled: boolean;
}

export interface ActivistUniverseResponse {
  activists: ActivistEntry[];
  overrides: Record<string, unknown>;
}

// ─── VIP (P-A) ─────────────────────────────────────────────

export interface VipThresholds {
  tp1_pct: number;
  tp2_pct: number;
  stop_pct: number;
  trail_arm_pct: number;
  trail_giveback_pct: number;
}

export interface VipQuote {
  close_price: number;
  fluctuations_ratio: number;
  compare_to_prev_close: number | null;
  market_status: string;
  over_market_ratio: number | null;
  local_traded_at: string | null;
  stock_name_kor: string | null;
  stock_name_eng: string | null;
  item_logo_url: string | null;
  exchange_name: string | null;
}

export interface VipMarketStats {
  base_price?: string;
  open_price?: string;
  high_price?: string;
  low_price?: string;
  accumulated_trading_volume?: string;
  accumulated_trading_value?: string;
  market_value?: string;
  industry_group_kor?: string;
  high_52w?: string;
  low_52w?: string;
  per?: string;
  eps?: string;
  pbr?: string;
  bps?: string;
  dividend?: string;
  dividend_yield_ratio?: string;
  dividend_at?: string;
  ex_dividend_at?: string;
}

export interface VipUsdKrw {
  rate: number;
  fluctuations_ratio: number;
  source: string;
  fetched_at: number;
}

export interface VipActivistFilingDetails {
  issuer_name?: string;
  issuer_cik?: string;
  issuer_cusip?: string;
  securities_class_title?: string;
  percent_of_class?: number | null;
  aggregate_amount_owned?: number | null;
  amendment_no?: number | null;
  date_of_event?: string;
  transaction_purpose?: string;
  reporting_persons_count?: number;
}

export interface VipActivistFiling {
  accession: string;
  form: string;
  form_hint?: string;
  filing_date: string;
  primary_desc: string;
  primary_doc: string;
  filing_detail_url?: string;
  details?: VipActivistFilingDetails;
}

export interface VipActivistRecent {
  form: string;
  form_hint?: string;
  date: string;
  accession: string;
  desc: string;
  filing_detail_url?: string;
}

export interface VipActivistSection {
  enabled: boolean;
  cik: string;
  name: string;
  keywords: string[];
  filer_search_url?: string;
  latest_target?: VipActivistFiling | null;
  recent_forms?: VipActivistRecent[];
}

export interface VipStatus {
  active: boolean;
  activist_active: boolean;
  ticker: string;
  company_name: string;
  tag: string;
  avg_price: number;
  qty: number;
  thresholds: VipThresholds;
  trail_armed_at: number | null;
  trail_peak_pnl: number | null;
  sent_events: Record<string, number>;
  activist_last_accession: string | null;
  is_us_regular_hours: boolean;
  quote?: VipQuote;
  market_stats?: VipMarketStats;
  usd_krw?: VipUsdKrw;
  pnl?: number;
  activist: VipActivistSection;
}

export interface VipConfig {
  ticker: string;
  company_name: string;
  tag: string;
  activist: {
    enabled: boolean;
    cik: string;
    name: string;
    keywords: string[];
  };
  overrides: Record<string, unknown>;
}

export interface VipConfigPatch {
  activist?: {
    enabled?: boolean;
    cik?: string;
    name?: string;
    keywords?: string[];
  };
}

export interface VipConfigPatchResponse {
  overrides: Record<string, unknown>;
  config: VipConfig;
}

// ─── Meme Watch (Phase 1e) ────────────────────────────────────

export interface MemeSignalContribution {
  name: string;          // social / volume / oversold / short / catalyst
  label: string;
  raw_value: number | null;
  raw_label: string;
  normalized: number;
  weight: number;
  contribution: number;
  detail: string;
}

export interface MemeIntensity {
  intensity: number;
  label: string;   // ERUPTING / SURGING / RISING / STABILIZING / FLAT
  emoji: string;   // 🌋 / 🚀 / 📈 / 〰️ / 💤
  return_1d: number | null;
  return_5d: number | null;
  acceleration: number | null;
  volume_ratio: number | null;
  score_delta_24h: number | null;
  time_in_blazing_7d: number;
  mention_velocity_30m: number | null;    // Phase 5
  sample_days: number;
}

export interface MemeScoreHistoryPoint {
  snapshot_at: string;   // ISO
  score: number;
  label: string;
  active_signals: number;
}

export interface MemeScoreHistoryResponse {
  ticker: string;
  points: MemeScoreHistoryPoint[];
  hours: number;
}

export interface MemeScoreItem {
  ticker: string;
  name: string | null;
  market: string | null;
  sector: string | null;
  market_cap: number | null;

  score: number;
  label: string;     // BLAZING / HOT / WATCH / OBSERVE / SLEEP
  emoji: string;

  active_signals: number;
  strongest_signal: string;
  confidence_label: string;
  sample_warning: boolean;
  contributions: MemeSignalContribution[];
  current_price: number | null;
  return_1d_pct: number | null;
  intensity: MemeIntensity | null;
}

export interface MemeWatchTopResponse {
  items: MemeScoreItem[];
  total: number;
  computed_at: string;
  sources_status: Record<string, string>;  // ok / blocked / off (1102-06 · 수집 끔)
}

// ─────────────────────────────────────────────
// Watchlist 타입 (Sprint 2 · 마감후 예측)
// ─────────────────────────────────────────────
export interface WatchlistItem {
  id: number;
  trade_date: string;      // YYYY-MM-DD
  ticker: string;
  name: string | null;
  rank: number;
  composite_score: number;
  news_score: number;
  board_score: number;
  youtube_score: number;
  event_score: number;
  prev_day_score: number;
  score_version?: string | null;       // 수동 lock 행은 null
  evidence?: WatchlistEvidence | null; // 수동 lock 행은 null
  source_breakdown: Record<string, { count: number; intensity_sum: number }> | null;
  locked: boolean;
  added_by: string;        // "auto" | "user"
  created_at: string | null;
  updated_at: string | null;
}

// 1030-04 · 칸별 근거 (backend/discovery/watchlist/evidence.py)
export interface WatchlistRankEvidence {
  source: string;
  label: string;
  rank: number | null;
  prev_rank: number | null;
  is_new: boolean;
  change_rate_pct: number | null;
}
export interface WatchlistEvidence {
  news: {
    count: number;
    publishers: number;
    articles: { title: string; source: string; url: string | null; published: string | null }[];
  };
  interest: WatchlistRankEvidence[];
  youtube: { count: number; videos: { title: string; source: string }[] };
  event: { source: string; title: string }[];
  caution: { title: string }[];
  prev_day: WatchlistRankEvidence[];
}

// 1030-02 · 칸별 수집 상태 (키·주소 값은 오지 않음)
export interface WatchlistSourceStatus {
  key: "news" | "board" | "youtube" | "event" | "prev_day";
  label: string;
  collecting: boolean;
  note: string;
  last_signal_at: string | null;
  last_saved_at?: string | null;
}

export interface WatchlistSignal {
  id: number;
  ticker: string;
  name?: string | null;
  source: string;          // news_yhap · board_naver · youtube_shuka 등
  signal_type: string;     // headline · board_post_velocity · video_upload 등
  intensity: number;
  payload: Record<string, unknown> | null;
  detected_at: string | null;
  trade_date: string;
}

export interface WatchlistReportCheck {
  name: string;
  target: string;
  actual: string;
  passed: boolean;
}

export interface WatchlistReport {
  since: string;
  window_days: number;
  closed_trades: number;
  metrics: {
    total_trades: number;
    wins: number;
    losses: number;
    win_rate: number;
    avg_pnl_pct: number;
    avg_win_pct: number;
    avg_loss_pct: number;
    max_win_pct: number;
    max_loss_pct: number;
    mdd_pct: number;
    r_r_ratio: number;
    reason_breakdown: Record<string, number>;
  };
  checks: WatchlistReportCheck[];
  total_pass: boolean;
}

// ─────────────────────────────────────────────
// Powder Keg 타입 (Phase 7 · 화약고 스크리너)
// ─────────────────────────────────────────────
export interface PowderKegListItem {
  id: number;
  ticker: string;
  name: string | null;
  status: string;                // passed / rejected / cash_suspect
  net_cash_ratio: number | null;
  piotroski_f_score: number | null;
  owner_pct: number | null;
  treasury_pct: number | null;
  pbr: number | null;
  dividend_payout: number | null;
  conditions: Record<string, boolean> | null;
  reject_reasons: string | null;
  locked: boolean;
  added_by: string;                // auto | user
  user_note: string | null;
  auto_note: string | null;    // v1.36 · P5-1 · Tier 1/2_near 자동 승격 근거
  created_at: string | null;
  // v1.14 · 강건성 (리뷰어 지적 #5)
  robustness_score?: number | null;      // 0.0 ~ 1.0 · min margin
  robustness_grade?: string | null;      // strong / moderate / borderline / at_risk
  condition_margins?: Record<string, number>;
  // v1.20 티어제 · v1.29 3차 리뷰 P1 · 3상태 분리
  tier?: string;                          // tier_1_passed / tier_2_near / tier_2_needs_data / tier_3_watch / cash_suspect / rejected
  conditions_passed?: number;             // True 로 판정된 조건 수 (0-10)
  failed_conditions?: string[];           // 실 실패(False) 조건 id 리스트
  missing_conditions?: string[];          // v1.29 · 데이터 부족(None) 조건 id 리스트
}

export interface PowderKegListResponse {
  disclaimer: string;
  run_id: string | null;
  count: number;
  items: PowderKegListItem[];
  source_run_ids?: string[];       // v1.49 · P2-3 · union 병합 소스 run 목록
  union_last_n_runs?: number;      // v1.49 · P2-3 · 요청된 병합 수
}

// v1.36 · P5-2 · 종목 상세 (팝업)
export interface PowderKegTickerDetail {
  disclaimer: string;
  ticker: string;
  name: string;
  list_item: {
    id: number;
    status: string;
    conditions: Record<string, boolean | null> | null;
    reject_reasons: string | null;
    locked: boolean;
    user_note: string | null;
    run_id: string | null;
    created_at: string | null;
  } | null;
  financials_3y: Array<{
    reference_date: string;
    release_date: string | null;
    cash_and_equivalents: number | null;
    short_term_investments: number | null;
    total_debt: number | null;
    contract_liabilities: number | null;
    total_equity: number | null;
    revenue: number | null;
    operating_income: number | null;
    net_income: number | null;
    interest_income: number | null;
    audit_opinion: string | null;
  }>;
  shareholder: {
    reference_date: string;
    major_pct: number | null;
    related_pct: number | null;
    treasury_pct: number | null;
  } | null;
  market: {
    snapshot_date: string;
    market: string | null;
    close_price: number | null;
    market_cap: number | null;
    pbr: number | null;
    avg_daily_amount_60d: number | null;
  } | null;
  events: Array<{
    id: number;
    event_type: string;
    kind: "A" | "B";
    source: string;
    title: string;
    url: string | null;
    detected_at: string | null;
    release_date: string | null;
    action_taken: string | null;
  }>;
  external_links: {
    krx_chart: string;
    naver_finance: string;
    daum_finance: string;
    dart_corp: string;
  };
}

export interface PowderKegEventItem {
  id: number;
  ticker: string;
  name?: string | null;
  event_type: string;            // A1~A6 · B1~B3
  kind: "A" | "B";
  source: string;
  source_id: string | null;
  title: string;
  url: string | null;
  detected_at: string | null;
  release_date: string | null;
  confidence: number | null;
  needs_human_review: boolean;
  action_taken: string | null;
  validated: boolean;
}

export interface PowderKegEventsResponse {
  disclaimer: string;
  count: number;
  items: PowderKegEventItem[];
}

export interface PowderKegWindowStats {
  label: string;
  n: number;
  mean_return: number;
  median_return: number;
  win_rate: number;
  std: number;
  t_stat: number;
  max_return: number;
  min_return: number;
}

export interface PowderKegReport {
  disclaimer: string;
  event_type: string;
  aggregate: {
    event_type: string;
    total_events: number;
    valid_events: number;
    per_window: Record<string, PowderKegWindowStats>;
    error_counts: Record<string, number>;
  };
  decision: {
    event_type: string;
    validated: boolean;
    reasons: string[];
    tested_windows: string[];
    passing_window: string | null;
  };
  updated_rows: number;
}

export interface PowderKegTicket {
  id: number;
  event_id: number;
  ticker: string;
  proposed_qty: number;
  proposed_price: number | null;
  invalidation_price: number;
  invalidation_logic: string;
  status: string;               // pending/approved/rejected/executed
  approver: string | null;
  approved_at: string | null;
  created_at: string | null;
  holding_days_max: number;
  executed_order_uuid: string | null;
}

export interface PowderKegTicketsResponse {
  disclaimer: string;
  count: number;
  items: PowderKegTicket[];
}

// P4-1 · Provenance + Run diff
export interface PowderKegProvenanceItem {
  condition_key: string;
  value: unknown | null;
  collector: string;
  description: string;
  collected_at: string | null;
}

export interface PowderKegProvenanceResponse {
  disclaimer: string;
  ticker: string;
  run_id: string | null;
  provenance: PowderKegProvenanceItem[];
  collector_freshness: Record<string, string | null>;
}

export interface PowderKegRunDiffItem {
  run_id: string;
  condition_key: string;
  prev_value: unknown | null;
  curr_value: unknown | null;
  prev_status: string | null;
  curr_status: string | null;
  changed_at: string | null;
  reason_hint: string | null;
}

export interface PowderKegRunDiffLatestResponse {
  disclaimer: string;
  ticker: string;
  items: PowderKegRunDiffItem[];
}

export interface PowderKegRunDiffSummaryItem {
  ticker: string;
  name?: string | null;
  diff_count: number;
  tier_moved: boolean;
  prev_tier: string | null;
  curr_tier: string | null;
  condition_changes: { condition_key: string; prev_status: string | null; curr_status: string | null }[];
}

export interface PowderKegRunDiffSummaryResponse {
  disclaimer: string;
  run_id: string | null;
  run_started_at: string | null;
  run_ended_at: string | null;
  run_trigger: string | null;
  run_git_sha: string | null;
  tier_moved_count: number;
  total_changed_tickers: number;
  items: PowderKegRunDiffSummaryItem[];
}

// 1201-03 · 섹터 분석 그림 아래 월 거래량 (로그인 전용)
export interface TickerMonthlyVolume {
  ticker: string;
  source: string;
  months: { month: string; volume: number | null }[];
}
