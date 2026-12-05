// 1205-02 · 계획 시각 값 함수 (화면 공용 · 다른 모듈에 기대지 않아 node 로 바로 시험할 수 있다).
// 서버가 저장한 시각 문자열은 시간대가 있을 수도 없을 수도 있다: 화면이 넣은 값은 +09:00, 자동 초안은 시간대 없는 UTC.
// 시간대가 없으면 UTC 로 읽는다 (lib/time.ts parseServerIso 와 같은 기준).
import { parseServerIso } from "./time";

const KST_MS = 9 * 3_600_000;

/** 7일 뒤 한국 시각(분까지) · datetime-local 칸 값 모양 (브라우저 시간대와 상관없이 한국 시각) */
export function sevenDaysLaterKst(now: number = Date.now()): string {
  return new Date(now + 7 * 86_400_000 + KST_MS).toISOString().slice(0, 16);
}

/** 서버가 저장한 시각 → datetime-local 칸 값 (한국 시각 · 분까지) · 시간대 없는 값은 UTC 로 읽는다 */
export function toKstInput(v: unknown): string {
  const d = typeof v === "string" ? parseServerIso(v) : null;
  return d ? new Date(d.getTime() + KST_MS).toISOString().slice(0, 16) : "";
}

/** 매수 마감이 진입 창 끝보다 늦은가 · 시간대 없는 값은 UTC · 읽지 못하면 false */
export function closeAfterWindow(close: unknown, windowEnd: unknown): boolean {
  const c = typeof close === "string" ? parseServerIso(close) : null;
  const w = typeof windowEnd === "string" ? parseServerIso(windowEnd) : null;
  return !!c && !!w && c.getTime() > w.getTime();
}
