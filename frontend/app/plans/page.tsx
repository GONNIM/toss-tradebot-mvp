"use client";

// /plans · 계획 목록 (계획서 11절 · v4 8절)
// 맨 위 한 줄(주문 나감/안 나감)과 상태 칩은 ModeBand(자세히). 걸린 조건주문 수 · 1차 익절 방식 · 마지막 현재가는 서버 값이고 null 이면 「확인 못 함」.
// 1201-04 · 「진행 중 계획」 목록은 처음에 접혀 있었다(사용자 12/01 「디폴트는 접기」).
// 1202-01 · 사용자 12/02 「진행 중 계획 펼치기/접기는 전체가 아니라 종목별로」: 진행 중 계획을 종목으로 묶어 종목 줄마다 펼치고 접는다(처음엔 모두 접힘 · 펼침 상태는 종목 코드 열쇠로 이 페이지 state 에 두어 20초 다시 읽기에도 유지). 목록 전체 단추는 없앴다.
//   ㉢ ① 「끝난 계획」은 기본 접힘이고 제목 줄 단추로 펼치고 접는다.
// 카드 맨 위는 종목 이름표 · 종류 · 상태 칩이고, 그 바로 아래가 「언제」 칩(발표 · 매수 마감 · 시간 손절 시작 · 서버 when 값만 읽음 · 끝난 계획은 없음). 카드는 종목 · 살 값 · 팔 값 · 손절 값 · 수량 이름표 칸 네 개 (1116-01 B · 1125-01 에서 줄 → 칸으로). 손절은 계획의 손절 폭이 있으면 그 값, 없을 때만 기본 규칙.
import Link from "next/link";
import { useState } from "react";
import type { PlanRow } from "@/lib/plans";

import { StockLabel } from "@/components/stock/StockLabel";
import { useQuery } from "@tanstack/react-query";
import { plansApi, MODE_LABEL, MODE_SHORT, STATE_FLOW, STATE_LABEL, TERMINAL_STATES, TP1_MODE_LABEL, errText, isKrSymbol, kst, num, qtyText, usd } from "@/lib/plans";
import { usePlanStatus } from "@/components/plans/ModeBand";
import { ADOPT_NAME, PRICE_NOTE, SOURCE_CHIP, endedLine, ladderLine, missingValues } from "@/components/plans/planView";
import { BTN_LINE, BTN_PRIMARY, CARD, Chip, Notice, StatCell, StatGrid } from "@/components/plans/ui";
import { WhenChips } from "@/components/plans/WhenCard";
import { noteBriefLine, whyBriefLine } from "@/components/plans/WhyCards";

export default function PlansPage() {
  const status = usePlanStatus();
  const q = useQuery({ queryKey: ["plans", "list"], queryFn: () => plansApi.list(), refetchInterval: 20_000, staleTime: 0, retry: false });
  const st = status.data;
  const paperOk = st?.paper_test_enabled === true; // 서버가 true 일 때만 모의 만들기를 보인다

  const rows = q.data?.plans ?? [];
  const open = rows.filter((p) => !TERMINAL_STATES.includes(p.state));
  const closed = rows.filter((p) => TERMINAL_STATES.includes(p.state));
  const [openSyms, setOpenSyms] = useState<Record<string, boolean>>({}); // 종목 코드 → 펼침 (다시 읽어도 유지)
  const toggleSym = (sym: string) => setOpenSyms((m) => ({ ...m, [sym]: !m[sym] }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Link href="/plans/new" aria-label="새 계획 만들기" data-testid="btn-new-plan" className={BTN_PRIMARY}>
          새 계획
        </Link>
        <Link href="/plans/adopt" aria-label="보유 종목 인수하기" data-testid="btn-adopt-plan" className={BTN_LINE}>
          {ADOPT_NAME}
        </Link>
        {paperOk && (
          <Link href="/plans/new?mode=paper" aria-label="모의 시험 계획 만들기" data-testid="btn-new-paper" className={BTN_LINE}>
            모의 시험 계획 만들기
          </Link>
        )}
      </div>

      {q.isLoading && <p className="text-sm text-muted-foreground">계획을 읽는 중입니다</p>}
      {q.error && <Notice tone="warn" testid="plans-error">{errText(q.error)}</Notice>}
      {q.data && rows.length === 0 && <Notice testid="plans-empty">아직 계획이 없습니다. 「새 계획」 으로 초안을 만들 수 있습니다.</Notice>}

      {open.length > 0 && <OpenGroups rows={open} openSyms={openSyms} onToggle={toggleSym} />}
      {closed.length > 0 && <PlanList title="끝난 계획" rows={closed} testid="plans-closed" />}
    </div>
  );
}

function PlanList({ title, rows, testid }: { title: string; rows: PlanRow[]; testid: string }) {
  const [shown, setShown] = useState(false); // 끝난 계획은 접힌 채로 시작한다 (1202-01)
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="text-base font-bold">
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-expanded={shown}
          aria-controls={testid}
          data-testid={`${testid}-toggle`}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2 text-left hover:bg-muted/50"
        >
          <span>
            {title} <span className="text-sm font-normal tabular-nums text-muted-foreground">{rows.length}건</span>
          </span>
          <span className="shrink-0 text-sm font-medium text-primary">{shown ? "접기 ▲" : "펼치기 ▼"}</span>
        </button>
      </h2>
      {shown && (
        <ul id={testid} data-testid={testid} className="space-y-3">
          {rows.map((p) => <PlanCard key={p.id} p={p} />)}
        </ul>
      )}
    </section>
  );
}

