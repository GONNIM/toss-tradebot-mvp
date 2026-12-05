"""1205-02 막음 4 · 계획 시각 함수 시험. frontend/lib/plan-time.ts 를 node(22 · 형식 지우기)로 실제 실행한다.
시간대 없는 저장값(자동 초안)은 UTC 로 읽는다. 값은 모두 지어낸 값이다."""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FE = ROOT / "frontend"


def _run(js_body: str):
    node = shutil.which("node")
    if not node:
        pytest.skip("node 없음")
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        (d / "time.ts").write_text((FE / "lib/time.ts").read_text(encoding="utf-8"), encoding="utf-8")
        t = (FE / "lib/plan-time.ts").read_text(encoding="utf-8").replace('"./time"', '"./time.ts"')
        (d / "plan-time.ts").write_text(t, encoding="utf-8")
        (d / "run.mjs").write_text('import * as m from "./plan-time.ts";\n' + js_body, encoding="utf-8")
        r = subprocess.run([node, "--experimental-strip-types", "--no-warnings", "run.mjs"], cwd=d, capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, r.stderr
        return json.loads(r.stdout)


def test_t1_naive_utc_value_fills_as_kst():
    out = _run('console.log(JSON.stringify([m.toKstInput("2026-12-24T21:00:00"), m.toKstInput("2026-12-24T21:00:00+09:00"), m.toKstInput(null), m.toKstInput("나쁜 값")]));')
    assert out == ["2026-12-25T06:00", "2026-12-24T21:00", "", ""]


def test_t2_close_after_window_reads_naive_as_utc():
    out = _run('console.log(JSON.stringify([m.closeAfterWindow("2026-12-24T13:00:00", "2026-12-24T21:00:00+09:00"), '
               'm.closeAfterWindow("2026-12-24T12:01:00", "2026-12-24T21:00:00+09:00"), m.closeAfterWindow("2026-12-24T12:00:00", "2026-12-24T21:00:00+09:00"), m.closeAfterWindow(null, "2026-12-24T21:00:00+09:00")]));')
    # 21:00 KST = 12:00 UTC · 시간대 없는 13:00 은 UTC 라 더 늦고, 12:01 도 늦고, 12:00 은 같다
    assert out == [True, True, False, False]


def test_t3_fix_sends_window_only_when_field_changed():
    d = (FE / "app/plans/[id]/page.tsx").read_text(encoding="utf-8")
    assert "fx.win !== winInit" in d and "setWinInit(toKstInput(p.params.entry_window_end))" in d
    assert d.index("fx.win !== winInit") < d.index("values.entry_window_end")
