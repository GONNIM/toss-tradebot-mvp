"use client";

// 1128-01 · 거래량 막대 (가격 그림 아래 작은 그림 · 같은 날짜 칸).
// 올라간 날(주)은 빨강 · 내려간 날은 파랑 (한국식 · 전날 종가 대비) · 첫 점·같은 값은 회색. 막대 위에 숫자는 쓰지 않고 마우스 올림에서만 보인다.
// 거래량이 없는 날(null)은 막대를 그리지 않는다. 가격 그림과 가로 칸이 맞도록 왼쪽 축 너비(58)와 오른쪽 여백을 같게 쓴다.
// 1201-03 · 가격 그림이 나오는 모든 곳에서 늘 켠다 (사용자 지시 12/01 · 1128-01 의 「기본 꺼짐」을 바꿈).
// 자료에 거래량이 하나도 없으면 막대 자리에 VolumeNone 한 줄을 보인다 (빈 칸으로 두지 않음).
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { VolBar, volColor, volumeKo } from "@/lib/stock-display";

type Unit = "일" | "주" | "월";
// 범례 낱말 — 「전날보다 오른 일」 · 「전주보다 오른 주」 · 「전달보다 오른 월」
const PREV_WORD: Record<Unit, string> = { 일: "날", 주: "주", 월: "달" };

function Tip({ active, payload, unit }: { active?: boolean; payload?: { payload: VolBar }[]; unit: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-border bg-background p-2 text-xs tabular-nums shadow-none">
      <div>{p.x.slice(0, 10)}</div>
      <div>{unit} 거래량 {volumeKo(p.v)}</div>
    </div>
  );
}

export const VOLUME_NONE_TEXT = "거래량 자료가 없습니다";

export function VolumeNone() {
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="volume-none">
      {VOLUME_NONE_TEXT}
    </p>
  );
}

/** leftMargin · axisWidth 는 위 가격 그림의 왼쪽 여백 · 왼쪽 축 너비와 맞춘다 (기본 0 · 58 = MaChart). */
export function VolumeBars({ bars, rightMargin, unit, leftMargin = 0, axisWidth = 58 }: {
  bars: VolBar[]; rightMargin: number; unit: Unit; leftMargin?: number; axisWidth?: number;
}) {
  return (
    <div className="space-y-1" data-testid="volume-bars">
      <div className="h-[64px] w-full" role="img" aria-label={`${unit}별 거래량 · 오른 ${unit} 빨강 · 내린 ${unit} 파랑`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={bars} margin={{ top: 2, right: rightMargin, bottom: 0, left: leftMargin }} barCategoryGap={0}>
            <XAxis dataKey="x" hide />
            <YAxis width={axisWidth} tick={false} axisLine={false} tickLine={false} domain={[0, "auto"]} />
            <Tooltip content={<Tip unit={unit} />} isAnimationActive={false} cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }} />
            <Bar dataKey="v" isAnimationActive={false} minPointSize={0}>
              {bars.map((b) => (
                <Cell key={b.x} fill={volColor(b.up)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        <span>거래량 ({unit}별)</span>
        <span><span className="mr-1 inline-block h-2 w-3 align-middle" style={{ background: volColor(true) }} />전{PREV_WORD[unit]}보다 오른 {unit}</span>
        <span><span className="mr-1 inline-block h-2 w-3 align-middle" style={{ background: volColor(false) }} />내린 {unit}</span>
      </div>
    </div>
  );
}
