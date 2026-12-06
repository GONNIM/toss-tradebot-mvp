"use client";

/**
 * 1206-01 · 내 계좌 · 1억-Sprint (1억 모으기 · 카카오 ISA 탭 · 로그인 전용).
 * 토스 보유(실시간 조회) + 카카오페이증권 ISA(앱 캡처 스냅샷) 를 모아 진척 · 예상 도달 · 묶음 비중 · 규칙 위반 · 권고를 보인다.
 * 사이트는 주문을 넣지 않는다 · 권고 칸에 주문 단추가 없다. 계산 칸마다 식 · 가정 · 기준 시각과 「추정 · 보장 아님」을 붙인다.
 */
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SprintUpload } from "@/components/account/SprintUpload";
import { errText, monthsText, sprintApi, won, type BucketRow, type SprintSummary } from "@/lib/sprint";

const BTN = "min-h-[44px] rounded-full border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50";

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-border bg-background p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Basis({ formula, assumption, asOf, note }: { formula?: string; assumption?: string; asOf?: string; note?: string }) {
  return (
    <ul className="space-y-0.5 text-xs text-muted-foreground">
      {formula && <li>식: {formula}</li>}
      {assumption && <li>가정: {assumption}</li>}
      {asOf && <li>기준 시각: {asOf}</li>}
      <li>{note ?? "추정 · 보장 아님"}</li>
    </ul>
  );
}

