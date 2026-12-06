import { execSync } from "node:child_process";

// Build-time git SHA · 배포 확증 (3차 리뷰: SSR 마커 검증 결함 우회)
function readBuildSha() {
  const fromEnv = process.env.NEXT_PUBLIC_BUILD_SHA?.trim();
  if (fromEnv) return fromEnv;
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}
const BUILD_SHA = readBuildSha();
const BUILD_TIME = new Date().toISOString();

// 1205-01 · 운영 서버 빌드에서만 형식 검사(tsc · eslint)를 건너뛴다. 배포 스크립트만 SKIP_BUILD_CHECKS=1 을 준다.
// 형식 검사는 커밋 hook(tsc --noEmit)과 PR 검사(ci.yml)가 한다. 값이 없으면 검사는 그대로 돈다.
const SKIP_BUILD_CHECKS = process.env.SKIP_BUILD_CHECKS === "1";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  ...(SKIP_BUILD_CHECKS
    ? { typescript: { ignoreBuildErrors: true }, eslint: { ignoreDuringBuilds: true } }
    : {}),
  // 'standalone' 은 next start 와 호환 안 됨 (PM2 crash loop 원인, 2026-06-21
  // restarts 241회). PM2 가 "next start -p 4000" 사용하므로 standalone 제거.
  // standalone 빌드를 원하면 PM2 script 를 ".next/standalone/server.js" 로 변경.

  env: {
    NEXT_PUBLIC_BUILD_SHA: BUILD_SHA,
    NEXT_PUBLIC_BUILD_TIME: BUILD_TIME,
  },

  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000"}/api/v1/:path*`,
      },
    ];
  },

  // Phase A 주 2 · 2026-07-30 · 301 redirects · 크론·Telegram 알림·docs 링크 사망 방지
  // 참조: docs/plans/toss-tradebot-tobe/stage2-architecture.md §2-3
  //       리뷰 B 리스크 B1 (URL 북마크 파괴)
  async redirects() {
    return [
      // L3 실험장 이관 → /lab/*
      { source: "/crazy", destination: "/lab/crazy", permanent: true },
      { source: "/crazy/:path*", destination: "/lab/crazy/:path*", permanent: true },
      { source: "/moonshot", destination: "/lab/moonshot", permanent: true },
      { source: "/moonshot/:path*", destination: "/lab/moonshot/:path*", permanent: true },
      { source: "/meme-watch", destination: "/lab/meme-watch", permanent: true },
      { source: "/meme-watch/:path*", destination: "/lab/meme-watch/:path*", permanent: true },
      { source: "/super-signals", destination: "/lab/super-signals", permanent: true },
      { source: "/super-signals/:path*", destination: "/lab/super-signals/:path*", permanent: true },
      { source: "/backtest", destination: "/lab/backtest", permanent: true },
      { source: "/backtest/:path*", destination: "/lab/backtest/:path*", permanent: true },
      // 1025-01 · 옛 실행 화면 퇴역 → 안전 상황판 (한 번에 이동)
      { source: "/execution", destination: "/sniper", permanent: true },
      { source: "/execution/:path*", destination: "/sniper", permanent: true },
      { source: "/lab/execution", destination: "/sniper", permanent: true },
      { source: "/lab/execution/:path*", destination: "/sniper", permanent: true },
      // 관리자 이관 → /admin/*
      { source: "/settings", destination: "/admin/settings", permanent: true },
      { source: "/settings/:path*", destination: "/admin/settings/:path*", permanent: true },
      // 1022-10 2단계 (2026-10-29) · 내 계좌 합침 → /account · 3·4단계에서 다시 옮길 수 있어 임시 (307)
      { source: "/dashboard", destination: "/account", permanent: false },
      { source: "/positions", destination: "/account?view=toss#plan", permanent: false },
      // 1206-01 ㉡ ① · 옛 /vip 와 알림 링크 → 토스증권 탭의 「설정 종목 감시」 칸 (손실 종목은 /account?view=loss)
      { source: "/vip", destination: "/account?view=toss#vip-watch", permanent: false },
    ];
  },

  // 3차 리뷰: 기본 Next.js 정적 캐시(s-maxage=31536000)는 배포 후에도
  // nginx/CDN 이 구버전 SSR 을 계속 서빙하는 원인. 60s 캐시 + 5분 SWR 로 하향.
  async headers() {
    return [
      {
        source: "/powderkeg",
        headers: [
          { key: "Cache-Control", value: "s-maxage=60, stale-while-revalidate=300" },
        ],
      },
      {
        source: "/powderkeg/:path*",
        headers: [
          { key: "Cache-Control", value: "s-maxage=60, stale-while-revalidate=300" },
        ],
      },
    ];
  },
};

export default nextConfig;
