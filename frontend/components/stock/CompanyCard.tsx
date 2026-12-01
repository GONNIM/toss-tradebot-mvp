// 1201-02 · 종목 화면 「기업 정보」 칸 (국내 종목 · 비로그인에게도 보임).
// 서버(/api/v1/stock/{code} 의 company)가 저장된 표만 읽어 준다. 이 칸은 바깥을 부르지 않는다.
// 자료: 한국거래소 종목 설명 · 시가총액(공개 사본) · 금융감독원 전자공시(DART) 회사 정보. 야후 · 네이버 · 회사 소개 글은 쓰지 않는다.
import type { StockCompany } from "@/lib/api";
import { capText, sharesText } from "@/lib/stock-display";

export const COMPANY_EMPTY_NOTE = "기업 정보를 아직 받지 못했습니다";

function Row({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 py-1.5" data-testid={testId}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm tabular-nums">{children}</dd>
    </div>
  );
}

function homepageLabel(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/** 출처 줄 · 받은 자료만 적는다 */
export function companySourceLine(c: StockCompany): string {
  const parts: string[] = [];
  const krx: string[] = [];
  if (c.krx_as_of) krx.push(`종목 설명 ${c.krx_as_of} 받음`);
  if (c.cap_as_of && (c.market_cap_krw != null || c.shares != null)) krx.push(`시가총액 · 주식수 ${c.cap_as_of} 기준`);
  if (krx.length) parts.push(`한국거래소 자료 · FinanceDataReader 공개 사본 (${krx.join(" · ")})`); // 1201-02 Fable 권고 ㄴ · 받는 곳까지 적음
  if (c.dart_as_of || c.name_eng) parts.push(`금융감독원 전자공시(DART)${c.dart_as_of ? ` (${c.dart_as_of} 받음)` : ""}`);
  return parts.length ? `출처: ${parts.join(" · ")}` : "";
}

export function CompanyCard({ company }: { company: StockCompany | null | undefined }) {
  const c = company;
  const cap = capText(c?.market_cap_krw);
  const shares = sharesText(c?.shares);
  const asOf = c?.cap_as_of ? ` (${c.cap_as_of} 기준)` : "";
  const rows: { label: string; node: React.ReactNode; id: string }[] = [];
  if (c) {
    if (cap) rows.push({ label: "시가총액", node: `${cap}${asOf}`, id: "co-cap" });
    if (shares) rows.push({ label: "상장주식수", node: `${shares}${asOf}`, id: "co-shares" });
    if (c.industry) rows.push({ label: "업종", node: c.industry, id: "co-industry" });
    if (c.products) rows.push({ label: "주요 제품", node: c.products, id: "co-products" });
    if (c.listing_date) rows.push({ label: "상장일", node: c.listing_date, id: "co-listing" });
    if (c.est_date) rows.push({ label: "설립일", node: c.est_date, id: "co-est" });
    if (c.representative) rows.push({ label: "대표이사", node: c.representative, id: "co-ceo" });
    if (c.name_eng) rows.push({ label: "영문 이름", node: c.name_eng, id: "co-eng" });
    if (c.settle_month) rows.push({ label: "결산월", node: c.settle_month, id: "co-settle" });
    if (c.homepage)
      rows.push({
        label: "홈페이지",
        id: "co-home",
        node: (
          <a href={c.homepage} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-primary hover:text-primary/70">
            {homepageLabel(c.homepage)}
          </a>
        ),
      });
  }
  const source = c ? companySourceLine(c) : "";
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="company-card">
      <h2 className="text-base font-semibold">기업 정보</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="company-empty">{COMPANY_EMPTY_NOTE}</p>
      ) : (
        <dl className="divide-y divide-border">
          {rows.map((r) => (
            <Row key={r.id} label={r.label} testId={r.id}>{r.node}</Row>
          ))}
        </dl>
      )}
      {rows.length > 0 && source && <p className="text-xs tabular-nums text-muted-foreground" data-testid="company-source">{source}</p>}
    </section>
  );
}
