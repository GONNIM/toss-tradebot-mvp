"use client";

// 1206-01 ㉡ ① · 「지금 할 일」 1개 카드. 주문 단추가 아니다 (화면 안 위치로 가거나 다시 불러올 뿐).
import { pickHeadline, type SprintSummary } from "@/lib/sprint";

const BAR = { warn: "border-l-warn", primary: "border-l-primary", muted: "border-l-border" } as const;

export function SprintHeadline({ s, onRetry, onIsa }: { s: SprintSummary; onRetry: () => void; onIsa?: () => void }) {
  const h = pickHeadline(s);
  const go = () => {
    if (!h.action) return;
    if (h.action.target === "retry") return onRetry();
    if (h.action.target === "isa") {
      if (onIsa) return onIsa();
      window.location.href = "/account?view=isa";
      return;
    }
    const id = h.action.target === "buckets" ? "sprint-buckets" : h.action.target === "checks" ? "sprint-checks" : "sprint-weights";
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <section className={`space-y-1 rounded-[14px] border border-border border-l-4 bg-card p-4 ${BAR[h.tone]}`} aria-label="지금 할 일" data-testid="sprint-headline">
      <p className="text-xs font-semibold text-muted-foreground">지금 할 일 1가지</p>
      <p className={`text-base font-semibold ${h.tone === "warn" ? "text-warn" : "text-foreground"}`}>{h.title}</p>
      <p className="text-sm text-muted-foreground">{h.detail}</p>
      {h.action && (
        <button type="button" onClick={go} className="mt-1 min-h-[44px] rounded-full border border-border px-4 text-sm font-medium hover:bg-muted">
          {h.action.label}
        </button>
      )}
    </section>
  );
}
