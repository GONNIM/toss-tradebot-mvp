#!/usr/bin/env bash
# 1205-01 · deploy/lib/deploy_marks.sh 시험 (bats 없이) · 임시 git 저장소에서만 돈다.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
LIB="$HERE/../lib/deploy_marks.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
cd "$T"
git init -q . && git config user.email t@t && git config user.name t
mkdir -p frontend backend var/deploy .next
echo a > frontend/a.txt; echo '[p]' > backend/pyproject.toml; echo x > backend/code.py
git add -A && git commit -qm c1 && C1=$(git rev-parse HEAD)
echo b > backend/code.py && git add -A && git commit -qm c2 && C2=$(git rev-parse HEAD)
echo b > frontend/a.txt && git add -A && git commit -qm c3 && C3=$(git rev-parse HEAD)
echo '[p2]' > backend/pyproject.toml && git add -A && git commit -qm c4 && C4=$(git rev-parse HEAD)
# shellcheck source=/dev/null
. "$LIB"
FAIL=0
ok()   { echo "  ok   $1"; }
bad()  { echo "  FAIL $1"; FAIL=1; }
expect_yes() { local n="$1"; shift; if "$@"; then ok "$n"; else bad "$n (건너뛰었음 · 해야 함)"; fi; }
expect_no()  { local n="$1"; shift; if "$@"; then bad "$n (했음 · 건너뛰어야 함)"; else ok "$n"; fi; }

echo ".next/BUILD_ID 있음으로 시작"; touch .next/BUILD_ID
expect_yes "화면: 표시 없음 → 빌드"            frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C2"
write_mark var/deploy/frontend_sha "$C1"
expect_no  "화면: 같은 SHA → 건너뜀"            frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C1"
expect_no  "화면: frontend 안 바뀜(C1→C2) → 건너뜀" frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C2"
expect_yes "화면: frontend 바뀜(C1→C3) → 빌드"  frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C3"
expect_yes "화면: force → 빌드"                 frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C1" true
echo 0000000000000000000000000000000000000000 > var/deploy/frontend_sha
expect_yes "화면: 없는 커밋 → 빌드"             frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C2"
echo "  " > var/deploy/frontend_sha
expect_yes "화면: 빈 표시 → 빌드"               frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C2"
write_mark var/deploy/frontend_sha "$C1"; rm .next/BUILD_ID
expect_yes "화면: BUILD_ID 없음 → 빌드"         frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C1"
touch .next/BUILD_ID
clear_mark var/deploy/frontend_sha
expect_yes "화면: 빌드 직전 표시 지움 → 다음 배포는 빌드" frontend_needs_build var/deploy/frontend_sha .next/BUILD_ID "$C1"
[ ! -e var/deploy/frontend_sha ] && ok "표시 파일 지워짐" || bad "표시 파일 안 지워짐"

echo "pip"
expect_yes "pip: 표시 없음 → 설치"              pip_needs_install var/deploy/pip_sha "$C2"
write_mark var/deploy/pip_sha "$C1"
expect_no  "pip: pyproject 안 바뀜 → 건너뜀"    pip_needs_install var/deploy/pip_sha "$C3"
expect_yes "pip: pyproject 바뀜 → 설치"         pip_needs_install var/deploy/pip_sha "$C4"
expect_yes "pip: force → 설치"                  pip_needs_install var/deploy/pip_sha "$C1" true
echo deadbeef > var/deploy/pip_sha
expect_yes "pip: 이상한 표시 → 설치"            pip_needs_install var/deploy/pip_sha "$C2"

write_mark var/deploy/new/x_sha "$C4"
[ "$(cat var/deploy/new/x_sha)" = "$C4" ] && ok "write_mark 가 폴더를 만들고 SHA 한 줄을 씀" || bad "write_mark"
[ "$FAIL" = 0 ] && echo "ALL OK" || { echo "FAILED"; exit 1; }
