"use client";

// 1206-01 ㉡ ① · 「1억 모으기」 영웅 칸 — 진척 % 큰 숫자 · 굵은 막대 · 남은 돈 · 계좌 칩 · 근거 한 줄(접지 않음).
import { won, type SprintSummary } from "@/lib/sprint";

const MILESTONES = [25, 50, 75];

export function SprintHero({ s }: { s: SprintSummary }) {
  const pct = s.progress.pct;
  const shown = Math.min(100, Math.max(0, pct ?? 0));
  const remain = Math.max(0, s.goal_amount - s.total);
  const warns: string[] = [];
  if (!s.accounts.toss.ok) warns.push("토스 조회 실패");
  else if (!s.accounts.toss.cash_ok) warns.push("토스 현금 제외");
  if (s.accounts.isa.snapshot_id === null) warns.push("ISA 캡처 없음 · 토스 값만");
  else if (s.accounts.isa.stale) warns.push(`ISA 캡처 ${s.accounts.isa.age_days}일 전`);
  return (
    <section className="space-y-3 rounded-[14px] border border-border bg-card p-4" aria-label="1억 진척" data-testid="sprint-hero">
      {pct === null ? (
        <div>
          <p className="text-2xl font-bold text-muted-foreground">합계 보류</p>
          <p className="text-sm text-warn">{s.partial_note ?? "토스에서 값을 받지 못해 합계를 내지 않았습니다."}</p>
        </div>
      ) : (
        <div>
          <p className="text-sm text-muted-foreground">목표 {won(s.goal_amount)}까지</p>
          <p className="text-4xl font-bold tabular-nums text-foreground">{pct.toFixed(1)}%</p>
          <p className="text-sm tabular-nums">지금 {won(s.total)} · 남은 돈 {won(remain)}</p>
        </div>
      )}
      <div className="relative h-4 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(shown)} aria-valuemin={0} aria-valuemax={100} aria-label="목표 진척">
        <div className="h-full rounded-full bg-primary" style={{ width: `${shown}%` }} />
        {MILESTONES.map((m) => <span key={m} className="absolute top-0 h-full w-px bg-background/70" style={{ left: `${m}%` }} aria-hidden />)}
      </div>
      <ul className="flex flex-wrap gap-2 text-sm">
        <li className="rounded-full border border-border px-3 py-2 tabular-nums">토스 {s.accounts.toss.ok ? won(s.accounts.toss.sum) : "조회 실패"}</li>
        <li className="rounded-full border border-border px-3 py-2 tabular-nums">ISA {s.accounts.isa.total === null ? "캡처 없음" : won(s.accounts.isa.total)}</li>
        {warns.map((w) => <li key={w} className="rounded-full border border-warn px-3 py-2 text-warn">{w}</li>)}
      </ul>
      <p className="text-xs text-muted-foreground">
        근거: 토스 보유 평가 + 토스 주문 가능 현금 + ISA 캡처 평가 합계 ÷ 목표 금액 · ISA 예수금 빠짐 · 기준 {s.progress.as_of} · {s.progress.note}
      </p>
    </section>
  );
}
