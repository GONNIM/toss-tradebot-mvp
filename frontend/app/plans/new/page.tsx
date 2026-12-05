"use client";

// /plans/new · 새 계획 초안 (계획서 11절 · v4 8절)
// 화면은 양수 · 1차 익절가 위치만 직접 본다. 수량 · 상한 · 매수 가능 금액 · 가격 단위 · 값 이상 여부 · 앱 조건주문은
// 서버 POST /plans/validate 결과를 보인다 (아무것도 저장하지 않는 읽기 점검). 초안 저장 뒤 승인 때 서버가 다시 막는다.
// 예시 칸의 TESTA 는 가짜 이름이다.
// 1205-02 · 종목 화면 「새 계획으로」 가 /plans/new?symbol=<코드> 로 열면 종목을 미리 넣는다 · 참고 종가는 날짜와 함께 보이기만 하고 입력 칸에 넣지 않는다(사용자가 직접 입력) ·
// 「이 계획을 만드는 까닭」 메모(200자 · 표시 전용 · 승인 값 밖) · 진입 창 끝은 접힌 칸 밖 필수 칸(「7일 뒤로 넣기」 단추 · 실행기는 이미 진입 창 끝에 매수를 취소한다) ·
// 국내 종목은 가격 칸 없이 메모만 「보관 초안」(실행기가 미국 전용이라 승인할 수 없다).
// 1116-01 D · 보이는 칸은 종목 · 예산 · 매수 감시가 · 매수 주문가 네 칸(두 가격은 따로 보냄 · 보내는 값 모양은 그대로). 나머지는 「더 입력하기」에 접는다.
// 손절은 입력받지 않고 보여 주기만 한다(계획에 손절 폭이 없으므로 기본 규칙). E · 오류 문구는 「초안 저장」을 누른 뒤에만 보인다.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { plansApi, MODE_LABEL, errText, isKrSymbol, num, shares, usd } from "@/lib/plans";
import type { PlanMode, ValidateResult } from "@/lib/plans";
import { usePlanStatus } from "@/components/plans/ModeBand";
import { NOTE_MAX, PRICE_NOTE, ladderLine, sevenDaysLaterKst } from "@/components/plans/planView";
import { md } from "@/components/plans/WhenCard";
import type { QuoteView } from "@/lib/biotech-quote";
import { BTN_LINE, BTN_PRIMARY, Field, INPUT, Notice } from "@/components/plans/ui";

function toKst(v: string): string | null {
  return v ? `${v}:00+09:00` : null;
}

function NewPlanForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const status = usePlanStatus();
  const paperOk = status.data?.paper_test_enabled === true;
  const [mode, setMode] = useState<PlanMode>(sp.get("mode") === "paper" ? "paper" : "live");
  const [symbol, setSymbol] = useState(() => (sp.get("symbol") ?? "").trim().toUpperCase().slice(0, 16));
  const [note, setNote] = useState("");
  const [budget, setBudget] = useState("");
  const [buyWatch, setBuyWatch] = useState("");
  const [buyOrder, setBuyOrder] = useState("");
  const [tp1Watch, setTp1Watch] = useState("");
  const [tp1Order, setTp1Order] = useState("");
  const [announce, setAnnounce] = useState("");
  const [close, setClose] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false); // E · 저장을 눌러 본 뒤에만 오류 문구를 보인다
  const [more, setMore] = useState(false);

  // 같은 종목에 열린 계획이 있는지 목록에서 바로 알려 준다 (서버도 막는다)
  const list = useQuery({ queryKey: ["plans", "list"], queryFn: () => plansApi.list(), staleTime: 0, retry: false });
  const sym = symbol.trim().toUpperCase();
  const kr = isKrSymbol(sym); // 국내 종목은 가격 칸 없이 메모만 · 보관 초안
  const dup = list.data?.plans.find((p) => p.symbol === sym && !["CLOSED", "CANCELLED"].includes(p.state));

  // 참고 종가 (이 사이트가 저장한 자료 · 보이기만 한다 · 입력 칸에 자동으로 넣지 않는다). 종목을 다 쓰고 0.6초 뒤에 한 번 읽는다.
  const [qsym, setQsym] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQsym(!kr && /^[A-Z0-9.\-]{1,16}$/.test(sym) ? sym : ""), 600);
    return () => clearTimeout(t);
  }, [sym, kr]);
  const refClose = useQuery<QuoteView | null>({
    queryKey: ["plans", "new", "ref-close", qsym],
    enabled: qsym !== "",
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      for (const url of [`/api/v1/stock/${encodeURIComponent(qsym)}/quote`, `/api/v1/biotech/quote/${encodeURIComponent(qsym)}`]) {
        const res = await fetch(url, { credentials: "include", cache: "no-store" });
        if (res.ok) return (await res.json()) as QuoteView;
      }
      return null;
    },
  });
  const refPx = refClose.data?.basics?.price_close ?? null;

  const b = num(budget);
  const o = num(buyOrder);
  const w = num(buyWatch);
  const t1w = num(tp1Watch);
  const t1o = num(tp1Order);
  const [qtyIn, setQtyIn] = useState("");
  const [vr, setVr] = useState<ValidateResult | null>(null);
  const [vErr, setVErr] = useState<string | null>(null);
  const [vBusy, setVBusy] = useState(false);
  // 수량은 서버 한 곳(engine.derive_qty)에서 정한다: 예산 ÷ (매수가 × 1.001) 을 6 의 배수로 내림.
  // 서버 점검 values.qty_source 가 "server" 이면 읽기 전용으로 보이고, "given"(예산 · 매수가 없음)일 때만 직접 넣는다.
  const hasBase = b !== null && b > 0 && o !== null && o > 0;
  const given = {
    editable: vr ? vr.values.qty_source === "given" : !hasBase,
    serverQty: vr && vr.values.qty_source === "server" ? vr.values.qty : null,
  };
  const qty = given.editable ? num(qtyIn) : given.serverQty;

  const problems = useMemo(() => {
    const p: string[] = [];
    if (!sym) p.push("종목 코드를 넣어 주십시오.");
    else if (!/^[A-Z0-9.\-]{1,16}$/.test(sym)) p.push("종목 코드는 영문 대문자 · 숫자만 쓸 수 있습니다.");
    if (dup) p.push(`같은 종목에 열린 계획 #${dup.id} 이 이미 있습니다.`);
    if (note.trim().length > NOTE_MAX) p.push(`메모는 ${NOTE_MAX}자까지 쓸 수 있습니다.`);
    if (kr) return p; // 국내 종목은 메모만 (가격 칸 없음)
    if (windowEnd && close && close > windowEnd) p.push("매수 마감이 진입 창 끝보다 늦음 · 매수 마감을 같거나 이르게 넣어 주십시오.");
    if (!windowEnd) p.push("진입 창 끝을 넣어 주십시오. 이 칸은 필수입니다.");
    if (b !== null && b <= 0) p.push("예산(달러)은 0 보다 커야 합니다.");
    if (o === null || o <= 0) p.push("매수 주문가는 0 보다 커야 합니다.");
    if (w === null || w <= 0) p.push("매수 감시가는 0 보다 커야 합니다.");
    if (given.editable && (qty === null || qty < 1 || !Number.isInteger(qty))) p.push("수량은 1 이상의 정수여야 합니다.");
    if (vr && !vr.ok) p.push("서버 점검에서 막힌 항목이 있습니다. 아래 점검 결과를 확인해 주십시오.");
    if (t1w !== null && t1w <= 0) p.push("1차 익절 감시가는 0 보다 커야 합니다.");
    if (t1o !== null && t1o <= 0) p.push("1차 익절 주문가는 0 보다 커야 합니다.");
    return p;
  }, [sym, dup, kr, note, windowEnd, close, b, o, w, qty, given.editable, t1w, t1o, vr]);

  // 저장 전 한 줄 요약 (입력한 값 그대로 · 승인 전에는 주문 없음)
  const windowText = windowEnd ? `${md(windowEnd.slice(0, 10))} ${windowEnd.slice(11, 16)}` : null;
  const summary = kr
    ? `${sym || "종목"} · 국내 종목 보관 초안 · 메모만 저장하고 승인할 수 없습니다.`
    : [
        sym || "종목",
        w !== null && w > 0 ? `매수 감시가 ${usd(w, 4)}` : "매수 감시가 넣기 전",
        o !== null && o > 0 ? `매수 주문가 ${usd(o, 4)}` : "매수 주문가 넣기 전",
        b !== null && b > 0 ? `예산 ${usd(b)}` : "예산 넣기 전",
        qty !== null && qty > 0 ? shares(qty) : "수량은 저장할 때 서버가 정함",
        windowText ? `진입 창 끝 ${windowText}까지 (${close ? `매수 마감 ${md(close.slice(0, 10))} ${close.slice(11, 16)}` : "매수 마감 = 진입 창 끝"})` : "진입 창 끝 넣기 전",
        ladderLine(undefined).text.replace("손절: ", "손절은 "),
        "승인 전에는 주문 없음",
      ].join(" · ");
  const soft: string[] = [];
  if (o !== null && t1w !== null && t1w <= o) soft.push("1차 익절 감시가가 매수 주문가 이하입니다. 값이 맞는지 확인해 주십시오.");

  function buildParams(q: number | null): Record<string, unknown> {
    if (kr) return note.trim() ? { note: note.trim() } : {};
    return {
      ...(note.trim() ? { note: note.trim() } : {}),
      budget_usd: b, buy_watch: w, buy_order: o, qty: q,
      tp1_watch: t1w, tp1_order: t1o,
      // 실행기는 「매수 대기」에서 매수 마감 시각만 보고 매수를 취소한다 · 매수 마감이 비어 있으면 진입 창 끝과 같은 시각을 함께 보낸다
      announce_at: toKst(announce), entry_close_at: toKst(close) ?? toKst(windowEnd), entry_window_end: toKst(windowEnd),
    };
  }

  // 입력이 멈추고 0.6초 뒤 서버 점검을 부른다 · 서버가 정한 수량은 values.qty
  // (예산 · 매수가가 있으면 서버가 수량을 정하고, 없을 때만 직접 넣은 수량을 받는다)
  const valKey = JSON.stringify([sym, kr, mode, qtyIn, b, o, w, t1w, t1o, announce, close, windowEnd]);
  useEffect(() => {
    const qn = num(qtyIn);
    if (!sym || kr || o === null || o <= 0 || (!hasBase && (qn === null || qn < 1 || !Number.isInteger(qn)))) {
      setVr(null); setVErr(null);
      return;
    }
    let dead = false;
    const t = setTimeout(async () => {
      setVBusy(true);
      try {
        const r = await plansApi.validate({ symbol: sym, mode, source: "manual", params: buildParams(qn !== null && Number.isInteger(qn) && qn >= 1 ? qn : null) });
        if (dead) return;
        setVr(r); setVErr(null);
      } catch (e2) {
        if (dead) return;
        setVr(null); setVErr(errText(e2));
      } finally {
        if (!dead) setVBusy(false);
      }
    }, 600);
    return () => { dead = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valKey]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (problems.length > 0) {
      // 접힌 칸에서 막힌 값이 있으면 펼쳐 보여 준다
      if (!kr && (given.editable || (t1w !== null && t1w <= 0) || (t1o !== null && t1o <= 0))) setMore(true);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await plansApi.create({ symbol: sym, mode, source: "manual", params: buildParams(qty) });
      router.push(`/plans/${r.plan.id}`);
    } catch (e2) {
      setErr(errText(e2));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4" aria-label="새 계획 초안 입력">
      <h2 className="text-xl font-bold">새 계획 초안</h2>
      <Notice>저장하면 초안이 됩니다. 주문은 승인한 뒤에 시작됩니다. 수량은 예산과 매수 주문가로 서버가 다시 정하므로 입력과 다를 수 있습니다(예산 · 매수가가 없을 때만 입력한 수량을 씁니다). 추정 · 보장 아님.</Notice>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="종목 코드 (예 TESTA · 국내는 6자리)">
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} aria-label="종목 코드" data-testid="in-symbol" className={INPUT} autoCapitalize="characters" placeholder="TESTA" />
        </Field>
        {!kr && (
          <div className="space-y-1" data-testid="ref-close">
            <span className="block text-sm font-semibold">참고 종가</span>
            <p className="text-sm tabular-nums">
              {qsym === "" ? "종목 코드를 넣으면 저장된 종가를 보여 드립니다." : refClose.isLoading ? "읽는 중입니다" : refPx !== null ? `${usd(refPx)}${refClose.data?.asof ? ` (${md(refClose.data.asof)} 종가)` : ""}` : "저장된 종가가 없습니다"}
            </p>
            <p className="text-xs text-muted-foreground">이 사이트가 저장한 야후 자료이며 보기만 합니다. 아래 가격 칸에는 자동으로 넣지 않으니 직접 정해 넣어 주십시오.</p>
          </div>
        )}
      </div>
      <Field label={`이 계획을 만드는 까닭 (선택 · ${NOTE_MAX}자까지)`} hint={`${note.length}/${NOTE_MAX}자 · 나중에 계획 화면에서 고칠 수 있고, 확인 코드와 판 번호에는 영향이 없습니다.`}>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX} rows={2} aria-label="이 계획을 만드는 까닭" data-testid="in-note" className={`${INPUT} py-2`} placeholder="예: 실적 발표 전에 반응을 보려는 계획" />
      </Field>
      {kr ? (
        <Notice testid="new-kr-note">국내 종목은 가격 칸 없이 메모만 저장하는 보관 초안입니다. 계획 실행기는 지금 미국 종목만 주문하므로 승인할 수 없고, 주문도 나가지 않습니다.</Notice>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" data-testid="new-mode-line">계획 종류: {MODE_LABEL[mode] ?? "알 수 없는 종류"} (바꾸려면 아래 「더 입력하기」)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="예산 (달러)">
              <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-label="예산 달러" data-testid="in-budget" className={INPUT} placeholder="100" />
            </Field>
            <div />
            <Field label="매수 감시가 (달러)" hint="살 때 감시하는 값입니다.">
              <input inputMode="decimal" value={buyWatch} onChange={(e) => setBuyWatch(e.target.value)} aria-label="매수 감시가" data-testid="in-buy-watch" className={INPUT} placeholder="1.00" />
            </Field>
            <Field label="매수 주문가 (달러)" hint="살 때 내는 주문 값입니다.">
              <input inputMode="decimal" value={buyOrder} onChange={(e) => setBuyOrder(e.target.value)} aria-label="매수 주문가" data-testid="in-buy-order" className={INPUT} placeholder="1.02" />
            </Field>
          </div>
          <section aria-label="진입 창 끝" data-testid="new-window-end" className="space-y-2 rounded-lg border border-border bg-card px-3 py-2">
            <Field label="진입 창 끝 (한국 시각 · 꼭 넣어 주십시오)" hint="필수 칸입니다. 아래 매수 마감을 따로 넣지 않으면 매수 마감도 이 시각으로 함께 저장됩니다. 그 시각이 지나면 실행기가 아직 안 산 매수 주문을 취소합니다.">
              <input type="datetime-local" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} aria-label="진입 창 끝" data-testid="in-window-end" className={INPUT} />
            </Field>
            <button type="button" onClick={() => setWindowEnd(sevenDaysLaterKst())} aria-label="진입 창 끝을 7일 뒤로 넣기" data-testid="btn-window-7d" className={BTN_LINE}>
              7일 뒤로 넣기
            </button>
          </section>
          <section aria-label="손절 규칙" data-testid="new-stop-rule" className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
            <p className="font-semibold">{ladderLine(undefined).text}</p>
            <p className="text-xs text-muted-foreground">입력 칸이 아니라 보여 주기만 합니다 · 체결 전에는 달러 값이 정해지지 않습니다. {PRICE_NOTE}</p>
          </section>

          <details open={more} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)} data-testid="new-more" className="rounded-lg border border-border bg-card px-3 py-2">
            <summary className="min-h-[32px] cursor-pointer text-sm font-semibold" aria-label="나머지 칸 펼치기">더 입력하기 (계획 종류 · 수량 · 1차 익절 · 시각)</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <Field label="계획 종류" hint={`${MODE_LABEL.test}: 토스에 실제 주문이 나갑니다(소액 한도). ${MODE_LABEL.paper}: 주문이 나가지 않고 가상으로만 처리합니다.`}>
                <select value={mode} onChange={(e) => setMode(e.target.value as PlanMode)} aria-label="계획 종류" data-testid="in-mode" className={INPUT}>
                  <option value="live">{MODE_LABEL.live}</option>
                  <option value="test">{MODE_LABEL.test}</option>
                  {(paperOk || mode === "paper") && <option value="paper">{MODE_LABEL.paper}</option>}
                </select>
              </Field>
              {given.editable ? (
                <Field label="수량 (주) · 예산 · 매수가가 없어 직접 넣은 값" hint="예산과 매수 주문가를 넣으면 서버가 수량을 정합니다.">
                  <input inputMode="numeric" value={qtyIn} onChange={(e) => setQtyIn(e.target.value)} aria-label="수량 직접 입력" data-testid="in-qty" className={INPUT} placeholder="6" />
                </Field>
              ) : (
                <Field label="서버가 정한 수량" hint="저장할 때 보내는 수량이 달라도 서버가 정한 값이 쓰입니다.">
                  <output data-testid="out-qty" aria-label="서버가 정한 수량" className={`${INPUT} flex items-center`}>{given.serverQty === null ? "확인하는 중" : shares(given.serverQty)}</output>
                </Field>
              )}
              <Field label="1차 익절 감시가 (달러)">
                <input inputMode="decimal" value={tp1Watch} onChange={(e) => setTp1Watch(e.target.value)} aria-label="1차 익절 감시가" data-testid="in-tp1-watch" className={INPUT} />
              </Field>
              <Field label="1차 익절 주문가 (달러)">
                <input inputMode="decimal" value={tp1Order} onChange={(e) => setTp1Order(e.target.value)} aria-label="1차 익절 주문가" data-testid="in-tp1-order" className={INPUT} />
              </Field>
              <Field label="결과 발표 시각 (실적 · 임상 등 · 선택 · 한국 시각)" hint="비워도 됩니다. 넣으면 발표 뒤 시간 손절 시작일을 계산합니다.">
                <input type="datetime-local" value={announce} onChange={(e) => setAnnounce(e.target.value)} aria-label="결과 발표 시각" data-testid="in-announce" className={INPUT} />
              </Field>
              <Field label="매수 마감 시각 (한국 시각 · 비우면 진입 창 끝과 같은 시각)" hint="이 시각이 지나면 매수 대기 중인 주문을 실행기가 취소합니다.">
                <input type="datetime-local" value={close} onChange={(e) => setClose(e.target.value)} aria-label="매수 마감 시각" data-testid="in-close" className={INPUT} />
              </Field>
            </div>
          </details>
        </>
      )}

      <p data-testid="new-summary" className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
        <span className="font-semibold">저장하면 이렇게 됩니다 · </span>{summary}
      </p>

      {submitted && problems.length > 0 && (
        <ul data-testid="new-problems" role="alert" className="list-disc space-y-1 rounded-lg border border-warn/40 bg-warn/5 py-2 pl-7 pr-3 text-sm text-warn">
          {problems.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
      {submitted && soft.map((m) => <Notice key={m} tone="warn" testid="new-soft">{m}</Notice>)}
      {!kr && <section aria-label="서버 점검 결과" data-testid="new-validate" className="space-y-2">
        <h3 className="text-sm font-bold">서버 점검 결과 {vBusy && <span className="font-normal text-muted-foreground">· 확인하는 중</span>}</h3>
        {submitted && vErr && <Notice tone="warn" testid="new-validate-error">점검을 하지 못했습니다 · {vErr}</Notice>}
        {!vr && !(submitted && vErr) && !vBusy && <Notice testid="new-validate-empty">종목 · 예산 · 매수 주문가를 넣으면 서버가 한도 · 매수 가능 금액 · 가격 단위 · 값 이상 여부 · 앱 조건주문을 점검합니다.</Notice>}
        {vr && (
          <ul className="divide-y divide-border rounded-[14px] border border-border bg-card">
            {vr.checks.map((c) => (
              <li key={c.key} data-testid={`check-${c.key}`} data-status={c.status} className="px-3 py-2 text-sm">
                <span className={`mr-2 font-semibold ${c.status === "fail" ? "text-warn" : c.status === "ok" ? "text-foreground" : "text-muted-foreground"}`}>
                  {c.status === "ok" ? "통과" : c.status === "fail" ? "막힘" : c.status === "warn" ? "주의" : "확인 못 함"}
                </span>
                {c.label}
                {c.message && <p className="mt-0.5 break-words text-xs text-muted-foreground">{c.message}</p>}
              </li>
            ))}
            <li className="px-3 py-2 text-sm tabular-nums" data-testid="check-values">주문 금액 {vr.values.order_usd.toLocaleString("en-US", { style: "currency", currency: "USD" })} · 수량 {shares(vr.values.qty)}</li>
          </ul>
        )}
      </section>}
      {submitted && err && <Notice tone="warn" testid="new-error">{err}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} aria-label="초안 저장" data-testid="btn-save-draft" className={BTN_PRIMARY}>
          {busy ? "저장 중" : "초안 저장"}
        </button>
        <button type="button" onClick={() => router.push("/plans")} aria-label="목록으로 돌아가기" data-testid="btn-cancel-new" className={BTN_LINE}>
          목록으로
        </button>
      </div>
    </form>
  );
}

export default function NewPlanPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">불러오는 중입니다</p>}>
      <NewPlanForm />
    </Suspense>
  );
}
