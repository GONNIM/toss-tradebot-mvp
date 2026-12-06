"use client";

/**
 * 1206-01 · ISA 캡처 올리기 — 그림을 브라우저에서 다시 그려(canvas) 계좌번호 영역을 지우고, 줄여서, 글자(base64)로 보낸다.
 * 4장 모두 「가렸습니다」 확인을 거쳐야 「올리기」가 켜진다. 읽은 결과는 칸을 고치고 다시 검산한 뒤에만 저장된다.
 * 파일 올리기(multipart)가 아니라서 앱은 디스크에 쓰지 않는다 (웹 서버 임시 버퍼는 요청이 끝나면 지워짐 · 추정).
 */
import { useEffect, useRef, useState } from "react";
import {
  exportMasked, errText, MAX_SIDE, paintMasked, sprintApi,
  type Check, type Holding, type Preview, type Rect,
} from "@/lib/sprint";

const BTN = "min-h-[44px] rounded-full border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50";
const BTN_PRIMARY = "min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50";

interface Shot { id: number; name: string; img: HTMLImageElement; w: number; h: number; rects: Rect[]; mode: "none" | "masked" | null }

/** 「계좌번호 없음」을 골랐거나, 「끌어서 가림」을 골랐고 가린 칸이 1개 이상 */
function isReady(s: Shot): boolean {
  return s.mode === "none" || (s.mode === "masked" && s.rects.length > 0);
}

function MaskCanvas({ shot, onAdd }: { shot: Shot; onAdd: (r: Rect) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<Rect | null>(null);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    paintMasked(ctx, shot.img, shot.w, shot.h, live ? [...shot.rects, live] : shot.rects);
  }, [shot, live]);

  function pos(e: React.PointerEvent<HTMLCanvasElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * shot.w, y: ((e.clientY - b.top) / b.height) * shot.h };
  }
  function rectOf(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }
  return (
    <canvas
      ref={ref}
      width={shot.w}
      height={shot.h}
      aria-label={`${shot.name} · 가릴 영역을 끌어서 지정`}
      className="w-full max-w-[20rem] cursor-crosshair rounded-lg border border-border"
      style={{ touchAction: "none" }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = pos(e); }}
      onPointerMove={(e) => { if (drag.current) setLive(rectOf(drag.current, pos(e))); }}
      onPointerUp={(e) => {
        if (drag.current) {
          const r = rectOf(drag.current, pos(e));
          if (r.w > 4 && r.h > 4) onAdd(r);
        }
        drag.current = null; setLive(null);
      }}
    />
  );
}

const NUM_FIELDS: [keyof Preview, string][] = [
  ["total_value", "평가 합계"], ["total_pnl", "손익 합계"], ["paid_total", "누적 납입"], ["paid_room", "납입 가능"], ["limit_total", "한도"],
];

