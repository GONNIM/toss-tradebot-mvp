"use client";

// 1206-01 ㉡ ① · 시나리오 — 가정 범위 그림(연 0 · 4 · 8 · 12%) · 월 슬라이더 · 「N년 안에 닿으려면 매달 얼마」 표.
// 식은 lib/sprint.ts (서버와 같은 식 · 고정 예시 표로 맞춤). 매달 넣을 돈이 미정(0)이어도 쓸모 있게 보인다.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { errText, manText, monthsToGoal, projectSeries, sprintApi, spanText, won, type SprintSummary } from "@/lib/sprint";

const manWon = (v: number) => (manText(v).endsWith("만") ? `${manText(v)}원` : manText(v));
const QUICK = [0, 300_000, 500_000, 1_000_000, 2_000_000];
const COLORS = ["hsl(var(--muted-foreground))", "hsl(var(--primary))", "hsl(var(--primary))", "hsl(var(--warn))"];

export function SprintScenario({ s }: { s: SprintSummary }) {
  const qc = useQueryClient();
  const [monthly, setMonthly] = useState<number>(s.monthly_plan);
  const rates = [0, ...s.settings.rates_pct.filter((r) => r !== 0)];
  const save = useMutation({
    mutationFn: (n: number) => sprintApi.setMonthly(n),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["account", "sprint"] }); },
  });
  if (s.partial || !s.required_monthly) {
    return (
      <section className="space-y-1 rounded-[14px] border border-border bg-card p-4" aria-label="시나리오">
        <h3 className="text-base font-semibold">언제쯤 닿나</h3>
        <p className="text-sm text-warn">합계가 없어 계산하지 않았습니다. 토스 조회가 성공하면 보입니다.</p>
      </section>
    );
  }
  const years = 15;
  const data = projectSeries(s.total, monthly, rates, years).map((p) => {
    const vals = rates.map((r) => p[`r${r}`]);
    return { ...p, band: [Math.min(...vals), Math.max(...vals)] as [number, number] };
  });
  const goalEok = s.goal_amount;
  // 세로축: 목표 금액을 5칸으로 나눈 고른 눈금 · 가장 높은 선까지 덮음 (1206-01 Aside 7차 · 0.9억 빠짐)
  const dataMax = Math.max(goalEok * 1.1, ...data.map((p) => p.band[1]));
  let yStep = goalEok > 0 ? goalEok / 5 : Math.max(dataMax / 5, 1);
  while (dataMax / yStep > 8) yStep *= 2;
  const yTop = Math.ceil(dataMax / yStep) * yStep;
  const yTicks = Array.from({ length: Math.round(yTop / yStep) + 1 }, (_, i) => i * yStep);
  const saved = s.monthly_plan;
  const rows = s.required_monthly.rows;
  const yearsList = Array.from(new Set(rows.map((r) => r.years)));
  return (
    <section className="space-y-3 rounded-[14px] border border-border bg-card p-4" aria-label="시나리오" data-testid="sprint-scenario">
      <div>
        <h3 className="text-base font-semibold">언제쯤 닿나</h3>
        <p className="text-sm font-medium text-warn">가정 범위 · 확률 아님</p>
      </div>
      <div className="h-[220px] w-full" role="img" aria-label={`가로는 연수 0~${years}년, 세로는 자산입니다. 연 ${rates.join(" · ")}% 가정 선과 목표 금액 선을 그렸습니다.`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="year" tick={{ fontSize: 12 }} tickFormatter={(v) => `${v}년`} interval={2} />
            <YAxis tick={{ fontSize: 12 }} width={44} domain={[0, yTop]} ticks={yTicks} interval={0} tickFormatter={(v) => `${Math.round(v / 10000_0000 * 10) / 10}억`} />
            <Area dataKey="band" stroke="none" fill="hsl(var(--primary))" fillOpacity={0.1} isAnimationActive={false} />
            {rates.map((r, i) => (
              <Line key={r} dataKey={`r${r}`} stroke={COLORS[Math.min(i, COLORS.length - 1)]} dot={false} strokeWidth={r === 8 ? 2.5 : 1.5}
                strokeDasharray={r === 0 ? "4 3" : undefined} isAnimationActive={false} />
            ))}
            <ReferenceLine y={goalEok} stroke="hsl(var(--warn))" strokeDasharray="6 4" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-muted-foreground">
        선: {rates.map((r) => `연 ${r}%`).join(" · ")} 가정 · 점선 가로선 = 목표 금액 · 손실이 나는 해는 그리지 않았습니다(연 0%가 가장 낮은 가정) · 근거: 매달 말 넣음 · 세금 · 수수료 제외 · 기준 {s.progress.as_of} · {s.progress.note}
      </p>

      <div className="space-y-2 border-t border-border pt-3">
        <label className="block text-sm font-medium" htmlFor="sprint-monthly">매달 넣는다면 <span className="tabular-nums">{won(monthly)}</span></label>
        <input id="sprint-monthly" type="range" min={0} max={3_000_000} step={100_000} value={monthly}
          onChange={(e) => setMonthly(Number(e.target.value))} className="h-11 w-full accent-primary" style={{ touchAction: "pan-y" }} />
        <div className="flex flex-wrap gap-2">
          {QUICK.map((q) => (
            <button key={q} type="button" onClick={() => setMonthly(q)}
              className={`min-h-[44px] rounded-full border px-4 text-sm tabular-nums ${monthly === q ? "border-primary text-primary" : "border-border hover:bg-muted"}`}>
              {q === 0 ? "0" : `${q / 10000}만`}
            </button>
          ))}
        </div>
        <ul className="space-y-1 text-sm">
          {rates.map((r) => {
            const m = monthsToGoal(s.total, monthly, r, s.goal_amount);
            return <li key={r} className="tabular-nums">연 {r}% 가정 · {m === null ? "100년 안에 닿지 않음" : spanText(m)}{m !== null && m > 0 ? " 뒤" : ""}</li>;
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          {monthly === saved ? `저장된 값과 같습니다(${saved === 0 ? "미정" : won(saved)}).` : `이 값은 저장되지 않았습니다. 저장된 값: ${saved === 0 ? "미정" : won(saved)}.`} 가정이며 예상이 아닙니다 · {s.progress.note}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="min-h-[44px] rounded-full border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50"
            disabled={save.isPending || monthly === saved} onClick={() => save.mutate(monthly)}>{save.isPending ? "저장 중…" : "이 금액으로 저장"}</button>
          {save.error && <span className="text-xs text-warn">{errText(save.error)}</span>}
        </div>
      </div>

      <div className="space-y-1 border-t border-border pt-3">
        <h4 className="text-sm font-semibold">닿으려면 매달 넣어야 하는 돈 (단위: 원, 만 = 만원)</h4>
        <table className="w-full table-fixed text-sm tabular-nums">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="p-1.5 font-normal">기간</th>
              {rates.map((r) => <th key={r} className="p-1.5 text-right font-normal">연 {r}%</th>)}
            </tr>
          </thead>
          <tbody>
            {yearsList.map((y) => (
              <tr key={y} className="border-b border-border last:border-0">
                <td className="p-1.5">{y}년</td>
                {rates.map((r) => {
                  const row = rows.find((x) => x.years === y && x.rate_pct === r);
                  return <td key={r} className="p-1.5 text-right">{row ? manText(row.monthly) : "—"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm">예: 연 {rates[Math.min(2, rates.length - 1)]}% 가정이면 10년 안에 닿으려면 매달 약 {manWon(rows.find((x) => x.years === 10 && x.rate_pct === rates[Math.min(2, rates.length - 1)])?.monthly ?? 0)}을 넣으면 닿습니다.</p>
        <p className="text-xs text-muted-foreground">{s.required_monthly.assumption} · 기준 {s.required_monthly.as_of} · {s.required_monthly.note}</p>
      </div>
    </section>
  );
}
