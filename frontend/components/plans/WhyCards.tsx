"use client";

// 1125-02 · 계획 상세 「이 종목이 계획에 오른 까닭 · 가격 흐름 · 위험 확인」 카드 + 목록 한 줄.
// 표시 전용 — 서버 `why` 값(자료가 없으면 null)과 기존 시세 API 를 그대로 보여 준다. 점수 · 순위 · 주문 · 승인 값에 쓰이지 않는다.
// 낱말 규칙: 방향은 「후보 방향 · 자동 낱말 표시 · 확정 전」 · 날짜는 「1차 완료 예정일 · 결과 발표일 아님 · 등록부 · 추정」 · 매매 지시 문장 없음.
// 1205-02 · 바이오 자료가 없는 계획(직접 만든 일반 종목)은 까닭 = 내 메모 + 후보 요약 · 가격 그림 = 종목 화면 부품 · 위험 칸은 해당 없음 한 줄.
import { useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { QuoteDetails } from "@/components/biotech/QuotePanel";
import { candidateView, splitRecentOld } from "@/lib/candidate-labels";
import { todayKst } from "@/lib/stock-display";
import { NOTE_MAX } from "@/components/plans/planView";
import { BTN_LINE, BTN_PRIMARY, Notice } from "@/components/plans/ui";
import { MaChart } from "@/components/account/MaChart";
import type { HLine } from "@/components/account/Week40Chart";
import { Chip } from "@/components/plans/ui";
import { BIOTECH_BASIS_LINE, QuoteView, md, ratioPct, usd } from "@/lib/biotech-quote";
import type { Plan, PlanWhy, WhyBrief, WhyRisk } from "@/lib/plans";
import { errText, isKrSymbol, num, plansApi, TERMINAL_STATES } from "@/lib/plans";
import { parseServerIso } from "@/lib/time";
import { cardText, conditionsLine, insiderTxLine, mcapBadge, mentionSentence, shortName, trialSentence } from "@/lib/biotech-display";

const CARD_BOX = "space-y-3 rounded-xl border border-border bg-card p-4";
export const WHY_TITLE = "이 종목이 계획에 오른 까닭";
export const RULE_TEXT =
  "초안을 만든 날 기준으로, 바이오 레이더 목록에 있고, 임상시험 등록부의 1차 완료 예정일이 진입 창 안이며, 빼는 조건(상장폐지 · 인수 완료 · 합병 진행 · 거래 정지)이 없고, 같은 종목의 열린 계획이 없습니다. 계속기업 의문 · 최근 30일 증자는 빼는 조건이 아니며 아래 위험 확인 칸에 따로 보입니다.";
export const PCD_NOTE = "1차 완료 예정일 · 결과 발표일 아님 · 등록부 · 추정";
export const DIRECTION_NOTE = "자동 낱말 표시 · 확정 전";
export const ASOF_NOTE = "승인한 날의 값과 다를 수 있습니다 (오늘 자료 기준).";
export const RADAR_NOTE = "검증 중 · 추정 · 보장 아님";

function f2(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : v.toFixed(2);
}

function MiniCell({ label, value, note, testid }: { label: string; value: ReactNode; note?: string; testid?: string }) {
  return (
    <div data-testid={testid} className="min-w-0 rounded-lg border border-border p-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      {note && <p className="text-xs leading-snug text-muted-foreground">{note}</p>}
    </div>
  );
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary hover:opacity-75">
      {children}
    </a>
  );
}

/** 목록 카드 한 줄 · 방향은 넣지 않는다. 자료가 없으면 null (줄을 그리지 않음). */
export function whyBriefLine(w: WhyBrief | null | undefined): string | null {
  if (!w) return null;
  const parts: string[] = [];
  if (w.rank !== null) parts.push(`바이오 레이더 ${w.rank}위${w.asof ? `(${md(w.asof)} 자료)` : ""}`);
  else parts.push(`오늘 레이더에 없음${w.asof ? `(${md(w.asof)} 자료)` : ""}`);
  if (w.pcd) parts.push(`다음 임상 1차 완료 예정 ${md(w.pcd)}(등록부 · 추정)`);
  return `오른 까닭: ${parts.join(" · ")}`;
}

