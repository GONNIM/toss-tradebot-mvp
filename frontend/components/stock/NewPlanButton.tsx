"use client";

// 1201-02 · 종목 화면 「새 계획으로」 단추 (관리자 로그인일 때만 보임).
// 누르면 기존 POST /api/v1/plans 로 이 종목의 초안(실전 · 직접 만든 계획 · 값 비움)을 만들고 그 계획 화면으로 간다.
// 초안은 승인 전까지 주문하지 않는다 (서버 engine.create_draft 는 계획 행과 기록 한 줄만 쓴다).
// 국내 종목: 계획 실행기가 미국 전용이라 서버가 국내 초안의 승인을 막는다 (engine.KR_APPROVAL_BLOCK) — 보관만 된다.
// 같은 종목에 끝나지 않은 계획이 있으면 단추 대신 「열린 계획 보기」 링크.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { StockOpenPlan } from "@/lib/api";
import { PlanApiError, errText, plansApi } from "@/lib/plans";

const TERMINAL = new Set(["CLOSED", "CANCELLED"]);
export const KR_PLAN_NOTE = "국내 종목은 초안으로 보관만 됩니다 · 계획 실행기는 지금 미국 종목만 주문합니다";
export const US_PLAN_NOTE = "초안으로 저장됩니다 · 승인하기 전에는 주문하지 않습니다";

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
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [found, setFound] = useState<number | null>(null);

  const openId = openPlan?.id ?? found;
  if (openId != null) {
    return (
      <Link href={`/plans/${openId}`} className={LINK} data-testid="open-plan-link">
        열린 계획 보기
      </Link>
    );
  }

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const r = await plansApi.create({ symbol: ticker, mode: "live", source: "manual", params: {} });
      router.push(`/plans/${r.plan.id}`);
    } catch (e) {
      if (e instanceof PlanApiError && e.status === 409) {
        // 같은 종목에 열린 계획이 생겼다 → 목록에서 찾아 그 계획으로 안내
        try {
          const l = await plansApi.list();
          const hit = l.plans.find((p) => p.symbol === ticker && !TERMINAL.has(p.state));
          if (hit) {
            setFound(hit.id);
            setBusy(false);
            return;
          }
        } catch {
          // 목록을 못 읽으면 서버 문구를 그대로 보인다
        }
      }
      setErr(errText(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1" data-testid="new-plan">
      <button type="button" onClick={create} disabled={busy} className={BTN} data-testid="new-plan-button">
        {busy ? "만드는 중…" : "새 계획으로"}
      </button>
      <p className="text-xs text-muted-foreground">{market === "KR" ? KR_PLAN_NOTE : US_PLAN_NOTE}</p>
      {err && (
        <p role="alert" className="text-sm text-warn">
          {err}
        </p>
      )}
    </div>
  );
}
