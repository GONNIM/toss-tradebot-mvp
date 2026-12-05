#!/usr/bin/env bash
# 1205-01 · 배포의 「바뀐 것만 하기」 판단 · 서버 배포 스크립트가 source 해서 쓴다.
# 표시 파일(var/deploy/frontend_sha · var/deploy/pip_sha)에는 마지막으로 성공한 배포의 커밋 SHA 한 줄을 둔다.
# 표시가 없거나 이상하면(없는 커밋) 「해야 한다」로 본다 — 안전 쪽.
# 저장소 루트에서 부른다. 함수는 모두 git 만 쓴다.

# 표시 파일이 가리키는 커밋이 이 저장소에 있으면 그 SHA 를 출력하고 0, 아니면 1.
_mark_sha() {
  local f="$1" sha
  [ -f "$f" ] || return 1
  sha=$(head -n1 "$f" | tr -d '[:space:]')
  [ -n "$sha" ] || return 1
  git cat-file -e "${sha}^{commit}" 2>/dev/null || return 1
  printf '%s' "$sha"
}

# 표시 SHA 와 새 SHA 사이에 경로가 바뀌었으면 0(해야 함) · 같으면 1 · 비교 실패도 0.
_paths_changed() {
  local old="$1" new="$2"; shift 2
  git diff --quiet "$old" "$new" -- "$@"
  case $? in
    0) return 1 ;;
    *) return 0 ;;
  esac
}

# frontend_needs_build <표시파일> <BUILD_ID 파일> <새 SHA> [force=true]
# 0 = 빌드해야 함 · 1 = 건너뜀
frontend_needs_build() {
  local mark="$1" build_id="$2" new="$3" force="${4:-false}" old
  [ "$force" = "true" ] && return 0
  [ -f "$build_id" ] || return 0
  old=$(_mark_sha "$mark") || return 0
  _paths_changed "$old" "$new" frontend/
}

# pip_needs_install <표시파일> <새 SHA> [force=true]
pip_needs_install() {
  local mark="$1" new="$2" force="${3:-false}" old
  [ "$force" = "true" ] && return 0
  old=$(_mark_sha "$mark") || return 0
  _paths_changed "$old" "$new" backend/pyproject.toml
}

# 빌드 직전에 부른다 — 빌드가 중간에 죽으면 다음 배포가 건너뛰지 않게 표시를 먼저 지운다.
clear_mark() { rm -f "$1"; }

# 성공한 뒤에만 부른다.
write_mark() { mkdir -p "$(dirname "$1")" && printf '%s\n' "$2" > "$1"; }