function Progress({ s }: { s: SprintSummary }) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState<string>("");
  const save = useMutation({
    mutationFn: (n: number) => sprintApi.setMonthly(n),
    onSuccess: () => { setPlan(""); void qc.invalidateQueries({ queryKey: ["account", "sprint"] }); },
  });
  const pct = s.progress.pct ?? 0;
  const entered = plan.replace(/,/g, "").trim();
  const n = Number(entered);
  const valid = entered !== "" && Number.isFinite(n) && n >= 0;
  return (
    <Box title="1억 진척과 예상 도달">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-bold tabular-nums">{s.progress.pct === null ? "—" : `${s.progress.pct.toFixed(1)}%`}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{s.partial ? "토스 조회 실패 · 합계 보류" : `${won(s.total)} / 목표 ${won(s.goal_amount)}`}</span>
        </div>
        <div className="mt-1 h-3 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        </div>
      </div>
      <Basis formula={s.progress.formula} assumption={s.progress.assumption} asOf={s.progress.as_of} note={s.progress.note} />
      <div className="border-t border-border pt-2">
        <p className="text-sm font-medium">예상 도달 (매달 {won(s.monthly_plan)} 넣는다고 가정)</p>
        <ul className="mt-1 space-y-2">
          {s.partial && <li className="text-sm text-warn">{s.partial_note ?? "토스 조회 실패로 계산하지 않았습니다."}</li>}
          {s.projection.map((p) => (
            <li key={p.rate_pct}>
              <div className="text-sm"><span className="font-semibold tabular-nums">연 {p.rate_pct}% 가정</span> · {monthsText(p.months, p.date)}</div>
              <Basis formula={p.formula} assumption={p.assumption} asOf={p.as_of} note={p.note} />
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted-foreground">매달 넣을 돈 (원)
            <input inputMode="numeric" value={plan} onChange={(e) => setPlan(e.target.value)} placeholder={String(Math.round(s.monthly_plan))}
              className="mt-1 block w-40 rounded-lg border border-border bg-background px-2 py-2 text-sm tabular-nums text-foreground" />
          </label>
          <button type="button" className={BTN} disabled={!valid || save.isPending} onClick={() => save.mutate(n)}>
            {save.isPending ? "저장 중…" : "저장"}
          </button>
          {save.error && <span className="text-xs text-warn">{errText(save.error)}</span>}
        </div>
      </div>
    </Box>
  );
}

function Accounts({ s }: { s: SprintSummary }) {
  const a = s.accounts;
  return (
    <Box title="계좌별 자산">
      <ul className="space-y-1 text-sm">
        <li>
          <span className="font-medium">토스증권</span> · <span className="tabular-nums">{a.toss.ok ? won(a.toss.sum) : "조회 실패"}</span>
          <span className="block text-xs text-muted-foreground">
            {a.toss.ok ? (a.toss.cash_ok ? `보유 평가 ${won(a.toss.total)} · 주문 가능 현금 ${won(a.toss.cash)} · 합 ${won(a.toss.sum)}` : `보유 평가만 ${won(a.toss.total)} · 토스 현금 제외`) : "토스 = 보유 평가 + 주문 가능 현금"} · 원화 환산(달러는 참고 환율) · 기준 시각 {a.toss.as_of ?? "—"} · 추정 · 보장 아님
          </span>
          {a.toss.ok && !a.toss.cash_ok && <span className="block text-xs text-warn">{a.toss.cash_note ?? "토스 현금 제외"}</span>}
        </li>
        <li>
          <span className="font-medium">카카오페이증권 ISA</span> · <span className="tabular-nums">{a.isa.total === null ? "캡처 없음" : won(a.isa.total)}</span>
          <span className="block text-xs text-muted-foreground">
            ISA = 마지막 캡처의 평가 합계 · 추정 · 보장 아님 · 최신 캡처 기준 시각 {a.isa.as_of ?? "—"}{a.isa.age_days !== null ? ` · ${a.isa.age_days}일 전` : ""}{a.isa.stale ? " · 14일이 넘었습니다. 새 캡처를 올려 주십시오." : ""}
          </span>
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">ISA 예수금(현금)은 캡처에 없어 합계에서 빠집니다.</p>
    </Box>
  );
}

function IsaCards({ s }: { s: SprintSummary }) {
  const r = s.isa_room, l = s.isa_lock;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Box title="올해 더 넣을 수 있는 돈 (ISA)">
        {r.state === "ok" ? (
          <>
            <p className="text-lg font-bold tabular-nums">{won(r.paid_room)}</p>
            <p className="text-xs text-muted-foreground">앱 값 그대로 · 캡처 기준일 {r.captured_on} · 누적 납입 {won(r.paid_total)} · 한도 {won(r.limit_total)}</p>
            <p className="text-xs text-muted-foreground">{r.detail}</p>
          </>
        ) : r.state === "stale_year" ? (
          <>
            <p className="text-lg font-bold text-warn">새 캡처 필요</p>
            <p className="text-xs text-muted-foreground">{r.detail}</p>
          </>
        ) : <p className="text-sm text-muted-foreground">{r.text}</p>}
      </Box>
      <Box title="ISA 의무 기간">
        <p className="text-sm">{l.text}</p>
        {l.note && <p className="text-xs text-muted-foreground">{l.note}</p>}
      </Box>
    </div>
  );
}

function BucketEditor({ names }: { names: string[] }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["account", "sprint", "buckets"], queryFn: sprintApi.buckets, retry: false });
  const [draft, setDraft] = useState<Record<string, BucketRow>>({});
  const save = useMutation({
    mutationFn: (rows: BucketRow[]) => sprintApi.putBuckets(rows),
    onSuccess: () => { setDraft({}); void qc.invalidateQueries({ queryKey: ["account", "sprint"] }); },
  });
  if (!q.data) return <p className="text-xs text-muted-foreground">{q.error ? "묶음 표를 불러오지 못했습니다." : "묶음 표 불러오는 중…"}</p>;
  const saved = new Map(q.data.rows.map((r) => [r.name, r]));
  const all = Array.from(new Set([...names, ...q.data.isa_names, ...q.data.rows.map((r) => r.name)]));
  const get = (n: string): BucketRow => draft[n] ?? saved.get(n) ?? { name: n, bucket: "", risk_group: "" };
  const dirty = Object.values(draft).filter((r) => r.bucket.trim() !== "");
  return (
    <details className="rounded-lg border border-border p-2">
      <summary className="min-h-[44px] cursor-pointer text-sm font-medium leading-[44px]">「종목 → 묶음」 표 고치기 ({all.length}개 종목)</summary>
      <p className="mt-1 text-xs text-muted-foreground">
        분류는 모델이 아니라 이 표로만 합니다. 묶음은 목표 비중 이름 중에서 고르고, 위험 묶음은 한 묶음 상한 규칙이 보는 이름입니다(비우면 그 규칙은 보류).
      </p>
      <ul className="mt-2 space-y-2">
        {all.map((n) => {
          const r = get(n);
          return (
            <li key={n} className="grid grid-cols-1 gap-1 sm:grid-cols-[1fr_12rem_9rem]">
              <span className="self-center text-sm">{n}</span>
              <select className="min-h-[44px] rounded-lg border border-border bg-background px-2 text-sm" value={r.bucket}
                onChange={(e) => setDraft((d) => ({ ...d, [n]: { ...r, bucket: e.target.value } }))}>
                <option value="">묶음 고르기</option>
                {q.data!.buckets.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
              <input className="min-h-[44px] rounded-lg border border-border bg-background px-2 text-sm" placeholder="위험 묶음" value={r.risk_group ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [n]: { ...r, risk_group: e.target.value } }))} />
            </li>
          );
        })}
      </ul>
      <button type="button" className={`${BTN} mt-2`} disabled={dirty.length === 0 || save.isPending} onClick={() => save.mutate(dirty)}>
        {save.isPending ? "저장 중…" : `묶음 표 저장 (${dirty.length}건)`}
      </button>
      {save.error && <span className="ml-2 text-xs text-warn">{errText(save.error)}</span>}
    </details>
  );
}

