// 1205-02 단계 5 · 후보 이름표 하나 (계획 상세 「이 계획을 만드는 까닭」과 종목 화면 「왜 올라왔나」가 함께 쓴다).
// 쉬운 이름 + 한 줄 뜻의 근거 (이 파일의 낱말은 아래 문서에서 옮겼다 · 새로 지어내지 않음):
//   crazy    · frontend/app/lab/page.tsx 「US 시총 ≥ $1B universe · 5인자 가중」 · 「06:30 알림」 · backend/api/routes/stock.py _EXPLAIN_RANK 「점수는 0~100 종합 점수」
//   moonshot · frontend/app/lab/page.tsx 「16:50 KST US 장 · Top 3 · 100만원 고위험 시드」 · frontend/app/lab/moonshot/page.tsx 「총점 N/100」
//   serenity · docs/plans/serenity-integration/README.md (분석가의 15원칙 · 종목별 논지 · 날짜 있는 의견) · stock.py _serenity 「15원칙 점수 · 최근 언급 · 신뢰도」
//   meme     · docs/plans/meme-stock-discovery/02-confluence-design.md:26-33 (공매도 0.30 · 소셜 0.30 · 거래량 0.25 · 기술 0.15) · stock.py _MEME_STAGES (단계 구간표)
// 매수 권유 · 명령문 · 11/10 금지 신호 낱말은 쓰지 않는다. 표시만 한다 · 추정 · 보장 아님.

export interface CandidateInfo {
  /** 화면에 먼저 보이는 쉬운 이름 */
  name: string;
  /** 원래 이름 (괄호로 뒤에 붙임) */
  origin: string;
  /** 한 줄 뜻 */
  meaning: string;
  /** 점수 · 순위의 뜻 (없으면 null) */
  scoreMeaning: string | null;
}

export const CANDIDATE_INFO: Record<string, CandidateInfo> = {
  crazy: {
    name: "미국 대형주 점수 순위",
    origin: "Crazy 후보",
    meaning: "시가총액 10억 달러 이상인 미국 종목을 5가지 요소로 점수 매겨 만든 순위입니다. 매일 아침 한 번 만듭니다.",
    scoreMeaning: "점수는 0~100점 종합 점수이고, 순위는 그날 후보끼리의 순서입니다. 1위여도 점수가 낮을 수 있습니다.",
  },
  moonshot: {
    name: "고위험 상위 3개 순위",
    origin: "Moonshot 후보",
    meaning: "미국 장이 열린 날, 위험이 큰 쪽에서 점수가 높은 3개를 고른 목록입니다. 가격이 크게 흔들릴 수 있는 종목들입니다.",
    scoreMeaning: "점수는 0~100점 종합 점수이고, 순위는 그날 후보끼리의 순서입니다. 1위여도 점수가 낮을 수 있습니다.",
  },
  serenity: {
    name: "분석가 Serenity 의견",
    origin: "Serenity",
    meaning: "분석가 Serenity 의 글에서 이 사이트가 뽑은 종목 의견입니다(근거 문서: 주로 인공지능 · 반도체 공급망을 다루는 분석가).",
    scoreMeaning: "15원칙 점수는 그 분석가의 15가지 원칙에 이 종목이 얼마나 맞는지 센 값입니다. 신뢰도는 0~1 값입니다.",
  },
  meme: {
    name: "밈 점수 단계",
    origin: "밈 워치",
    meaning: "공매도 · 소셜 언급 · 거래량 등을 합친 밈 점수입니다. 언급이 적어도 공매도와 거래량만으로 높게 나올 수 있습니다.",
    scoreMeaning: "밈 점수는 공매도 0.30 · 소셜 0.30 · 거래량 0.25 · 기술 지표 0.15 비중으로 합친 값이고 1.00 이상이면 가장 높은 단계입니다. 단계는 점수 구간으로 나눕니다.",
  },
};

/** 밈 단계 낱말(서버 값) → 쉬운 말 · 점수 구간은 backend/api/routes/stock.py _MEME_STAGES 와 같다 */
export const MEME_STAGE: { key: string; easy: string; range: string }[] = [
  { key: "BLAZING", easy: "아주 높음", range: "1.00 이상" },
  { key: "HOT", easy: "높음", range: "0.75 이상" },
  { key: "WATCH", easy: "중간", range: "0.50 이상" },
  { key: "OBSERVE", easy: "낮음", range: "0.25 이상" },
  { key: "SLEEP", easy: "거의 없음", range: "0.25 미만" },
];

export interface SignalLike {
  source: string;
  label: string;
  as_of: string | null;
  summary: string;
  explain?: string | null;
}

export interface CandidateView {
  /** 보이는 이름 (쉬운 이름 + 원래 이름) · 모르는 출처는 서버 이름 그대로 */
  title: string;
  meaning: string | null;
  summary: string;
  explain: string | null;
}

function easySummary(source: string, summary: string): string {
  let s = summary;
  if (source === "meme") {
    for (const m of MEME_STAGE) s = s.replace(new RegExp(`단계 ${m.key}\\b`), `단계 ${m.easy}`);
  }
  if (source === "serenity") {
    s = s.replace(/\bbullish\b/g, "긍정").replace(/\bbearish\b/g, "부정").replace(/\bneutral\b/g, "중립");
  }
  return s;
}

/** 서버 신호 한 줄 → 화면 문구 (영어 내부 이름 · 단계 낱말을 쉬운 말로) */
export function candidateView(sig: SignalLike): CandidateView {
  const info = CANDIDATE_INFO[sig.source];
  if (!info) return { title: sig.label, meaning: null, summary: sig.summary, explain: sig.explain ?? null };
  let explain = info.scoreMeaning;
  if (sig.source === "meme") {
    explain = `${info.scoreMeaning} ${MEME_STAGE.map((m) => `${m.easy} ${m.range}`).join(" · ")}.`;
  }
  if (sig.source === "serenity") {
    // 1205-02b · 화면에 실제로 보이는 값만 설명한다
    const parts: string[] = [];
    if (sig.summary.includes("15원칙 점수")) parts.push("15원칙 점수는 그 분석가의 15가지 원칙에 이 종목이 얼마나 맞는지 센 값입니다.");
    if (sig.summary.includes("신뢰도")) parts.push("신뢰도는 0~1 값입니다.");
    explain = parts.length > 0 ? parts.join(" ") : null;
  }
  return { title: `${info.name} (${info.origin})`, meaning: info.meaning, summary: easySummary(sig.source, sig.summary), explain };
}

export const OLD_DAYS = 30;

/** 자료 날짜가 기준일보다 30일을 넘게 지났는가 (날짜 없음 · 읽지 못함은 지난 자료로 보지 않는다) */
export function isOldSignal(asOf: string | null, today: string): boolean {
  if (!asOf) return false;
  const a = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(t)) return false;
  return Math.floor((t - a) / 86_400_000) > OLD_DAYS;
}

/** 최근 자료와 지난 자료(30일 넘음)로 나눈다 · 순서는 그대로 */
export function splitRecentOld<T extends SignalLike>(list: T[], today: string): { recent: T[]; old: T[] } {
  const recent: T[] = [];
  const old: T[] = [];
  for (const s of list) (isOldSignal(s.as_of, today) ? old : recent).push(s);
  return { recent, old };
}
