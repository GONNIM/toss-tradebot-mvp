// 1201-03 · 가격 그림이 나오는 모든 곳에 거래량 막대 (npx tsx lib/volume-everywhere.check.ts)
// 값은 모두 지어낸 값이다.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { hasVolume, volumeBars } from "./stock-display";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// 1) 켜고 끄는 속성이 없다 — 가격 그림(MaChart)을 쓰는 곳은 늘 막대를 받는다
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(join(ROOT, p)).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}
const files = [...walk("components"), ...walk("app")];
for (const f of files) assert.ok(!read(f).includes("showVolume="), `${f} 에 showVolume 속성이 남아 있습니다`);
const users = files.filter((f) => read(f).includes("<MaChart"));
assert.ok(users.length >= 5, `MaChart 를 쓰는 곳 ${users.length}곳`);

// 2) 자료가 없으면 빈 칸이 아니라 한 줄
for (const f of ["components/account/MaChart.tsx", "components/account/Week40Chart.tsx"]) {
  const s = read(f);
  assert.ok(s.includes("<VolumeNone />"), `${f} 에 「거래량 자료가 없습니다」 줄이 없습니다`);
  assert.ok(!s.includes("showVolume"), `${f} 에 showVolume 이 남아 있습니다`);
}
assert.ok(read("components/account/VolumeBars.tsx").includes('"거래량 자료가 없습니다"'));

// 3) 섹터 분석 그림 아래 월 막대 · 비로그인은 부르지 않는다 (enabled: isAdmin)
const ap = read("components/sector-leaders/AnalysisPanel.tsx");
assert.ok(ap.includes("<AnalysisVolume") && ap.includes("enabled: isAdmin") && ap.includes('unit="월"'));

// 4) 달 막대 색: 전달 월말 종가 대비 (첫 달은 회색)
const bars = volumeBars([
  { x: "2026-08", c: 100, v: 10 },
  { x: "2026-09", c: 110, v: 20 },
  { x: "2026-10", c: 90, v: null },
]);
assert.deepEqual(bars.map((b) => b.up), [null, true, false]);
assert.equal(bars[2].v, null);
assert.equal(hasVolume([{ v: null }, { v: 0 }]), false);

console.log("volume-everywhere.check ok");
