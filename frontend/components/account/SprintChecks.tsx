"use client";

// 1206-01 ㉡ ① · 점검 목록(접힘) · 「이 분석이 본 것 · 못 본 것」 · 계산식(한 곳에 접음).
import type { SprintSummary } from "@/lib/sprint";

function Dot({ ok }: { ok: boolean }) {
  return <span className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${ok ? "bg-primary" : "bg-warn"}`} aria-hidden />;
}

export function SprintChecks({ s }: { s: SprintSummary }) {
  const v = [...s.rules.violations].sort((a, b) => (b.value_pct - b.limit_pct) - (a.value_pct - a.limit_pct));
  return (
    <details id="sprint-checks" className="scroll-mt-20 rounded-[14px] border border-border bg-card p-4" data-testid="sprint-checks">
      <summary className="min-h-[44px] cursor-pointer text-base font-semibold leading-[44px]">점검 목록 ({v.length}건 · 보류 {s.rules.pending.length}건)</summary>
      {v.length === 0 ? <p className="text-sm text-muted-foreground">지금 넘은 규칙이 없습니다. (한 종목 {s.settings.max_single_pct}% · 한 묶음 {s.settings.max_bucket_pct}% · 손실 {s.settings.loss_flag_pct}%)</p> : (
        <ul className="space-y-1">{v.map((x, i) => <li key={i} className="flex gap-2 text-sm"><Dot ok={false} /><span>{x.title} · {x.detail}</span></li>)}</ul>
      )}
      {s.rules.pending.map((m, i) => <p key={i} className="mt-1 text-xs text-muted-foreground">보류: {m}</p>)}
      {s.concentration && (
        <div className="mt-3 border-t border-border pt-2 text-sm">
          <p className="font-medium">집중도 (분모: {s.weights_basis.name})</p>
          <p className="tabular-nums">상위 1개 종목 {s.concentration.top1_pct}% · 상위 5개 종목 {s.concentration.top5_pct}%</p>
          {s.concentration.risk_groups ? (
            <p className="text-muted-foreground">위험 묶음별: {s.concentration.risk_groups.map((g) => `${g.group} ${g.pct}%`).join(" · ")}</p>
          ) : <p className="text-xs text-muted-foreground">{s.concentration.pending_note}</p>}
          <p className="text-xs text-muted-foreground">{s.concentration.note}</p>
        </div>
      )}
    </details>
  );
}

export function SprintTrust({ s }: { s: SprintSummary }) {
  const t = s.accounts.toss, i = s.accounts.isa;
  const items: { ok: boolean; text: string }[] = [
    { ok: t.ok, text: t.ok ? `토스 보유: 읽음 · ${t.as_of ?? "—"}` : "토스 보유: 못 읽음 · 합계 보류" },
    { ok: t.cash_ok, text: t.cash_ok ? "토스 현금: 합계와 비중 분모에 포함" : "토스 현금: 제외(읽지 못함)" },
    { ok: i.snapshot_id !== null && !i.stale, text: i.snapshot_id === null ? "ISA: 캡처 없음" : `ISA: 캡처 ${i.age_days}일 전${i.stale ? " · 14일을 넘었습니다" : ""}` },
    { ok: s.unclassified.length === 0, text: s.unclassified.length === 0 ? "묶음 분류: 모두 분류" : `묶음 분류: ${s.unclassified.length}종목 미분류(${s.weights_basis.name}의 ${s.unclassified_pct}%)` },
  ];
  return (
    <section className="space-y-2 rounded-[14px] border border-border bg-card p-4" aria-label="이 분석이 본 것 · 못 본 것" data-testid="sprint-trust">
      <h3 className="text-base font-semibold">이 분석이 본 것 · 못 본 것</h3>
      <ul className="space-y-1 text-sm">{items.map((x) => <li key={x.text} className="flex gap-2"><Dot ok={x.ok} /><span>{x.text}</span></li>)}</ul>
      <div className="border-t border-border pt-2 text-sm">
        <p className="font-medium">못 본 것</p>
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          <li>ETF 안의 종목 겹침</li>
          <li>두 계좌에 나뉜 같은 종목의 합산</li>
          <li>ISA 예수금 · 출금 · 분배금</li>
          <li>세금 · 수수료</li>
          <li>직전 캡처와 같은 값인지(기록만 하고 경고하지 않음)</li>
        </ul>
      </div>
      <p className="text-xs text-muted-foreground">모든 계산은 추정이며 보장이 아닙니다. 기준 시각: {s.progress.as_of}</p>
      <details>
        <summary className="min-h-[44px] cursor-pointer text-sm font-medium leading-[44px]">계산식 보기</summary>
        <ul className="space-y-1 text-xs text-muted-foreground">
          <li>진척: {s.progress.formula}</li>
          <li>비중: {s.weights_basis.text}</li>
          {s.projection[0] && <li>도달: {s.projection[0].formula} · {s.projection[0].assumption}</li>}
          {s.required_monthly && <li>필요한 매달 금액: {s.required_monthly.formula}</li>}
          <li>권고: {s.advice.formula}</li>
        </ul>
      </details>
    </section>
  );
}