function numVal(s: string): number | null {
  const t = s.replace(/,/g, "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function SprintUpload({ onSaved }: { onSaved: () => void }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [verified, setVerified] = useState(false);
  const seq = useRef(0);

  async function pick(files: FileList | null) {
    if (!files) return;
    setMsg(null);
    const next: Shot[] = [];
    for (const f of Array.from(files).slice(0, 6 - shots.length)) {
      const url = URL.createObjectURL(f);
      try {
        const img = await new Promise<HTMLImageElement>((ok, bad) => {
          const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("그림 열기 실패")); i.src = url;
        });
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        // 고정 띠 없음 · 그림마다 「계좌번호 없음」 또는 「끌어서 가림」을 대표가 고른다
        next.push({ id: seq.current++, name: f.name, img, w, h, rects: [], mode: null });
      } catch {
        setMsg("열 수 없는 그림이 있어 건너뛰었습니다.");
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    setShots((s) => [...s, ...next].slice(0, 6));
  }

  const allConfirmed = shots.length > 0 && shots.every(isReady);

  async function upload() {
    setBusy(true); setMsg(null); setPreview(null); setChecks(null);
    try {
      const images = shots.map((s) => exportMasked(s.img, s.w, s.h, s.rects));
      if (images.some((i) => !i)) { setMsg("그림이 너무 커서 줄이지 못했습니다. 더 작은 캡처를 써 주십시오."); return; }
      const res = await sprintApi.read(images.map((i) => ({ ...i!, masked: true })));
      if (!res.ok || !res.preview) { setMsg(res.error ?? "읽지 못했습니다. 잠시 뒤 다시 올려 주십시오."); return; }
      setPreview(res.preview); setChecks(res.checks ?? []);
      setVerified((res.checks ?? []).every((c) => c.ok));
      setShots([]);   // 그림은 메모리에서 바로 버린다
      if ((res.account_like_dropped ?? 0) > 0) setMsg("계좌번호 모양의 글자가 있어 그 칸은 비웠습니다. 확인해 주십시오.");
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  }

  function edit(mut: (p: Preview) => Preview) {
    setPreview((p) => (p ? mut(p) : p));
    setVerified(false);
  }
  function editHolding(i: number, patch: Partial<Holding>) {
    edit((p) => ({ ...p, holdings: p.holdings.map((h, j) => (j === i ? { ...h, ...patch, hand_edited: true } : h)) }));
  }

  async function recheck() {
    if (!preview) return;
    setBusy(true); setMsg(null);
    try {
      const r = await sprintApi.verify(preview);
      setChecks(r.checks); setVerified(r.ok);
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }
  async function save() {
    if (!preview) return;
    setBusy(true); setMsg(null);
    try {
      await sprintApi.save(preview);
      setPreview(null); setChecks(null); setVerified(false);
      setMsg("저장했습니다. 잘못 저장했다면 위 「최근 캡처」에서 지움 표시를 할 수 있습니다.");
      onSaved();
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${BTN} inline-flex cursor-pointer items-center`}>
          캡처 고르기 (한 번에 6장까지)
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
        </label>
        <button type="button" className={BTN_PRIMARY} disabled={!allConfirmed || busy} onClick={() => void upload()}>
          {busy ? "읽는 중…" : "올리기"}
        </button>
        <span className="text-xs text-muted-foreground">휴대폰 카카오페이 앱 → 증권에서 ISA 계좌와 ETF 를 확인하세요. 카카오페이증권은 PC 웹 거래 화면이 없습니다.</span>
      </div>

      {shots.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            카카오페이 앱 ISA 관리 화면 위쪽 계좌번호 줄을 끌어서 가리십시오. 그림마다 「계좌번호가 없습니다」 또는 「끌어서 가렸습니다」 중 하나를 골라야 올릴 수 있습니다. 그림 자체를 다시 그려 지우므로 서버에는 가린 그림만 갑니다.
          </p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {shots.map((s) => (
              <li key={s.id} className="space-y-1 rounded-lg border border-border p-2">
                <MaskCanvas shot={s} onAdd={(r) => setShots((a) => a.map((x) => (x.id === s.id ? { ...x, rects: [...x.rects, r], mode: "masked" } : x)))} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="min-h-[44px] rounded-lg border border-border px-3 text-xs hover:bg-muted"
                    onClick={() => setShots((a) => a.map((x) => (x.id === s.id ? { ...x, rects: x.rects.slice(0, -1) } : x)))}>
                    마지막 가림 취소
                  </button>
                  <button type="button" className="min-h-[44px] rounded-lg border border-border px-3 text-xs hover:bg-muted"
                    onClick={() => setShots((a) => a.filter((x) => x.id !== s.id))}>
                    이 그림 빼기
                  </button>
                </div>
                <fieldset className="space-y-1">
                  <legend className="sr-only">{s.name} · 계좌번호 처리</legend>
                  <label className="flex min-h-[44px] items-center gap-2 text-sm">
                    <input type="radio" className="h-5 w-5" name={`mode-${s.id}`} checked={s.mode === "none"}
                      onChange={() => setShots((a) => a.map((x) => (x.id === s.id ? { ...x, mode: "none", rects: [] } : x)))} />
                    이 그림에는 계좌번호가 없습니다
                    <span className="text-xs text-muted-foreground">(카카오 ISA 관리 화면은 위쪽에 계좌번호 줄이 있습니다)</span>
                  </label>
                  <label className="flex min-h-[44px] items-center gap-2 text-sm">
                    <input type="radio" className="h-5 w-5" name={`mode-${s.id}`} checked={s.mode === "masked"}
                      onChange={() => setShots((a) => a.map((x) => (x.id === s.id ? { ...x, mode: "masked" } : x)))} />
                    끌어서 가렸습니다 (가린 칸 {s.rects.length}개)
                  </label>
                  {s.mode === "masked" && s.rects.length === 0 && <p className="text-xs text-warn">그림 위를 끌어서 가린 칸을 1개 이상 만드십시오.</p>}
                </fieldset>
              </li>
            ))}
          </ul>
        </div>
      )}

      {msg && <p className="text-sm text-warn" role="status">{msg}</p>}

      {preview && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <h4 className="text-sm font-semibold">읽은 결과 미리보기 · 틀린 칸은 고친 뒤 「다시 검산」</h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs text-muted-foreground">기준 시각 (YYYY-MM-DD HH:MM)
              <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2 text-sm text-foreground" value={preview.as_of ?? ""}
                onChange={(e) => edit((p) => ({ ...p, as_of: e.target.value || null }))} />
            </label>
            <label className="text-xs text-muted-foreground">의무 기간 끝 (YYYY-MM-DD)
              <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2 text-sm text-foreground" value={preview.lock_end ?? ""}
                onChange={(e) => edit((p) => ({ ...p, lock_end: e.target.value || null }))} />
            </label>
            {NUM_FIELDS.map(([k, label]) => (
              <label key={k} className="text-xs text-muted-foreground">{label} (원)
                <input inputMode="numeric" className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2 text-sm tabular-nums text-foreground"
                  value={preview[k] === null ? "" : String(preview[k])}
                  onChange={(e) => edit((p) => ({ ...p, [k]: numVal(e.target.value) }))} />
              </label>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="p-1">종목</th><th className="p-1">수량</th><th className="p-1">평균가</th><th className="p-1">평가금액</th><th className="p-1">손익</th><th className="p-1" />
                </tr>
              </thead>
              <tbody>
                {preview.holdings.map((h, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    <td className="p-1"><input className="w-full min-w-[8rem] rounded border border-border bg-background px-1 py-1.5" value={h.name}
                      onChange={(e) => editHolding(i, { name: e.target.value })} /></td>
                    {(["qty", "avg_price", "value", "pnl"] as const).map((f) => (
                      <td key={f} className="p-1"><input inputMode="decimal" className="w-24 rounded border border-border bg-background px-1 py-1.5 text-right tabular-nums"
                        value={h[f] === null ? "" : String(h[f])} onChange={(e) => editHolding(i, { [f]: numVal(e.target.value) })} /></td>
                    ))}
                    <td className="p-1 text-xs text-muted-foreground">{h.hand_edited ? "손으로 고침" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-1 text-sm">
            {(checks ?? []).map((c) => (
              <li key={c.key} className={c.ok ? "text-muted-foreground" : "text-warn"}>
                {c.ok ? "통과" : "실패"} · {c.label} — {c.detail}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN} disabled={busy} onClick={() => void recheck()}>다시 검산</button>
            <button type="button" className={BTN_PRIMARY} disabled={busy || !verified} onClick={() => void save()}>저장</button>
            <button type="button" className={BTN} disabled={busy} onClick={() => { setPreview(null); setChecks(null); }}>버리기</button>
          </div>
          {!verified && <p className="text-xs text-muted-foreground">검산 4가지를 모두 통과해야 저장할 수 있습니다. 칸을 고쳤다면 「다시 검산」을 누르십시오.</p>}
        </div>
      )}
    </div>
  );
}
