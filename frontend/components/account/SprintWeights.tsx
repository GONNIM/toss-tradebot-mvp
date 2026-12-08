"use client";

// 1206-01 ㉡ ① · 목표 대비 비중 — 막대 위에 목표 눈금 · 차이 큰 3개 먼저 · 넘침은 warn 색 · 분모 이름 표시.
// 미분류가 문턱 이상이면 비교를 내지 않고 안내만 한다 (산출 보류).
import type { SprintSummary } from "@/lib/sprint";

interface Row { bucket: string; current: number; target: number; diff: number; off: boolean; cash: boolean }

function rowsOf(s: SprintSummary): Row[] {
  const cur = new Map(s.weights.map((w) => [w.bucket, w.pct ?? 0]));
  const names = Array.from(new Set([...Object.keys(s.settings.target_weights), ...s.weights.map((w) => w.bucket)])).filter((b) => b !== "미분류");
  return names.map((b) => {
    const target = s.settings.target_weights[b] ?? 0;
    const current = cur.get(b) ?? 0;
    return { bucket: b, current, target, diff: current - target, off: target <= 0 && b !== "현금", cash: b === "현금" };
  }).filter((r) => (r.current > 0 || r.target > 0) && !(r.cash && !s.weights_basis.includes_cash)).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

function Bar({ r, note }: { r: Row; note?: string }) {
  const over = r.diff >= 1 && !r.cash ? true : r.off;
  const label = r.off ? `목표에 없는 묶음 ${r.current.toFixed(1)}%` : `현재 ${r.current.toFixed(1)}% · 목표 ${r.target}%`;
  const gap = r.cash ? "토스 현금만 · ISA 예수금 빠짐" : Math.abs(r.diff) < 1 ? "목표에 가깝습니다" : r.diff > 0 ? `${r.diff.toFixed(1)}%p 많음` : `${Math.abs(r.diff).toFixed(1)}%p 적음`;
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap justify-between gap-x-2 text-sm"><span className="font-medium">{r.bucket}</span><span className="tabular-nums text-muted-foreground">{label}</span></div>
      <div className="relative h-3 rounded-full bg-muted" aria-hidden>
        <div className={`h-full rounded-full ${over ? "bg-warn" : "bg-primary"}`} style={{ width: `${Math.min(100, r.current)}%` }} />
        {r.target > 0 && <span className="absolute -top-1 h-5 w-0.5 bg-foreground" style={{ left: `${Math.min(100, r.target)}%` }} />}
      </div>
      <p className={`text-xs ${over ? "text-warn" : "text-muted-foreground"}`}>{gap}{note ? ` · ${note}` : ""}</p>
    </li>
  );
}

export function SprintWeights({ s }: { s: SprintSummary }) {
  const u = s.unclassified_gate;
  const note = !u.suppressed && s.unclassified_pct > 0 ? `미분류 ${s.unclassified_pct}% 때문에 최대 ${s.unclassified_pct}%p 달라질 수 있음` : undefined;
  const rows = rowsOf(s);
  const head = rows.slice(0, 3), rest = rows.slice(3);
  return (
    <section id="sprint-weights" className="space-y-3 rounded-[14px] border border-border bg-card p-4" aria-label="목표 대비 비중" data-testid="sprint-weights">
      <div>
        <h3 className="text-base font-semibold">내 돈이 놓인 곳 · 목표 대비</h3>
        <p className="text-xs text-muted-foreground">막대 = 지금 비중 · 세로 눈금 = 목표 비중 · 분모: {s.weights_basis.name}</p>
      </div>
      {s.partial ? (
        <p className="text-sm text-warn">토스 조회 실패로 비중을 계산하지 못했습니다.</p>
      ) : u.suppressed ? (
        <div className="space-y-1" data-testid="weights-suppressed">
          <p className="text-sm text-warn">묶음 표에 없는 종목이 보유의 {s.unclassified_pct}%라 목표 비교를 보류했습니다(문턱 {u.gate_pct}%).</p>
          <p className="text-sm">「종목 → 묶음」 표를 먼저 채워 주십시오. 표가 채워지면 목표와 얼마나 다른지 보입니다.</p>
        </div>
      ) : (
        <>
          {s.unclassified_pct > 0 && <p className="text-sm text-warn">묶음 표에 없는 종목이 {s.unclassified_pct}%입니다. 비중이 부정확할 수 있습니다.</p>}
          <ul className="space-y-3">{head.map((r) => <Bar key={r.bucket} r={r} note={note} />)}</ul>
          {rest.length > 0 && (
            <details>
              <summary className="min-h-[44px] cursor-pointer text-sm font-medium leading-[44px]">나머지 {rest.length}개 보기</summary>
              <ul className="mt-2 space-y-3">{rest.map((r) => <Bar key={r.bucket} r={r} note={note} />)}</ul>
            </details>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">{s.weights_basis.text} · {s.weights_basis.cash_note} · 기준 {s.progress.as_of}</p>
    </section>
  );
}
