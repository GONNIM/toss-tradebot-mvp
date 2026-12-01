// Biotech Radar · 통합 대시보드 (WP72-2 · 2026-09-20 · 정보 구조 activist-radar 정합)
// 참조: docs/plans/biotech/FE-RULES.md · FE-DIFF.md · SITE-ANALYSIS.md
// 골격: frontend/app/activist-radar/page.tsx (KPI 4칸 + 색띠 섹션)
//
// 구조:
// - 상단 KPI 4칸 (StatBox 공용 부품)
// - 색띠 섹션 6개: 소문(sky) · 임원매수(emerald) · 급등경보(rose) · 뉴스통과(amber) · 순위표(slate, 접힘) · 언급(slate)
// - 글 탭 3개 (상태판 · 용어집 · Phase A 최종) 는 하단 나란히 배치 · applyContractToHtml 계약 유지
// - 미로그인: 상단 잠금 배너 1개만 · 섹션·글 숨김
"use client";

import Link from "next/link";
import { StockLink } from "@/components/stock/StockLink";
import { useCallback, useEffect, useState } from "react";
import { BiotechDocsViewer } from "@/components/biotech/BiotechDocsViewer";
import { BiotechSessionControl } from "@/components/biotech/BiotechSessionControl";
import { CatalystTimeline } from "@/components/biotech/CatalystTimeline";
import { StatBox } from "@/components/ui/stat-box";
import { SectionCard } from "@/components/ui/section-card";
import { BiotechTable, BiotechTableColumn } from "@/components/biotech/BiotechTable";
import { BrokerLink, useBrokerLinks } from "@/components/broker/BrokerLink";
import type { BrokerLinkInfo } from "@/lib/broker-link";
import { RumorCard } from "@/components/biotech/RumorCard";
import { Fr6cTable } from "@/components/biotech/Fr6cTable";
import { ReadoutCards } from "@/components/biotech/ReadoutCards";
import { QuoteDetails, QuoteToggleButton, ROW_BUTTON_CLASS } from "@/components/biotech/QuotePanel";
import { ExcludedList } from "@/components/biotech/ExcludedList";
import type { Fr6cCells, ReadoutRow } from "@/lib/biotech-fr6c";
import { SESSION_SLOW_MESSAGE } from "@/lib/auth";
import type { SessionInfo } from "@/lib/auth";
import { LISTING_UNKNOWN, alertCriteria, goingConcernParts, goingConcernSuffix, GOING_CONCERN_LABEL, isSecUrl, cardText, checkedAtLabel, conditionsLine, redditLine, ctgovUrl, exhibitLine, inputLabel, inputsMissingLine, groupForm4, insiderSummary, insiderTxLine, LEAD_LABEL, mcapBadge, mentionSentence, multSentence, refreshLabel, rumorReason, shortName, sortFilterCards, sortLabel, summaryStatus, tickerOrUnknown, trialSentence } from "@/lib/biotech-display";
import type { CardSort, GoingConcern, ListingRow, RedditStatus, Form4Tx, ThemeRank, TrialDisplay } from "@/lib/biotech-display";

// 백엔드 스키마
type RadarRow = {
  rank: number;
  ticker: string;
  name: string;
  mcap_bucket: string;
  mcap_asof?: string;
  mcap_shares_asof?: string;
  score: number;
  state: string;
  news_window: string;
  nct_id?: string;
  phase?: string;
  event_date?: string;
  days_to?: number | null;
  trial?: TrialDisplay;
  factors: { expert: number; crowd: number; near: number; unnoticed: number; risk: number };
  tag_bonus: number;
  // 1114-04 · 1114-05 · 상장 상태 (선택 필드)
  status_known?: boolean;
  fact_line?: string;
  fact_url?: string;
  // 1114-06 · 계속기업 의문 문구 유무 (선택 필드 · 없으면 줄을 그리지 않음)
  going_concern?: GoingConcern | null;
};
type RadarJson = { generated: string; source_csv: string; rows: RadarRow[]; inputs_missing?: string[]; excluded?: ListingRow[]; merging?: ListingRow[] };

type RumorRow = {
  table: string;
  ticker: string;
  name: string;
  mcap_bucket: string;
  days_hint: string;
  detail: string;
  st_24h?: number | null;
  baseline_n?: number | null;
  mcap_asof?: string;
  mcap_shares_asof?: string;
  nct_id?: string;
  phase?: string;
  event_date?: string;
  days_to?: number | null;
  stage?: string;
  trial?: TrialDisplay;
  theme_rank?: ThemeRank;
  mult?: string;
  cik?: string;
  baseline_mean?: number | null;
  form4?: Form4Tx;
};

