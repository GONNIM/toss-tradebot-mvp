"use client";

// 1201-02 · 종목 화면 「새 계획으로」 단추 (관리자 로그인일 때만 보임).
// 1205-02 · 누르면 빈 초안을 바로 만들지 않고 새 계획 화면(/plans/new?symbol=<코드>)을 그 종목으로 열어 값을 넣게 한다.
// 저장하기 전에는 계획이 만들어지지 않고, 저장한 초안도 승인하기 전에는 주문하지 않는다 (서버 engine.create_draft 는 계획 행과 기록 한 줄만 쓴다).
// 국내 종목: 계획 실행기가 미국 전용이라 서버가 국내 초안의 승인을 막는다 (engine.KR_APPROVAL_BLOCK) — 보관만 된다.
// 같은 종목에 끝나지 않은 계획이 있으면 단추 대신 「열린 계획 보기」 링크.
import Link from "next/link";
import type { StockOpenPlan } from "@/lib/api";

export const KR_PLAN_NOTE = "국내 종목은 메모만 적어 초안으로 보관합니다 · 계획 실행기는 지금 미국 종목만 주문합니다";
export const US_PLAN_NOTE = "새 계획 화면이 열립니다 · 값을 넣고 저장해야 초안이 만들어지고, 승인하기 전에는 주문하지 않습니다";

const BTN =
  "inline-flex min-h-[44px] items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50";
const LINK = "inline-flex min-h-[44px] items-center text-sm font-medium text-primary hover:text-primary/70";

export function NewPlanButton({
  ticker,
  market,
  openPlan,
}: {
  ticker: string;
  market: "KR" | "US";
  openPlan: StockOpenPlan | null | undefined;
}) {
  if (openPlan?.id != null) {
    return (
      <Link href={`/plans/${openPlan.id}`} className={LINK} data-testid="open-plan-link">
        열린 계획 보기
      </Link>
    );
  }
  return (
    <div className="space-y-1" data-testid="new-plan">
      <Link href={`/plans/new?symbol=${encodeURIComponent(ticker)}`} className={BTN} data-testid="new-plan-button">
        새 계획으로
      </Link>
      <p className="text-xs text-muted-foreground">{market === "KR" ? KR_PLAN_NOTE : US_PLAN_NOTE}</p>
    </div>
  );
}