// 진행 중 계획을 종목(symbol)으로 묶는다. 종목 순서는 목록에 처음 나온 순서.
function OpenGroups({ rows, openSyms, onToggle }: { rows: PlanRow[]; openSyms: Record<string, boolean>; onToggle: (sym: string) => void }) {
  const order: string[] = [];
  const by = new Map<string, PlanRow[]>();
  for (const p of rows) {
    if (!by.has(p.symbol)) { by.set(p.symbol, []); order.push(p.symbol); }
    by.get(p.symbol)!.push(p);
  }
  return (
    <section aria-label="진행 중 계획" className="space-y-2">
      <h2 className="text-base font-bold">
        진행 중 계획 <span className="text-sm font-normal tabular-nums text-muted-foreground">{rows.length}건 · 종목 {order.length}개</span>
      </h2>
      <ul data-testid="plans-open" className="space-y-3">
        {order.map((sym) => {
          const g = by.get(sym)!;
          const shown = openSyms[sym] === true;
          const lead = g.reduce((a, b) => (stageRank(b.state) > stageRank(a.state) ? b : a));
          const modeKeys = Array.from(new Set(g.map((p) => p.mode)));
          // 종류가 하나면 긴 이름, 섞이면 짧은 이름을 「 / 」로 잇는다 (「모의 시험 · 토스 주문 없음」의 「 · 」와 헷갈리지 않게)
          const modes = modeKeys.map((m) => (modeKeys.length > 1 ? MODE_SHORT[m] : MODE_LABEL[m]) ?? "알 수 없는 종류");
          const modeSep = modeKeys.length > 1 ? " / " : " · ";
          const halted = g.some((p) => p.state === "HALTED");
          const panel = `plans-group-${sym}`;
          return (
            <li key={sym} className="space-y-2" data-testid={`plans-group-${sym}`}>
              <button
                type="button"
                onClick={() => onToggle(sym)}
                aria-expanded={shown}
                aria-controls={panel}
                data-testid={`plans-group-toggle-${sym}`}
                className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-2 text-left hover:bg-muted/50"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-base font-bold"><StockLabel code={sym} name={g[0].name} market={isKrSymbol(sym) ? "KR" : "US"} link={false} /></span>
                  <span className="text-sm tabular-nums text-muted-foreground">계획 {g.length}건</span>
                  <Chip tone={lead.state === "HALTED" ? "warn" : "on"}>{STATE_LABEL[lead.state] ?? "알 수 없는 단계"}</Chip>
                  <span className="text-xs text-muted-foreground">{modes.join(modeSep)}</span>
                  {Array.from(new Set(g.map((p) => SOURCE_CHIP[p.source] ?? "직접 만듦"))).map((c) => <Chip key={c} testid={`group-source-${sym}`}>{c}</Chip>)}
                  {g.some((p) => p.state === "DRAFT" && missingValues(p).length > 0) && <Chip tone="warn" testid={`group-missing-${sym}`}>값 빠짐</Chip>}
                  {halted && lead.state !== "HALTED" && <Chip tone="warn">{STATE_LABEL.HALTED}</Chip>}
                </span>
                <span className="shrink-0 text-sm font-medium text-primary">{shown ? "접기 ▲" : "펼치기 ▼"}</span>
              </button>
              {shown && (
                <ul id={panel} className="space-y-3">
                  {g.map((p) => <PlanCard key={p.id} p={p} />)}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// 가장 앞선 단계 (STATE_FLOW 순서 · 정지 · 인수 대기는 흐름 밖이라 따로 매김)
function stageRank(state: string): number {
  const i = STATE_FLOW.indexOf(state);
  if (i >= 0) return i + 1;
  if (state === "ENTRY_RETRY") return STATE_FLOW.indexOf("ENTRY_ARMED") + 1;
  return 0; // ADOPT_PENDING · HALTED 등
}

function PlanCard({ p }: { p: PlanRow }) {
  const qty = p.params.qty ?? p.params.adopt?.qty;
  const warn = p.state === "HALTED";
  const adopt = p.source === "adopt";
  const lad = ladderLine(p.params);
  const stopVal = lad.text.replace(/^손절: 평균 매수가 기준 /, "").replace(/ \(기본 규칙\)$/, "");
  const qtyOk = num(qty) !== null && (num(qty) ?? 0) > 0;
  const terminal = TERMINAL_STATES.includes(p.state);
  const noValue = p.state === "DRAFT" && missingValues(p).length > 0; // 1205-02 · 값 빠진 초안은 승인할 수 없다
  return (
    <li>
              <Link href={`/plans/${p.id}`} aria-label={`계획 ${p.id} ${p.symbol} 상세`} data-testid={`plan-row-${p.id}`} className={`${CARD} min-h-[44px] space-y-3`}>
                <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-lg font-bold" data-testid={`row-symbol-${p.id}`}><StockLabel code={p.symbol} name={p.name} market={isKrSymbol(p.symbol) ? "KR" : "US"} link={false} /></span>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="tabular-nums" title="만든 순서대로 붙는 계획 고유 번호이며 바뀌지 않습니다">계획 {p.id}</span>
                      <span>{MODE_LABEL[p.mode] ?? "알 수 없는 종류"}</span>
                      {adopt && <span>{ADOPT_NAME}</span>}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    <Chip testid={`chip-source-${p.id}`}>{SOURCE_CHIP[p.source] ?? "직접 만듦"}</Chip>
                    {noValue && <Chip tone="warn" testid={`chip-missing-${p.id}`}>값 빠짐</Chip>}
                    <Chip tone={warn ? "warn" : terminal ? "plain" : "on"}>{STATE_LABEL[p.state] ?? "알 수 없는 단계"}</Chip>
                  </span>
                </span>
                {terminal && <span className="block text-sm text-muted-foreground" data-testid={`row-ended-${p.id}`}>{endedLine(p, kst)}</span>}
                {!terminal && <WhenChips when={p.when} id={p.id} />}
                <StatGrid>
                  <StatCell
                    label="살 값"
                    testid={`row-buy-${p.id}`}
                    lines={adopt ? [{ k: "평균 단가", v: usd(p.params.adopt?.avg_price ?? p.avg_price) }] : [{ k: "매수 감시가", v: usd(p.params.buy_watch) }, { k: "매수 주문가", v: usd(p.params.buy_order) }]}
                  />
                  <StatCell label="팔 값" testid={`row-sell-${p.id}`} lines={[{ k: "1차 익절 감시가", v: usd(p.params.tp1_watch) }, { k: "1차 익절 주문가", v: usd(p.params.tp1_order) }]} />
                  <StatCell label="손절" testid={`row-stop-${p.id}`} lines={[{ v: stopVal.split(" · ").map((x, i) => <span key={i}>{i > 0 ? " · " : ""}<span className="whitespace-nowrap">{x}</span></span>) }]} note={<span className="break-keep">{lad.isDefault ? "평균 매수가 기준 · 기본 규칙" : "평균 매수가 기준"}</span>} />
                  <StatCell label="수량" testid={`row-qty-${p.id}`} lines={[{ v: qtyText(qty) }]} note={qtyOk || terminal ? undefined : "값이 빠져 있습니다"} />
                </StatGrid>
                {p.source === "manual" ? (
                  <span className="block break-words text-sm text-muted-foreground" data-testid={`row-why-${p.id}`}>{noteBriefLine(p)}</span>
                ) : whyBriefLine(p.why) && (
                  <span className="block text-sm text-muted-foreground tabular-nums" data-testid={`row-why-${p.id}`}>{whyBriefLine(p.why)}</span>
                )}
                <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
                  <span data-testid={`row-conds-${p.id}`}>걸린 조건주문 {p.live_cond_count ?? "확인 못 함"}{typeof p.live_cond_count === "number" ? "건" : ""}</span>
                  <span data-testid={`row-tp1-${p.id}`}>1차 익절 {p.tp1_mode ? TP1_MODE_LABEL[p.tp1_mode] : "정해지지 않음"}</span>
                  <span data-testid={`row-price-${p.id}`}>현재가 {p.price != null ? `${usd(p.price, 4)} · ${kst(p.price_at)}` : p.state === "DRAFT" ? "승인 전이라 실행기가 아직 시세를 읽지 않습니다" : "확인 못 함"}</span>
                </span>
                <span className="block text-xs text-muted-foreground" data-testid={`row-note-${p.id}`}>{PRICE_NOTE}</span>
              </Link>
            </li>
          
  );
}