// WP77 · 급등 브리핑 (수집 사실 + 자동 요약)
type AlertBrief = {
  ticker: string;
  name: string;
  note: string;
  brief_date?: string;
  mentions: { yesterday: number | null; today: number | null; mult: string; mean?: number | null; reddit_today: number; history: { date: string; apewisdom_24h: number; reddit_matches: number }[] };
  reddit: { title: string; link: string; updated: string }[];
  reddit_time_checked?: boolean;
  sec_8k: { filing_date: string; items: string; description: string; url: string; ex99_1_title: string; ex99_1_lead?: string; ex99_1_url?: string; ex99_1_status?: string }[];
  sec_status: string;
  form4: { available: boolean; n?: number };
  schedule: string;
  summary?: { ok: boolean; model?: string; lines?: string[]; error?: string };
};
type RumorJson = { date: string; generated: string; rows: RumorRow[]; reddit_status?: RedditStatus };

type BiotechKpi = {
  generated: string;
  candidates_total: number;
  news_a_ready: number;
  insider_buy_20d: number;
  alerts: number;
  alert_tickers?: string[];
  alert_briefs?: AlertBrief[];
  reddit_baseline_days?: number;
  alerts_collecting?: number;
};

async function apiFetch<T>(path: string): Promise<T> {
  const res = await fetch(`/api/v1/biotech${path}`, { credentials: "include", cache: "no-store" });
  if (!res.ok) {
    const err: Error & { status?: number } = new Error(`API ${path} failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ── 순위표 (섹션 5) 컬럼 ────────────────────────────────
// 1112-01 · 가격·의견 칸은 행 하나를 가리키는 값(순위·기호)으로 연다
const radarRowKey = (r: RadarRow) => `${r.rank}-${r.ticker}`;
// 1111-01 · 티커 칸에 「가격·의견」 단추 · 누르면 그 행 아래에 접힘 칸 (열 수 ≤ 7 유지)
// 1112-02 · 티커 아래 한 줄에 단추 둘(토스증권 ↗ · 가격·전문가 의견) · 펼친 칸은 그 행 바로 아래 전체 폭 · 머리에 기호
const radarColumns = (
  links: Record<string, BrokerLinkInfo>,
  quote: { open: string | null; toggle: (key: string) => void },
): BiotechTableColumn<RadarRow>[] => [
  { key: "rank", label: "#", align: "right", render: (r) => r.rank },
  {
    key: "ticker",
    label: "티커",
    render: (r) => (
      <div className="flex flex-col items-start gap-1">
        <StockLink ticker={r.ticker} className="font-mono font-semibold" />
        <div className="flex flex-wrap gap-1">
          <BrokerLink symbol={r.ticker} links={links} compact className={ROW_BUTTON_CLASS} />
          <QuoteToggleButton open={quote.open === radarRowKey(r)} onToggle={() => quote.toggle(radarRowKey(r))} />
        </div>
      </div>
    ),
  },
  {
    key: "name",
    label: "회사",
    render: (r) => (
      <div className="flex flex-col gap-0.5">
        <span className="text-muted-foreground">{shortName(r.name)}</span>
        {r.fact_line && (
          <span className="text-[11px] text-muted-foreground">
            {r.fact_line}
            {r.fact_url && (
              <> · <a href={r.fact_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">원문 ↗</a></>
            )}
          </span>
        )}
        {r.status_known === false && <span className="text-[11px] text-muted-foreground">{LISTING_UNKNOWN}</span>}
        {r.going_concern && <GoingConcernLine g={r.going_concern} />}
      </div>
    ),
  },
  { key: "mcap_bucket", label: "시총", width: "11%", render: (r) => mcapBadge(r.mcap_bucket, r.mcap_asof, r.mcap_shares_asof) ?? "" },
  { key: "state", label: "상태", width: "8%" },
  { key: "score", label: "점수", align: "right", render: (r) => r.score.toFixed(3) },
  {
    key: "news_window",
    label: "시험 요약 (결과 발표일 아님)",
    render: (r) => cardText(r.trial, r.phase, r.event_date, r.days_to, undefined, { short: true }).main ?? "대표 시험 정보 없음",
  },
];

// 1114-06 · 계속기업 문구 한 줄 · 작은 글씨 · 「있음」만 굵게 · 색으로 칠하지 않음 · 「확인 못 함」도 그대로 보임
function GoingConcernLine({ g }: { g: GoingConcern }) {
  const { head, tail } = goingConcernParts(g);
  const suffix = goingConcernSuffix(g);
  return (
    <span className="text-[11px] text-muted-foreground">
      {GOING_CONCERN_LABEL}: {head && <strong className="font-semibold text-foreground">{head}</strong>}
      {tail}
      {suffix && <> · {suffix}</>}
      {isSecUrl(g.url) && (
        <> · <a href={g.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">원문 ↗</a></>
      )}
    </span>
  );
}

// ── WP74 4단계 · 점수 5요소 이름 (쉬운 말) ─────────────────
const FACTOR_KO: { key: keyof RadarRow["factors"]; label: string }[] = [
  { key: "expert", label: "전문가 신호" },
  { key: "crowd", label: "대중 관심" },
  { key: "near", label: "예정일 임박" },
  { key: "unnoticed", label: "덜 알려짐" },
  { key: "risk", label: "위험 감점" },
];
const BASELINE_TARGET_DAYS = 30; // 언급량 기준선 목표 수집 일수 (confirm · 30일 기준선)

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// KPI 버튼 · StatBox 공용 부품을 그대로 감싼다
function KpiButton({ onClick, children, label }: { onClick: () => void; children: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="block w-full rounded-lg text-left transition hover:ring-2 hover:ring-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      {children}
    </button>
  );
}

// ── WP77 · 급등 브리핑 카드 (펼침) ─────────────────────────
function AlertBriefCard({ b, defaultOpen = false, links }: { b: AlertBrief; defaultOpen?: boolean; links: Record<string, BrokerLinkInfo> }) {
  const [open, setOpen] = useState(defaultOpen); // WP85 · 첫 경보는 펼친 채로 (접혀 있어 요약이 안 보이던 문제)
  const m = b.mentions;
  return (
    <div className="rounded-lg border border-warn/30 bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-baseline gap-2 p-3 text-left">
        <span className="rounded-lg bg-warn px-2 py-0.5 font-mono text-xs font-bold text-white">{b.ticker}</span>
        <span className="text-muted-foreground">{shortName(b.name)}</span>
        <span className="ml-auto text-muted-foreground">{open ? "접기 ▲" : "브리핑 보기 ▼"}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-warn/20 p-3">
          <BrokerLink symbol={b.ticker} links={links} />
          <div className="rounded-lg border-l-4 border-warn bg-warn/5 p-2">⚠️ {b.note}</div>
          {summaryStatus(b.summary) && (
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-muted-foreground">
              {summaryStatus(b.summary)} · 아래 수집 자료는 그대로 보여 드립니다.
            </div>
          )}
          {b.summary?.ok && (b.summary.lines ?? []).length > 0 && (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-2">
              <div className="mb-1 text-xs font-bold uppercase tracking-wider text-primary">
                자동 요약 · 진위 미검증{b.summary.model ? ` · ${b.summary.model}` : ""}
              </div>
              {(b.summary.lines ?? []).map((l, i) => <div key={i}>{l}</div>)}
            </div>
          )}
          <div>
            <div className="font-semibold">(a) 언급량 · apewisdom 24시간</div>
            <div>
              어제 {m.yesterday ?? "기록 없음"} → 오늘 {m.today ?? "기록 없음"} · {multSentence(m.mean, m.today) ?? (m.mult === "collecting" ? "평소 대비 배수: 수집 중 (7일 미만)" : `평소 대비 배수 ${m.mult}`)} · 레딧 24시간 매치 {m.reddit_today}건
            </div>
            <div className="font-mono text-muted-foreground">
              최근 {m.history.length}일 (날짜 언급 수): {m.history.map((h) => `${Number(h.date.slice(4, 6))}/${Number(h.date.slice(6, 8))} ${h.apewisdom_24h}`).join(" · ")}
            </div>
          </div>
          <div>
            <div className="font-semibold">(b) 커뮤니티 · 최근 24시간 매치 레딧 글 (제목만)</div>
            {b.reddit_time_checked === false && b.reddit.length > 0 && (
              <div className="text-muted-foreground">이 날짜 자료에는 게시 시각이 없어 24시간 안의 글인지 확인하지 못했습니다.</div>
            )}
            {b.reddit.length === 0 ? (
              <div className="text-muted-foreground">{b.reddit_time_checked === false ? "매치된 글이 없습니다." : "최근 24시간 매치 글이 없습니다."}</div>
            ) : (
              <ul className="list-disc pl-5">
                {b.reddit.map((p, i) => (
                  <li key={i}><a href={p.link} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{p.title}</a></li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="font-semibold">(c) 회사 공시 · 최근 5거래일 8-K</div>
            {b.sec_status !== "ok" ? (
              <div className="text-muted-foreground">SEC 조회 안 됨 ({b.sec_status === "no_cik" ? "SEC 발행사 번호 없음" : "차단으로 중단"})</div>
            ) : b.sec_8k.length === 0 ? (
              <div className="text-muted-foreground">최근 5거래일 8-K 없음</div>
            ) : (
              <ul className="list-disc pl-5">
                {b.sec_8k.map((f, i) => (
                  <li key={i}>
                    <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{f.filing_date} · 항목 {f.items || "-"}</a>
                    {f.description && ` · ${f.description}`}
                    {exhibitLine(f) && ` · ${exhibitLine(f)}`}
                    {f.ex99_1_lead && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-muted-foreground">{LEAD_LABEL}</summary>
                        <p className="mt-1 whitespace-pre-line">{f.ex99_1_lead}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="font-semibold">(d) Form 4 · 최근 20거래일</div>
            <div className="text-muted-foreground">{b.form4.available ? `매수·매도 신고 ${b.form4.n ?? 0}건` : "자료 없음"}</div>
          </div>
          <div>
            <div className="font-semibold">(e) 일정</div>
            <div className="text-muted-foreground">{b.schedule}</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 압축 목록 (섹션 4·6) 컴포넌트 ────────────────────────
function CompactList({ rows, emptyLabel, kind, alertTickers = [] }: { rows: RumorRow[]; emptyLabel: string; kind: "mentions" | "news"; alertTickers?: string[] }) {
  if (rows.length === 0) {
    return <div className="text-xs text-muted-foreground">{emptyLabel}</div>;
  }
  return (
    <ul className="space-y-1 text-xs">
      {rows.map((r, i) => (
        <li key={i} className="flex items-baseline gap-2 flex-wrap">
          <span className="rounded-lg bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-700">
            <StockLink ticker={r.ticker}>{r.ticker}</StockLink>
          </span>
          <span className="text-muted-foreground">{shortName(r.name)}</span>
          {mcapBadge(r.mcap_bucket, r.mcap_asof, r.mcap_shares_asof) && (
            <span className="rounded-lg bg-slate-50 px-1 py-0.5 text-xs font-mono text-slate-600">
              {mcapBadge(r.mcap_bucket, r.mcap_asof, r.mcap_shares_asof)}
            </span>
          )}
          <span className="text-slate-700">
            {kind === "mentions"
              ? mentionSentence(r.stage || r.days_hint, r.baseline_n, r.st_24h, r.mult, r.baseline_mean, alertTickers.includes(r.ticker))
              : trialSentence(r.phase, r.event_date, r.days_to, r.trial) ?? r.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ── Form4 카드 (섹션 2) ──────────────────────────────────
function Form4Card({ rows }: { rows: RumorRow[] }) {
  const g = { key: "", rows };
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="rounded-lg bg-primary px-2 py-0.5 font-mono text-xs font-bold text-white">{tickerOrUnknown(rows[0].ticker)}</span>
        {mcapBadge(rows[0].mcap_bucket, rows[0].mcap_asof, rows[0].mcap_shares_asof) && (
          <span className="rounded-lg bg-slate-100 px-1.5 py-0.5 text-xs font-mono text-slate-700">
            {mcapBadge(rows[0].mcap_bucket, rows[0].mcap_asof, rows[0].mcap_shares_asof)}
          </span>
        )}
      </div>
      <div className="mt-1.5 text-xs text-slate-700">{insiderSummary(g)}</div>
      <details className="mt-1 text-xs text-muted-foreground">
        <summary className="cursor-pointer">자세히</summary>
        <ul className="list-disc pl-5">
          {rows.map((r, i) => <li key={i}>{insiderTxLine(r.form4 ?? {})}</li>)}
        </ul>
        {rows[0].cik && <div>SEC 발행사 번호 {rows[0].cik}</div>}
      </details>
    </div>
  );
}

export default function BiotechPage() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [kpi, setKpi] = useState<BiotechKpi | null>(null);
  const [radar, setRadar] = useState<RadarJson | null>(null);
  const [rumor, setRumor] = useState<RumorJson | null>(null);
  const [fr6c, setFr6c] = useState<Fr6cCells | null>(null);   // P4-3 · 과거 기록 표
  const [readouts, setReadouts] = useState<ReadoutRow[]>([]);  // P4-4 · 새 8-K 확인 카드
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // WP74 4단계 · 상호작용 상태 (표시만)
  const [aMode, setAMode] = useState(false);        // 뉴스 예정 KPI 클릭 → A 전체 목록 모드
  const [quietOnly, setQuietOnly] = useState(true); // A 모드 안 "조용한 것만" (= 기존 표1 · 상위 15)
  const [sortBy, setSortBy] = useState<CardSort>("date");
  const [phase3Only, setPhase3Only] = useState(false);
  const [within7, setWithin7] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [openRadar, setOpenRadar] = useState(false);
  const [quoteRow, setQuoteRow] = useState<string | null>(null);   // 1111-01 · 순위표에서 펼친 행 (1112-01 순위·기호 키)
  const [quoteCard, setQuoteCard] = useState<string | null>(null); // 1112-02 · 소문 카드에서 가격·의견 칸을 펼친 카드 (한 번에 하나 · 1112-01 카드 키)

  const isAdmin = session?.role === "admin";

  const loadReadouts = useCallback(() => {
    apiFetch<{ rows: ReadoutRow[] }>("/fr6c/readouts").then((j) => setReadouts(j.rows)).catch(() => setReadouts([]));
  }, []);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [k, r, ru] = await Promise.all([
        apiFetch<BiotechKpi>("/kpi.json"),
        apiFetch<RadarJson>("/radar.json"),
        apiFetch<RumorJson>("/rumor.json"),
      ]);
      setKpi(k);
      setRadar(r);
      setRumor(ru);
      // P4-3 · 과거 기록은 따로 받는다 (실패해도 다른 섹션은 그대로)
      apiFetch<Fr6cCells>("/fr6c.json").then(setFr6c).catch(() => setFr6c(null));
      loadReadouts();
    } catch (e) {
      const err = e as Error & { status?: number };
      setError(`${err.message} (status=${err.status ?? "?"})`);
    } finally {
      setLoading(false);
    }
  }, [loadReadouts]);

  useEffect(() => {
    if (isAdmin) loadAdminData();
  }, [isAdmin, loadAdminData]);

  // rumor 표 분류
  const t1 = rumor?.rows.filter((r) => r.table === "표1") ?? [];  // 소문 살자리
  const t2 = rumor?.rows.filter((r) => r.table === "표2") ?? [];  // 뉴스 통과
  const t3 = rumor?.rows.filter((r) => r.table === "표3") ?? [];  // 언급 있는 종목
  const t4 = rumor?.rows.filter((r) => r.table === "표4") ?? [];  // 임원 매수
  const aAll = rumor?.rows.filter((r) => r.table === "A") ?? [];  // 뉴스 예정 전체 (WP74)

  const radarByTicker = new Map((radar?.rows ?? []).map((r) => [r.ticker, r]));
  const baseCards = aMode && !quietOnly ? aAll : t1;
  const cards = sortFilterCards(baseCards, { sort: sortBy, phase3Only, within7 }, (tk) => radarByTicker.get(tk)?.score);
  // 1025-06 · 화면에 보이는 미국 종목의 토스증권 주소를 한 번에 (확인 전 종목은 검색 대체)
  const brokerLinks = useBrokerLinks([
    ...(radar?.rows ?? []).map((x) => x.ticker),
    ...cards.map((x) => x.ticker),
    ...(kpi?.alert_briefs ?? []).map((x) => x.ticker),
  ]);
  const checkedAt = radar ? checkedAtLabel(radar.generated) : "";

  function flash(id: string) {
    scrollToId(id);
    setHighlight(id);
    window.setTimeout(() => setHighlight((h) => (h === id ? null : h)), 2000);
  }
  const ring = (id: string) => (highlight === id ? "rounded-lg ring-2 ring-offset-2 ring-primary transition" : "transition");
  const chip = (on: boolean) =>
    `rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-primary bg-primary/5 font-semibold text-primary" : "border-border text-muted-foreground hover:bg-muted"}`;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold">🧬 Biotech Catalyst Radar</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            급등 이전 바이오 종목 사전 감지 · admin 전용
            {radar && radar.rows.length > 0 && <> · {refreshLabel(radar.generated)}</>}
          </p>
        </div>
        <BiotechSessionControl onSessionChange={setSession} />
      </header>

      <div className="rounded-lg border-l-4 border-warn bg-warn/5 p-3 text-sm">
        ⚠️ 이 화면은 관찰용입니다. 매수 추천이 아니며 자동으로 주문하지 않습니다. 투자하더라도 소액만 권합니다.
      </div>

      {session?.role === "unknown" && (
        <div role="status" className="rounded-lg border border-warn/50 bg-warn/10 p-4 text-sm text-warn">
          {SESSION_SLOW_MESSAGE}
        </div>
      )}
      {session !== null && session.role !== "admin" && session.role !== "unknown" && (
        <div className="rounded-lg border border-warn/50 bg-warn/10 p-4 text-sm text-warn">
          🔒 관리자 로그인이 필요합니다. 오른쪽 위 「로그인」 에서 로그인하십시오.
        </div>
      )}

      {isAdmin && loading && (
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">로딩 중…</div>
      )}

      {isAdmin && error && (
        <div className="rounded-lg border border-warn/50 bg-warn/10 p-4 text-sm text-warn">
          {error}
        </div>
      )}

      {/* KPI 4칸 · activist-radar StatBox 공용 부품 · grid grid-cols-1 gap-2 sm:grid-cols-4 */}
      {isAdmin && kpi && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <KpiButton label="순위표 전체로 이동" onClick={() => { setOpenRadar(true); flash("sec-radar"); }}>
            <StatBox label="후보 (총)" value={`${kpi.candidates_total}`} hint={`관찰 중인 종목 ${kpi.candidates_total}개`} />
          </KpiButton>
          <KpiButton label="뉴스 예정 종목 전체 펼치기" onClick={() => { setAMode(true); setQuietOnly(true); flash("sec-rumor"); }}>
            <StatBox label="뉴스 예정 (A)" value={`${kpi.news_a_ready}`} hint="발표 임박 종목" />
          </KpiButton>
          <KpiButton label="임원·대주주 매수 섹션으로 이동" onClick={() => flash("sec-insider")}>
            <StatBox
              label="임원·대주주 매수 (20d)"
              value={`${kpi.insider_buy_20d}`}
              hint={`최근 20거래일 임원·대주주 매수 신고 ${kpi.insider_buy_20d}건${checkedAt ? ` (${checkedAt} 확인)` : ""}`}
            />
          </KpiButton>
          <KpiButton label="급등 경보 섹션으로 이동" onClick={() => flash("sec-alerts")}>
            <StatBox label="급등 경보" value={`${kpi.alerts}`} hint="오늘 언급이 급증한 종목" />
          </KpiButton>
        </div>
      )}

      {/* 섹션 1: 소문에 살 자리 · sky · 표1 카드 (뉴스 예정 KPI 클릭 시 A 전체 모드) */}
      {isAdmin && rumor && (
        <div id="sec-rumor" className={ring("sec-rumor")}>
          <SectionCard
            tone="sky"
            icon="💡"
            label={aMode && !quietOnly ? "뉴스 예정 전체" : "소문에 살 자리"}
            count={cards.length}
            hint={aMode && !quietOnly ? `발표가 다가오는 종목 ${aAll.length}개 전체` : `발표가 다가오는데 아직 조용한 종목 ${t1.length}개 (임박한 순)`}
          >
            {redditLine(rumor?.reddit_status) && (
              <div className="mb-2 text-xs text-muted-foreground">{redditLine(rumor?.reddit_status)}</div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {aMode && (
                <button type="button" aria-pressed={quietOnly} onClick={() => setQuietOnly((v) => !v)} className={chip(quietOnly)}>
                  조용한 것만 ({t1.length})
                </button>
              )}
              <button type="button" aria-pressed={phase3Only} onClick={() => setPhase3Only((v) => !v)} className={chip(phase3Only)}>
                3상만
              </button>
              <button type="button" aria-pressed={within7} onClick={() => setWithin7((v) => !v)} className={chip(within7)}>
                D-7 이내
              </button>
              <label className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                정렬
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value as CardSort)} className="border rounded-lg px-2 py-1 text-sm bg-background">
                  <option value="date">예정일 가까운 순</option>
                  <option value="score">점수 높은 순</option>
                </select>
              </label>
            </div>
            {cards.length > 0 && (
              <CatalystTimeline
                items={cards}
                onSelect={(tk) => { setExpanded(tk); flash(`card-${tk}`); }}
              />
            )}
            {cards.length === 0 ? (
              <div className="text-xs text-muted-foreground">조건에 맞는 종목이 없습니다.</div>
            ) : (
              <div className="space-y-4">
                <div className="text-xs text-muted-foreground">
                  <strong className="font-semibold text-slate-700">{sortLabel(sortBy)}</strong> ↓ · 카드를 누르면 자세히 보입니다.
                </div>
                {cards.map((r, i) => {
                  const rr = radarByTicker.get(r.ticker);
                  const open = expanded === r.ticker;
                  // 1112-01 · 가격·의견 칸은 카드 하나를 가리키는 값으로 연다 (같은 종목 카드 두 장이 함께 열리지 않게 · Fable 1112-02 권고)
                  //  (정렬·거르기가 바뀌어도 같은 카드를 가리키게 순번 대신 표·기호·시험 번호를 씀)
                  const cardKey = `${r.table}-${r.ticker}-${r.nct_id ?? ""}`;
                  return (
                    <div
                      key={`${r.table}-${r.ticker}-${i}`}
                      id={`card-${r.ticker}`}
                      role="button"
                      tabIndex={0}
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : r.ticker)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setExpanded(open ? null : r.ticker); } }}
                      className={`cursor-pointer rounded-lg ${ring(`card-${r.ticker}`)}`}
                    >
                      <RumorCard
                        order={i + 1}
                        ticker={r.ticker}
                        name={r.name}
                        mcap_bucket={mcapBadge(r.mcap_bucket, r.mcap_asof, r.mcap_shares_asof) ?? ""}
                        days_hint={r.days_hint}
                        detail={r.detail}
                        sentence={cardText(r.trial, r.phase, r.event_date, r.days_to).main ?? trialSentence(r.phase, r.event_date, r.days_to, r.trial)}
                        subline={cardText(r.trial, r.phase, r.event_date, r.days_to, r.theme_rank).theme}
                        sourceUrl={ctgovUrl(r.nct_id)}
                        footer={
                          /* 1112-02 · 카드 테두리 안 맨 아래 한 줄: 토스증권 ↗ · 가격·전문가 의견 (카드 펼침과 따로 · 표시 전용) */
                          <>
                            <div className="flex flex-wrap gap-2">
                              <BrokerLink symbol={r.ticker} links={brokerLinks} compact className={ROW_BUTTON_CLASS} />
                              <QuoteToggleButton open={quoteCard === cardKey} onToggle={() => setQuoteCard((cur) => (cur === cardKey ? null : cardKey))} />
                            </div>
                            {quoteCard === cardKey && <QuoteDetails key={`${cardKey}-${i}`} ticker={r.ticker} name={shortName(r.name)} />}
                          </>
                        }
                      />
                      {open && (
                        <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                          {rr ? (
                            <>
                              <div className="mb-1 font-semibold">점수 {rr.score.toFixed(3)} · 5가지 요소</div>
                              <table className="w-full text-xs">
                                <tbody>
                                  {FACTOR_KO.map((f) => (
                                    <tr key={f.key} className="border-b border-border last:border-0">
                                      <td className="p-1">{f.label}</td>
                                      <td className="p-1 text-right font-mono">{rr.factors[f.key].toFixed(2)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </>
                          ) : (
                            <div className="text-muted-foreground">{rumorReason(r.days_to, r.stage, r.baseline_n, r.trial)}</div>
                          )}
                          {r.trial?.official_title && (
                            <div className="mt-2">
                              <div className="font-semibold">시험 정식 제목 (원문)</div>
                              <div className="text-muted-foreground">{r.trial.official_title}</div>
                            </div>
                          )}
                          {(r.trial?.conditions ?? []).length > 0 && (
                            <div className="mt-1">
                              대상 질환: {conditionsLine(r.trial?.conditions)}
                            </div>
                          )}
                          <div className="mt-2">
                            근거 원문:{" "}
                            {ctgovUrl(r.nct_id) ? (
                              <a href={ctgovUrl(r.nct_id)!} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-primary hover:underline">
                                ClinicalTrials.gov {r.nct_id} ↗
                              </a>
                            ) : (
                              <span className="text-muted-foreground">{r.detail}</span>
                            )}
                          </div>
                          <div className="mt-1">
                            언급량 수집 진행: {typeof r.baseline_n === "number" ? `${r.baseline_n}/${BASELINE_TARGET_DAYS}일` : "기록 없음"}
                            {r.stage === "collecting" && <span className="text-muted-foreground"> (7일 전까지는 조용함·급증 판단을 보류합니다)</span>}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* 섹션 2: 임원·대주주 매수 · emerald · 표4 카드 */}
      {isAdmin && rumor && (
        <div id="sec-insider" className={ring("sec-insider")}>
          <SectionCard tone="emerald" icon="👤" label="임원·대주주 매수 (최근 20일)" count={groupForm4(t4).length} hint="Form 4 · 신고 1건당 한 카드 · 금액은 신고서 기재 가격 기준">
            {t4.length === 0 ? (
              <div className="rounded-lg border border-dashed border-primary/40 p-3 text-sm text-muted-foreground">
                최근 20거래일 동안 새 매수 신고가 없습니다.{checkedAt && ` (${checkedAt} 확인)`}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {groupForm4(t4).map((g) => <Form4Card key={g.key} rows={g.rows} />)}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* 섹션 3: 급등 경보 · rose · 없으면 접힘 */}
      {isAdmin && kpi && (
        <div id="sec-alerts" className={ring("sec-alerts")}>
          <SectionCard tone="rose" icon="🚨" label="급등 경보" count={kpi.alerts} hint="오늘 언급이 급증한 종목" collapsible defaultOpen={kpi.alerts > 0}>
            {kpi.alerts === 0 ? (
              <div className="text-xs text-muted-foreground">
                오늘 언급이 급증한 종목이 없습니다.
                {(kpi.alerts_collecting ?? 0) > 0 && ` 기준선이 7일 미만인 ${kpi.alerts_collecting}개 종목은 수집 중이라 판정에서 뺐습니다.`}
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  {(kpi.alert_tickers ?? []).map((tk) => (
                    <span key={tk} className="rounded-lg bg-warn/10 px-2 py-0.5 font-mono font-bold text-warn">{tk}</span>
                  ))}
                  <span className="text-muted-foreground">{alertCriteria(kpi.reddit_baseline_days)}</span>
                </div>
                {(kpi.alert_briefs ?? []).map((b, i) => (
                  <AlertBriefCard key={b.ticker} b={b} defaultOpen={i === 0} links={brokerLinks} />
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* 섹션 4: 뉴스 통과 (팔 자리) · amber · 표2 압축 목록 */}
      {isAdmin && rumor && (
        <SectionCard tone="amber" icon="📰" label="뉴스 통과 (팔 자리)" count={t2.length} hint="B 상태 · 이미 발표 · 관망">
          <CompactList rows={t2} emptyLabel="B 상태 종목 없음" kind="news" />
        </SectionCard>
      )}

      {/* P4-4 · 새 8-K 확인 (FR-6b 사실 카드 · 임상 발표 확정 · 방향) */}
      {isAdmin && (
        <div id="sec-readouts">
          <SectionCard tone="slate" icon="🧾" label="새 8-K 확인" count={readouts.filter((r) => !r.decision).length} hint="후보 회사 8-K · 확정 전 카드 수" collapsible defaultOpen={readouts.some((r) => !r.decision)}>
            <ReadoutCards rows={readouts} onSaved={loadReadouts} />
          </SectionCard>
        </div>
      )}

      {/* P4-3 · 과거 기록 (FR-6c 봉인 설계 · 표시 행만 · 잔여 칸 비표시) */}
      {isAdmin && (
        <div id="sec-history">
          <SectionCard tone="slate" icon="📚" label="과거 기록" count={fr6c?.display_rows?.length ?? 0} hint="같은 조건의 과거 임상 발표 뒤 주가 반응 분포">
            <Fr6cTable data={fr6c} />
          </SectionCard>
        </div>
      )}

      {/* 섹션 5: 순위표 전체 · slate · 접기 · BiotechTable ≤7열 */}
      {isAdmin && radar && (
        <div id="sec-radar" className={ring("sec-radar")}>
        <SectionCard
          key={openRadar ? "radar-open" : "radar-closed"}
          tone="slate"
          icon="📊"
          label="순위표 전체"
          count={radar.rows.length}
          hint="상위 30 (뉴스 예정일 임박순)"
          collapsible
          defaultOpen={openRadar}
        >
          <div className="text-xs text-muted-foreground font-mono mb-2">
            📁 {radar.source_csv} · 생성 {radar.generated}
          </div>
          {inputsMissingLine(radar.inputs_missing) && (
            <details className="mb-2 rounded-lg border border-warn/40 bg-warn/5 px-2 py-1 text-xs text-warn">
              <summary className="cursor-pointer font-semibold">{inputsMissingLine(radar.inputs_missing)}</summary>
              <ul className="mt-1 list-disc pl-5">
                {(radar.inputs_missing ?? []).map((n) => (
                  <li key={n}>{inputLabel(n)}</li>
                ))}
              </ul>
            </details>
          )}
          <BiotechTable
            columns={radarColumns(brokerLinks, { open: quoteRow, toggle: (t) => setQuoteRow((cur) => (cur === t ? null : t)) })}
            rows={radar.rows}
            caption="레이더 상위 30"
            renderBelow={(r) => (quoteRow === radarRowKey(r) ? <QuoteDetails key={radarRowKey(r)} ticker={r.ticker} name={shortName(r.name)} /> : null)}
          />
          <ExcludedList excluded={radar.excluded ?? []} merging={radar.merging ?? []} />
        </SectionCard>
        </div>
      )}

      {/* 섹션 6: 언급 있는 종목 · slate · 표3 압축 목록 */}
      {isAdmin && rumor && (
        <div id="sec-mentions">
        <SectionCard tone="slate" icon="🔔" label="언급 있는 종목" count={t3.length} hint="24시간 언급 수 · 기준선 수집 일수 · 평소 대비 배수">
          <CompactList rows={t3} emptyLabel="언급 감지 없음" kind="mentions" alertTickers={kpi?.alert_tickers ?? []} />
        </SectionCard>
        </div>
      )}

      {/* WP74 3단계 · 문서는 /biotech/docs 로 분리 · 1120-01 단계 3 · 이 화면 맨 아래 접기 안에서도 본다 (펼칠 때만 받음) */}
      {isAdmin && <BiotechDocsFold isAdmin={isAdmin} />}
    </div>
  );
}

// 1120-01 단계 3 · /biotech/docs 를 이 화면 안 접기로 합침 (옛 주소는 그대로 열림 · 펼칠 때만 문서를 받는다)
function BiotechDocsFold({ isAdmin }: { isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      id="biotech-docs"
      className="rounded-lg border border-border bg-card p-3"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold">
        📄 바이오 문서 · 상태판 · 용어집 · 최종 리포트
      </summary>
      {open && (
        <div className="mt-2 space-y-2">
          <BiotechDocsViewer isAdmin={isAdmin} embedded />
          <p className="text-xs text-muted-foreground">
            <Link href="/biotech/docs" className="text-primary hover:underline">문서만 따로 열기 →</Link>
          </p>
        </div>
      )}
    </details>
  );
}