/** 1205-02b · 직접 만든 계획의 목록 한 줄 = 메모 첫 줄 (없으면 「직접 만든 계획 · 메모 없음」) · 바이오 레이더 줄은 자동 초안 몫 */
export function noteBriefLine(plan: Plan): string {
  const first = (typeof plan.params.note === "string" ? plan.params.note : "").split("\n").map((x) => x.trim()).find((x) => x) ?? "";
  return first ? `까닭 메모: ${first}` : "직접 만든 계획 · 메모 없음";
}

/** 초안 만든 날 · 한국 시각 MM/DD (계획 응답의 created_at · 없으면 빈 문자열) */
export function createdMd(iso: string | null | undefined): string {
  const d = parseServerIso(iso);
  if (!d) return "";
  const parts = new Intl.DateTimeFormat("ko-KR", { month: "2-digit", day: "2-digit", timeZone: "Asia/Seoul" }).formatToParts(d);
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${g("month")}/${g("day")}`;
}

/** 8-K 소제목 · 사용자 대표 확정이 있으면 그 내용에 맞게 바꾼다 (없으면 「임상 발표인지 확인 전」 그대로) */
export function eightKTitle(dec: { clinical: boolean } | null | undefined): string {
  if (!dec) return "최근 8-K (임상 발표인지 확인 전)";
  return dec.clinical ? "최근 8-K (대표가 임상 발표로 확정)" : "최근 8-K (대표가 임상 발표 아님으로 확정)";
}

function dDay(n: number | null): string {
  if (n === null) return "";
  return n >= 0 ? ` (D-${n})` : ` (D+${-n})`;
}

export function WhyCard({ plan, why }: { plan: Plan; why: PlanWhy | null | undefined }) {
  const draft = plan.state === "DRAFT";
  if (!why) {
    return (
      <section aria-label={WHY_TITLE} data-testid="why-card" className={CARD_BOX}>
        <h3 className="text-base font-bold">{WHY_TITLE}</h3>
        <p className="text-sm text-muted-foreground" data-testid="why-empty">자료 없음 · 까닭 자료를 읽지 못했습니다. 계획 값에는 영향이 없습니다.</p>
      </section>
    );
  }
  const r = why.radar;
  const k = why.eight_k;
  const t = why.trial;
  return (
    <section aria-label={WHY_TITLE} data-testid="why-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">{WHY_TITLE}</h3>
      {plan.source === "draft" ? (
        <div className="space-y-1 rounded-lg bg-primary/5 px-3 py-2 text-sm" data-testid="why-rule">
          <p>자동 초안 규칙: {RULE_TEXT}</p>
          {createdMd(plan.created_at) && <p className="text-xs text-muted-foreground tabular-nums" data-testid="why-created">초안 만든 날 {createdMd(plan.created_at)} (한국 시각)</p>}
        </div>
      ) : (
        <>
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm" data-testid="why-rule">직접 만든 계획이라 자동 초안 규칙은 해당 없습니다. 아래는 오늘 자료입니다.</p>
          <NoteBox plan={plan} />
        </>
      )}

      {r ? (
        <div className="space-y-2" data-testid="why-radar">
          <h4 className="text-sm font-semibold text-muted-foreground">바이오 레이더{why.asof ? ` · ${md(why.asof)} 자료 기준` : ""}</h4>
          <p className="text-xs text-muted-foreground">
            화면을 열 때 가장 최근 자료를 읽습니다.{!!plan.approved_at && ` ${ASOF_NOTE}`}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <MiniCell testid="why-rank" label="순위" value={<>{r.rank} <span className="text-sm font-normal text-muted-foreground">/ {r.total}</span></>} note={`점수 ${f2(r.score)}`} />
            {r.factors.map((fa) => (
              <MiniCell key={fa.key} testid={`why-f-${fa.key}`} label={fa.label} value={f2(fa.value)} note={fa.meaning} />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">레이더 점수는 {RADAR_NOTE}.</p>
        </div>
      ) : (
        <p className="rounded-lg border border-border px-3 py-2 text-sm" data-testid="why-not-in-radar">
          오늘 레이더에 없음{draft ? " · 초안은 진입 창이 닫히면 만료" : ""}
          {why.asof ? <span className="text-muted-foreground"> ({md(why.asof)} 자료 기준)</span> : null}
          {!!plan.approved_at && <span className="block text-xs text-muted-foreground" data-testid="why-asof-note">{ASOF_NOTE}</span>}
        </p>
      )}

      <div className="space-y-1" data-testid="why-8k">
        <h4 className="text-sm font-semibold text-muted-foreground">{eightKTitle(k?.decision)}</h4>
        {k ? (
          <>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="tabular-nums">{md(k.date)}</span>
              <span>· {k.items_text || "서류 종류 없음"} 서류(8-K)</span>
              {k.has_body_tag ? (
                <Chip testid="why-direction">후보 방향: {k.direction_ko ?? "분류 안 됨"} · {DIRECTION_NOTE}</Chip>
              ) : (
                <Chip testid="why-direction">후보 방향: 본문 확인 전</Chip>
              )}
              {k.url && <ExtLink href={k.url}>SEC 원문 ↗</ExtLink>}
            </p>
            {k.quote && <p lang="en" className="border-l-[3px] border-border pl-3 text-sm italic text-muted-foreground" data-testid="why-quote">“{k.quote}”</p>}
            <p className="text-xs text-muted-foreground" data-testid="why-decision">
              {k.has_body_tag && k.keywords.length > 0 ? `후보 방향은 글 속 낱말(${k.keywords.slice(0, 3).join(" · ")})로 자동으로 붙인 표시입니다. ` : ""}
              대표 확정:{" "}
              {k.decision
                ? k.decision.clinical ? `임상 발표 · ${k.decision.direction_ko ?? "방향 없음"}` : "임상 발표 아님"
                : "아직 없음"}
              {k.items.includes("2.02") ? " · 실적 서류라 예전 결과를 다시 적었을 수 있습니다(추정)" : ""}
              {" · 새 결과인지는 원문에서 볼 수 있습니다."}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">자료 없음 · 최근 8-K 기록이 없습니다.</p>
        )}
      </div>

      <div className="space-y-1" data-testid="why-trial">
        <h4 className="text-sm font-semibold text-muted-foreground">다음 임상 일정</h4>
        {why.company && (
          <p className="text-sm font-semibold" data-testid="why-company">
            {why.company.name ? shortName(why.company.name) : ""}
            {why.company.name && mcapBadge(why.company.mcap_bucket, why.company.mcap_asof, why.company.mcap_shares_asof) ? " · " : ""}
            {mcapBadge(why.company.mcap_bucket, why.company.mcap_asof, why.company.mcap_shares_asof) ?? ""}
          </p>
        )}
        {t ? (
          <>
            {(() => {
              const ct = cardText(why.trial_detail ?? undefined, t.phase, t.pcd, t.days_to, why.theme ?? undefined);
              const reg = why.trial_detail ?? undefined;
              return (
                <>
                  <p className="text-sm" data-testid="why-trial-main">
                    {ct.main ?? trialSentence(t.phase, t.pcd, t.days_to, reg) ?? `${t.phase_ko} · 1차 완료 예정 ${t.pcd}${dDay(t.days_to)}`}
                  </p>
                  {ct.theme && <p className="text-xs text-muted-foreground" data-testid="why-theme">{ct.theme}</p>}
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums">
                    <span>{t.nct_id}</span>
                    <span>· 1차 완료 예정 <b>{t.pcd}</b>{dDay(t.days_to)}</span>
                    <ExtLink href={t.url}>임상 원문 보기 ↗</ExtLink>
                  </p>
                  {reg?.official_title && (
                    <p className="text-xs text-muted-foreground" data-testid="why-official-title">시험 정식 제목 (원문): {reg.official_title}</p>
                  )}
                  {(reg?.conditions ?? []).length > 0 && (
                    <p className="text-xs text-muted-foreground" data-testid="why-conditions">대상 질환: {conditionsLine(reg?.conditions)}</p>
                  )}
                </>
              );
            })()}
            <p className="text-xs text-muted-foreground">{t.note}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">자료 없음 · 등록부 일정을 찾지 못했습니다.</p>
        )}
      </div>

      {(why.mention || (why.insider ?? []).length > 0) && (
        <div className="space-y-1" data-testid="why-community">
          <h4 className="text-sm font-semibold text-muted-foreground">커뮤니티 언급 · 내부자 신고 (공개 자료)</h4>
          {why.mention && (
            <p className="text-sm" data-testid="why-mention">
              {mentionSentence(why.mention.stage, why.mention.baseline_n, why.mention.st_24h, why.mention.mult, why.mention.baseline_mean)}
            </p>
          )}
          {(why.insider ?? []).length > 0 && (
            <ul className="space-y-0.5 text-sm tabular-nums" data-testid="why-insider">
              {why.insider!.map((x, i) => (
                <li key={i}>{x.filer_type ? `${x.filer_type} · ` : ""}{insiderTxLine(x)} <span className="text-xs text-muted-foreground">(SEC 신고 {x.filing_date ? md(x.filing_date) : "날짜 미확인"})</span></li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">표시만 합니다 · 추정 · 보장 아님.</p>
        </div>
      )}
    </section>
  );
}

const TONE: Record<WhyRisk["tone"], "plain" | "on" | "warn"> = { ok: "on", mid: "plain", bad: "warn", none: "plain" };

export function RiskCard({ why }: { why: PlanWhy | null | undefined }) {
  if (!why) return null;
  return (
    <section aria-label="위험 확인" data-testid="risk-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">위험 확인 (공개 자료)</h3>
      <ul className="divide-y divide-border">
        {why.risks.map((x) => (
          <li key={x.key} data-testid={`risk-${x.key}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <span className="min-w-0">{x.label}</span>
            <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
              <Chip tone={TONE[x.tone]}>{x.value}</Chip>
              {x.note && <span className="text-xs text-muted-foreground tabular-nums">{x.note}</span>}
              {x.url && <ExtLink href={x.url}>원문 ↗</ExtLink>}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">SEC 공개 서류에서 낱말로 뽑은 값이며 {RADAR_NOTE}.</p>
    </section>
  );
}

