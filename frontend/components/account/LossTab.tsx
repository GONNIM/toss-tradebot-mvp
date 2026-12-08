"use client";

// 1206-01 ㉡ ① · 「손실 종목」 탭 — 토스(실시간) + 카카오 ISA(캡처) 손실 종목 한 표.
// 판단 칸 문구는 서버 고정 문구(loss_judgment.py)를 그대로 보인다. 주문 단추 없음. 로그인 전용.
import { useQuery } from "@tanstack/react-query";
import { MaChart } from "@/components/account/MaChart";
import { api } from "@/lib/api";
import { toneOf } from "@/lib/holdings-swing";
import { LOSS_EMPTY_TEXT, lossPctText, sourceLabel, turnedLabel, weightText, type LossItem, type LossResponse } from "@/lib/loss-tab";

const TONE = { up: "text-up", down: "text-down", flat: "text-muted-foreground" } as const;

function Judgment({ i, j }: { i: LossItem; j: NonNullable<LossResponse["judgment"]> }) {
  if (i.turned) {
    return (
      <section className="space-y-1 rounded-lg border border-border bg-muted/30 p-3 text-sm" data-testid="loss-judgment">
        <p className="text-xs font-semibold text-warn">{j.head}</p>
        <p>{j.turned_note}</p>
      </section>
    );
  }
  return (
    <section className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm" aria-label="판단" data-testid="loss-judgment">
      <p className="text-xs font-semibold text-warn">{j.head}</p>
      <p>{j.entry_check}</p>
      {i.cleanup_rank !== null && (
        <p className="text-xs text-muted-foreground">
          정리 순서 {i.cleanup_rank}번째
          {i.off_target ? " · 목표에 없는 묶음" : i.bucket_diff_pct !== null ? ` · 묶음 비중 목표 대비 ${i.bucket_diff_pct > 0 ? "+" : ""}${i.bucket_diff_pct}%p` : ""}
        </p>
      )}
      {i.replacements.length > 0 && (
        <div data-testid="loss-replacements">
          <p className="text-xs text-muted-foreground">{j.replace_head}</p>
          <p>{i.replacements.join(" · ")}</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{j.no_order_button}</p>
    </section>
  );
}

function Card({ i, j }: { i: LossItem; j: NonNullable<LossResponse["judgment"]> }) {
  const tone = TONE[toneOf(i.loss_pct)];
  return (
    <li className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid={`loss-item-${i.key}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div>
          <h3 className="text-base font-semibold">
            {i.name}
            {i.symbol ? <span className="ml-1 text-xs font-normal text-muted-foreground">({i.symbol})</span> : null}
          </h3>
          <p className="text-xs text-muted-foreground">{sourceLabel(i)} · 묶음 {i.bucket}</p>
        </div>
        <div className="text-right">
          {i.turned ? (
            <span className="rounded-full border border-border px-2 py-0.5 text-xs">{turnedLabel(i)}</span>
          ) : (
            <span className={`text-lg font-bold tabular-nums ${tone}`}>{lossPctText(i.loss_pct)}</span>
          )}
          <p className="text-xs tabular-nums text-muted-foreground">비중 {weightText(i.weight_pct)}</p>
        </div>
      </div>
      {i.violations.length > 0 && (
        <ul className="space-y-0.5 text-xs text-warn" data-testid="loss-violations">
          {i.violations.map((v) => (
            <li key={v.rule + v.detail}>{v.title} · {v.detail}</li>
          ))}
        </ul>
      )}
      {i.source === "toss" && i.chart && <MaChart chart={i.chart} />}
      <Judgment i={i} j={j} />
    </li>
  );
}

export function LossTab({ isAdmin }: { isAdmin: boolean }) {
  const q = useQuery<LossResponse>({
    queryKey: ["account", "loss"],
    queryFn: api.account.loss,
    enabled: isAdmin,
    retry: false,
    refetchInterval: 60_000,
  });
  if (!isAdmin) return <p className="text-sm text-muted-foreground">로그인하면 손실 종목 화면이 보입니다.</p>;
  if (q.isLoading) return <p className="text-sm text-muted-foreground">불러오는 중…</p>;
  if (q.error || !q.data) return <p className="text-sm text-muted-foreground">불러오지 못했습니다. 로그인이 풀렸거나 서버 오류일 수 있습니다.</p>;
  const d = q.data;
  if (!d.ok) return <p className="rounded-lg border border-warn/50 bg-warn/10 p-4 text-sm text-warn">{d.error_reason}</p>;
  const j = d.judgment!;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-background p-4" aria-label="손실 종목">
      <div>
        <h2 className="text-base font-semibold">손실 종목</h2>
        <p className="text-xs text-muted-foreground">
          토스증권(실시간)과 카카오 ISA(캡처 기준) 손실 종목을 손실 % 큰 순으로 모았습니다. 나만 보는 화면이며 추정 · 보장 아님입니다.
          {d.counts && ` 손실 ${d.counts.loss}개 · 흑자 전환 ${d.counts.turned}개 · 규칙 위반이 있는 종목 ${d.counts.violations}개`}
        </p>
      </div>
      {d.items.length === 0 ? (
        <p className="text-sm" data-testid="loss-empty">{LOSS_EMPTY_TEXT}</p>
      ) : (
        <ul className="space-y-3">{d.items.map((i) => <Card key={i.key} i={i} j={j} />)}</ul>
      )}
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        {d.denominator && <li>{d.denominator}{d.basis && !d.basis.includes_cash ? ` · ${d.basis.cash_note}` : ""}</li>}
        <li>{j.order_rule}</li>
        <li>{j.isa_note}</li>
      </ul>
    </section>
  );
}
