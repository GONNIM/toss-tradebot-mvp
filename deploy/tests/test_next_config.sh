#!/usr/bin/env bash
# 1205-01 · SKIP_BUILD_CHECKS 가 1 일 때만 형식 검사를 건너뛰는지 (node 필요)
set -eu
cd "$(dirname "$0")/../../frontend"
chk() { node --input-type=module -e "const c=(await import('./next.config.mjs')).default; console.log(JSON.stringify([c.typescript?.ignoreBuildErrors??null, c.eslint?.ignoreDuringBuilds??null]))"; }
[ "$(env -u SKIP_BUILD_CHECKS node --input-type=module -e "const c=(await import('./next.config.mjs')).default; console.log(JSON.stringify([c.typescript?.ignoreBuildErrors??null, c.eslint?.ignoreDuringBuilds??null]))")" = "[null,null]" ] || { echo "FAIL 값 없음"; exit 1; }
[ "$(SKIP_BUILD_CHECKS=0 chk)" = "[null,null]" ] || { echo "FAIL 0"; exit 1; }
[ "$(SKIP_BUILD_CHECKS=true chk)" = "[null,null]" ] || { echo "FAIL true"; exit 1; }
[ "$(SKIP_BUILD_CHECKS=1 chk)" = "[true,true]" ] || { echo "FAIL 1"; exit 1; }
echo "ALL OK"