/** 1125-02 · 가로선 값 · 매수 감시가는 계획 값 · 손절 첫 값은 (평균 매수가 있으면 그 값, 없으면 매수 감시가) × (1 − 첫 손절 폭) 로 보인 추정. */
export function priceLines(plan: Plan): { buy: number | null; stop: number | null; stopPct: number | null; stopBase: "avg" | "watch" | null } {
  const buy = num(plan.params.buy_watch);
  const raw = plan.params.ladder_pcts;
  const first = Array.isArray(raw) ? raw.map((x) => num(x)).find((x): x is number => x !== null && x > 0) ?? null : null;
  const pct = first ?? 0.03;
  const avg = num(plan.avg_price);
  const base = avg !== null && avg > 0 ? avg : buy;
  const stop = base !== null && base > 0 ? Math.round(base * (1 - pct) * 100) / 100 : null;
  return { buy: buy !== null && buy > 0 ? buy : null, stop, stopPct: pct, stopBase: base === null ? null : avg !== null && avg > 0 ? "avg" : "watch" };
}

async function fetchQuote(ticker: string): Promise<QuoteView | null> {
  const res = await fetch(`/api/v1/biotech/quote/${encodeURIComponent(ticker)}`, { credentials: "include", cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`불러오지 못했습니다 (status ${res.status}).`);
  return (await res.json()) as QuoteView;
}

/** 손절 기준은 한 가지: 평균 매수가 기준 · 체결 전에는 매수 감시가로 미리 잡은 추정 값 (1205-02) */
function stopNote(pl: ReturnType<typeof priceLines>): string {
  const pct = `−${((pl.stopPct ?? 0) * 100).toFixed(0)}%`;
  return pl.stopBase === "avg" ? `평균 매수가 기준 ${pct} · 추정 · 보장 아님` : `평균 매수가 기준 ${pct} · 체결 전이라 매수 감시가로 미리 잡은 값 · 추정 · 보장 아님`;
}

export function PriceCard({ plan }: { plan: Plan }) {
  const q = useQuery({ queryKey: ["plans", "quote", plan.symbol], queryFn: () => fetchQuote(plan.symbol), staleTime: 60_000, retry: false });
  const pl = priceLines(plan);
  const v = q.data ?? null;
  const b = v?.basics ?? null;
  const hLines: HLine[] = [];
  if (pl.buy !== null) hLines.push({ value: pl.buy, label: "매수 감시가", color: "hsl(var(--warn))" });
  if (pl.stop !== null) hLines.push({ value: pl.stop, label: "손절 첫 값", color: "hsl(var(--down))", dash: "2 3" });
  return (
    <section aria-label="가격 흐름 40주" data-testid="price-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">가격 흐름 · 40주</h3>
      {q.isLoading && <p className="text-sm text-muted-foreground">불러오는 중입니다</p>}
      {q.error && <p className="text-sm text-warn" data-testid="price-error">{(q.error as Error).message}</p>}
      {q.data === null && <p className="text-sm text-muted-foreground" data-testid="price-none">자료 없음 · 오늘 후보 목록에 없음</p>}
      {v && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MiniCell label={`종가${v.asof ? ` ${md(v.asof)}` : ""}`} value={usd(b?.price_close)} />
            <MiniCell label="52주 범위" value={b && b.low_52w != null && b.high_52w != null ? `${b.low_52w.toFixed(2)} ~ ${b.high_52w.toFixed(2)}` : "자료 없음"} note="달러" />
            <MiniCell label="시가총액 (야후)" value={usd(b?.market_cap)} />
            <MiniCell label="공매도 비율" value={ratioPct(b?.short_pct_float)} note="유통 주식 대비" />
          </div>
          <MaChart chart={v.chart} initialView="week" basisLine={BIOTECH_BASIS_LINE} hLines={hLines} />
        </>
      )}
      <div className="grid grid-cols-2 gap-2" data-testid="price-lines">
        <MiniCell label="매수 감시가" value={pl.buy !== null ? pl.buy.toFixed(2) : "—"} note="계획 값" />
        <MiniCell
          label="손절 첫 값"
          value={pl.stop !== null ? pl.stop.toFixed(2) : "—"}
          note={pl.stopPct !== null ? stopNote(pl) : undefined}
        />
      </div>
      <p className="text-xs text-muted-foreground" data-testid="price-source-note">{priceSourceText(b, !!v)}</p>
    </section>
  );
}