function Portfolio({ s, names }: { s: SprintSummary; names: string[] }) {
  const v = s.rules.violations;
  return (
    <Box title="포트폴리오 점검">
      <div>
        <p className="text-sm font-medium">위험 묶음 비중 (총 자산 대비)</p>
        <ul className="mt-1 space-y-1">
          {s.weights.map((w) => (
            <li key={w.bucket} className="text-sm">
              <div className="flex justify-between gap-2"><span>{w.bucket}</span><span className="tabular-nums">{w.pct === null ? "—" : `${w.pct.toFixed(1)}%`}</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${Math.min(100, w.pct ?? 0)}%` }} /></div>
            </li>
          ))}
        </ul>
        <Basis formula="묶음 비중 = 그 묶음 종목 평가금액 합 ÷ (토스 보유 + ISA 캡처) 합계" assumption={`분류는 「종목 → 묶음」 표 기준 · 표에 없으면 「미분류」 · 현금 제외`} asOf={s.progress.as_of} />
      </div>
      <div className="border-t border-border pt-2">
        <p className="text-sm font-medium">규칙 위반 (상한은 설정값: 한 종목 {s.settings.max_single_pct}% · 한 묶음 {s.settings.max_bucket_pct}% · 손실 {s.settings.loss_flag_pct}%)</p>
        {v.length === 0 ? <p className="text-sm text-muted-foreground">지금 넘은 규칙이 없습니다.</p> : (
          <ul className="mt-1 space-y-1">{v.map((x, i) => <li key={i} className="text-sm text-warn">{x.title} · {x.detail}</li>)}</ul>
        )}
        {s.rules.pending.map((m, i) => <p key={i} className="text-xs text-muted-foreground">보류: {m}</p>)}
      </div>
      <BucketEditor names={names} />
    </Box>
  );
}

function Advice({ s }: { s: SprintSummary }) {
  const a = s.advice;
  return (
    <Box title="권고">
      <p className="text-xs font-semibold text-warn">{a.head}</p>
      <ul className="space-y-1">
        {a.lines.map((l) => (
          <li key={l.bucket} className="text-sm">
            <span className="font-medium">{l.bucket}</span>{" "}
            {l.diff_pct !== null && l.current_pct !== null && (
              <span className="tabular-nums text-muted-foreground">현재 {l.current_pct}% · 목표 {l.target_pct}% · 차이 {l.diff_pct > 0 ? "+" : ""}{l.diff_pct}%p</span>
            )}
            <span className="block text-muted-foreground">{l.text}</span>
          </li>
        ))}
      </ul>
      {a.extra.map((t, i) => <p key={i} className="text-sm text-warn">{t}</p>)}
      <p className="text-sm">{a.order}</p>
      <p className="text-xs text-muted-foreground">{a.note}</p>
      <Basis formula={a.formula} assumption="목표 비중은 설정값(공격형 기본 · 서버 DB)" asOf={s.progress.as_of} />
      <p className="text-xs text-muted-foreground">이 칸에는 주문 단추가 없습니다. 실제 주문은 증권사 화면에서 직접 하십시오.</p>
    </Box>
  );
}

function RecentCaptures() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["account", "sprint", "snapshots"], queryFn: sprintApi.snapshots, retry: false });
  const del = useMutation({
    mutationFn: (id: number) => sprintApi.remove(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["account", "sprint"] }); },
  });
  const rows = q.data?.snapshots ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">최근 캡처</p>
      <ul className="space-y-1">
        {rows.slice(0, 5).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">{r.captured_at.replace("T", " ")}</span>
            {r.deleted ? <span>지움 표시됨</span> : (
              <button type="button" className="min-h-[44px] rounded-lg border border-border px-3 hover:bg-muted" disabled={del.isPending}
                onClick={() => { if (window.confirm("이 캡처를 지움 표시할까요? 합계에서 빠집니다.")) del.mutate(r.id); }}>
                저장 취소(지움 표시)
              </button>
            )}
          </li>
        ))}
      </ul>
      {del.error && <p className="text-xs text-warn">{errText(del.error)}</p>}
    </div>
  );
}

/** 1206-01 · 세 탭(1억 모으기 · 토스 · ISA)이 같은 조회 열쇠 하나를 쓴다 — 토스 조회 횟수를 늘리지 않는다. */
export function useSprintSummary(isAdmin: boolean) {
  return useQuery<SprintSummary>({ queryKey: ["account", "sprint", "summary"], queryFn: sprintApi.summary, enabled: isAdmin, retry: false });
}

function Status({ q }: { q: { isLoading: boolean; error: unknown } }) {
  return (
    <>
      {q.isLoading && <p className="text-sm text-muted-foreground">불러오는 중…</p>}
      {q.error != null && <p className="text-sm text-muted-foreground">불러오지 못했습니다. 로그인이 풀렸거나 서버 오류일 수 있습니다.</p>}
    </>
  );
}

/** 1억 모으기 탭 — 진척 · 계좌별 자산 · 묶음 비중(두 계좌 합) · 묶음 고르기 · 권고. 비로그인은 안내 한 줄. */
export function SprintOverview({ isAdmin }: { isAdmin: boolean }) {
  const q = useSprintSummary(isAdmin);
  if (!isAdmin) return <p className="text-sm text-muted-foreground">로그인하면 1억 모으기 · 계좌별 화면이 보입니다.</p>;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label="1억 모으기">
      <div>
        <h2 className="text-base font-semibold">1억 모으기</h2>
        <p className="text-xs text-muted-foreground">토스증권과 카카오페이증권 ISA 를 한 곳에 모아 봅니다. 모든 계산은 추정이며 보장이 아닙니다. 나만 보는 화면입니다.</p>
      </div>
      <Status q={q} />
      {q.data && (
        <>
          <Progress s={q.data} />
          <Accounts s={q.data} />
          <Portfolio s={q.data} names={q.data.unclassified} />
          <Advice s={q.data} />
        </>
      )}
    </section>
  );
}

function IsaHoldings({ s }: { s: SprintSummary }) {
  const rows = s.isa_holdings ?? [];
  return (
    <Box title="ISA 보유 종목 (최신 캡처)">
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">캡처한 종목이 없습니다. 아래에서 앱 화면을 올려 주십시오.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="p-2">종목</th>
                <th className="p-2 text-right">수량</th>
                <th className="p-2 text-right">평균가</th>
                <th className="p-2 text-right">평가금액</th>
                <th className="p-2 text-right">손익</th>
                <th className="p-2">묶음</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h, i) => (
                <tr key={`${h.name}-${i}`} className="border-b border-border align-top last:border-0">
                  <td className="p-2 font-sans font-medium">{h.name}</td>
                  <td className="p-2 text-right">{h.qty === null ? "—" : h.qty.toLocaleString("ko-KR")}</td>
                  <td className="p-2 text-right">{h.avg_price === null ? "—" : won(h.avg_price)}</td>
                  <td className="p-2 text-right">{h.value === null ? "—" : won(h.value)}</td>
                  <td className={`p-2 text-right ${h.pnl === null || h.pnl === 0 ? "text-muted-foreground" : h.pnl > 0 ? "text-up" : "text-down"}`}>{h.pnl === null ? "—" : won(h.pnl)}</td>
                  <td className="p-2 font-sans">{h.bucket}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">앱 캡처 기준 · 기준 시각 {s.accounts.isa.as_of ?? "—"}{s.accounts.isa.age_days !== null ? ` · ${s.accounts.isa.age_days}일 전` : ""} · 실시간 값이 아닙니다 · 추정 · 보장 아님</p>
    </Box>
  );
}

/** 카카오 ISA 탭 — 더 넣을 돈 · 의무 기간 · 보유 종목 표 · 캡처 올리기 · 최근 캡처. */
export function IsaPanel({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const q = useSprintSummary(isAdmin);
  if (!isAdmin) return <p className="text-sm text-muted-foreground">로그인하면 1억 모으기 · 계좌별 화면이 보입니다.</p>;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label="카카오페이증권 ISA">
      <h2 className="text-base font-semibold">카카오페이증권 ISA</h2>
      <Status q={q} />
      {q.data && (
        <>
          <IsaCards s={q.data} />
          <IsaHoldings s={q.data} />
        </>
      )}
      <Box title="ISA 캡처 올리기">
        <p className="text-xs text-muted-foreground">
          Anthropic API 로 보냄 · 30일 안에 지움 · 학습에 쓰지 않음 (privacy.claude.com 7996866 · 2026-12-06 확인). 이 사이트는 요청이 끝나면 그림을 남기지 않습니다. 계좌번호는 보내기 전에 브라우저에서 지웁니다.
        </p>
        <SprintUpload onSaved={() => { void qc.invalidateQueries({ queryKey: ["account", "sprint"] }); }} />
        <RecentCaptures />
      </Box>
    </section>
  );
}