// ───────── 1205-02 · 바이오 자료가 없는 계획 ─────────

/** 1205-02b · 계획 화면은 관리자 로그인 화면이라 「로그인한 관리자 화면에만」 말을 되풀이하지 않는다 (야후 자료는 로그인 API 로만 읽는 규칙은 그대로) */
export const PRICE_SOURCE_NOTE = "이 사이트가 저장한 야후 자료입니다.";
/** 1205-02c · 받지 못한 항목을 실제로 말한다 (자료를 읽기 전에는 출처 문장만) */
export function priceSourceText(b: { low_52w?: number | null; high_52w?: number | null; market_cap?: number | null; short_pct_float?: number | null } | null | undefined, loaded: boolean): string {
  if (!loaded) return PRICE_SOURCE_NOTE;
  const miss: string[] = [];
  if (b?.low_52w == null || b?.high_52w == null) miss.push("52주 범위");
  if (b?.market_cap == null) miss.push("시가총액");
  if (b?.short_pct_float == null) miss.push("공매도 비율");
  return miss.length === 0 ? PRICE_SOURCE_NOTE : `${PRICE_SOURCE_NOTE} 이 종목은 ${miss.join(" · ")} 자료를 받지 않습니다.`;
}
export const GENERAL_WHY_TITLE = "이 계획을 만드는 까닭";
export const GENERAL_RISK_NOTE = "위험 확인은 바이오 종목 전용 확인(계속기업 · 증자 · 임상 · 8-K)이라 이 계획에는 해당 없습니다.";

/** 메모 한 줄 보기 + 고치기 (끝난 계획은 고칠 수 없음) · 메모는 판 번호 · 내용 확인값 · 승인 값에 들어가지 않는다 */
export function NoteBox({ plan }: { plan: Plan }) {
  const qc = useQueryClient();
  const note = typeof plan.params.note === "string" ? plan.params.note : "";
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ended = TERMINAL_STATES.includes(plan.state);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await plansApi.editNote(plan.id, text.trim());
      await qc.invalidateQueries({ queryKey: ["plans"] });
      setEdit(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2" data-testid="plan-note">
      <h4 className="text-sm font-semibold text-muted-foreground">내가 적은 까닭 (메모)</h4>
      {!edit && <p className="whitespace-pre-wrap break-words text-sm" data-testid="plan-note-text">{note || "적어 둔 까닭이 없습니다."}</p>}
      {edit && (
        <div className="space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={NOTE_MAX} rows={3} aria-label="메모 고치기" data-testid="in-plan-note"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
          <p className="text-xs text-muted-foreground tabular-nums">{text.length}/{NOTE_MAX}자 · 메모를 고쳐도 판 번호와 확인 코드는 그대로입니다.</p>
          {err && <Notice tone="warn" testid="note-error">{err}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={save} disabled={busy} aria-label="메모 저장" data-testid="btn-note-save" className={BTN_PRIMARY}>{busy ? "저장 중" : "메모 저장"}</button>
            <button type="button" onClick={() => setEdit(false)} aria-label="메모 고치기 닫기" className={BTN_LINE}>닫기</button>
          </div>
        </div>
      )}
      {!edit && !ended && (
        <button type="button" onClick={() => { setText(note); setErr(null); setEdit(true); }} aria-label="메모 고치기" data-testid="btn-note-edit" className={BTN_LINE}>
          {note ? "메모 고치기" : "메모 적기"}
        </button>
      )}
    </div>
  );
}

/** 종목 화면과 같은 이름표로 보이는 후보 요약 (저장된 자료 · 30일 넘은 자료는 아래 「지난 자료」) */
function CandidateSummary({ symbol }: { symbol: string }) {
  const q = useQuery({ queryKey: ["stock", "overview", symbol], queryFn: () => api.stock.overview(symbol), staleTime: 60_000, retry: false });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">후보 자료를 읽는 중입니다</p>;
  if (q.error || !q.data) return <p className="text-sm text-muted-foreground" data-testid="cand-error">후보 자료를 읽지 못했습니다. 계획 값에는 영향이 없습니다.</p>;
  const { recent, old } = splitRecentOld(q.data.signals, todayKst());
  if (recent.length === 0 && old.length === 0) return <p className="text-sm text-muted-foreground" data-testid="cand-none">이 사이트가 모은 후보 자료가 없습니다.</p>;
  const row = (sg: (typeof recent)[number]) => {
    const v = candidateView(sg);
    return (
      <li key={sg.source} className="space-y-0.5 py-2" data-testid={`cand-${sg.source}`}>
        <p className="text-sm font-medium">{v.title}{sg.as_of ? <span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">{sg.as_of}</span> : null}</p>
        {v.meaning && <p className="text-xs text-muted-foreground">{v.meaning}</p>}
        <p className="text-sm tabular-nums">{v.summary}</p>
        {v.explain && <p className="text-xs text-muted-foreground">{v.explain}</p>}
      </li>
    );
  };
  return (
    <div className="space-y-1" data-testid="cand-summary">
      <h4 className="text-sm font-semibold text-muted-foreground">후보 요약 (이 사이트가 저장한 자료 · 추정 · 보장 아님)</h4>
      {recent.length > 0 && <ul className="divide-y divide-border">{recent.map(row)}</ul>}
      {old.length > 0 && (
        <div data-testid="cand-old">
          <h4 className="pt-2 text-sm font-semibold text-muted-foreground">지난 자료 (30일이 넘은 자료)</h4>
          <ul className="divide-y divide-border">{old.map(row)}</ul>
        </div>
      )}
    </div>
  );
}

/** 바이오 자료가 없는 계획의 까닭 카드 = 내 메모 + 후보 요약 */
export function GeneralReasonCard({ plan }: { plan: Plan }) {
  return (
    <section aria-label={GENERAL_WHY_TITLE} data-testid="why-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">{GENERAL_WHY_TITLE}</h3>
      <NoteBox plan={plan} />
      <CandidateSummary symbol={plan.symbol} />
    </section>
  );
}

/** 바이오 자료가 없는 계획의 가격 그림 = 종목 화면과 같은 부품(QuoteDetails) · 야후 자료라 로그인한 관리자 화면에서만 읽는다 */
export function GeneralPriceCard({ plan }: { plan: Plan }) {
  const pl = priceLines(plan);
  const [qv, setQv] = useState<QuoteView | null>(null);
  return (
    <section aria-label="가격 흐름" data-testid="price-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">가격 흐름 · 종목 화면과 같은 그림</h3>
      {isKrSymbol(plan.symbol) ? (
        <p className="text-sm text-muted-foreground" data-testid="price-none">국내 종목의 가격 그림은 종목 화면에서 보실 수 있습니다.</p>
      ) : (
        <QuoteDetails
          ticker={plan.symbol}
          name={plan.name ?? undefined}
          endpoint={`/api/v1/stock/${encodeURIComponent(plan.symbol)}/quote`}
          errorText={{ 401: "다시 로그인하면 보입니다", 404: "이 사이트 저장 목록에 없는 종목이어서 가격 자료를 모으지 않습니다" }}
          hideLiveNote
          onLoaded={setQv}
        />
      )}
      <div className="grid grid-cols-2 gap-2" data-testid="price-lines">
        <MiniCell label="매수 감시가" value={pl.buy !== null ? pl.buy.toFixed(2) : "—"} note="계획 값" />
        <MiniCell label="손절 첫 값" value={pl.stop !== null ? pl.stop.toFixed(2) : "—"} note={pl.stopPct !== null ? stopNote(pl) : undefined} />
      </div>
      <p className="text-xs text-muted-foreground" data-testid="price-source-note">{priceSourceText(qv?.basics, !!qv)}</p>
    </section>
  );
}

export function GeneralRiskCard() {
  return (
    <section aria-label="위험 확인" data-testid="risk-card" className={CARD_BOX}>
      <h3 className="text-base font-bold">위험 확인</h3>
      <p className="text-sm text-muted-foreground" data-testid="risk-na">{GENERAL_RISK_NOTE}</p>
    </section>
  );
}
