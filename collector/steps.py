"""워크플로의 수집 단계마다 어떻게 끝났는지를 docs/data/status.json 의 steps 에 적는다.

수집 단계는 실패해도 다음 단계로 넘어가게 되어 있어서, 어느 단계가 며칠씩 실패해도 겉으로는 보이지 않는다.
collect.yml 이 단계별 결과(success, failure, skipped, cancelled)를 STEP_이름 환경 변수로 넘겨주면 그대로 적는다.

    "steps": {"at": "2026-12-18T10:07:12+09:00", "careers": "success", "collect": "success", "pay": "failure", ...}

수집 단계가 모두 끝난 뒤, 저장 단계 앞에서 한 번 돈다(collect.py 가 status.json 을 다 쓴 다음이다).
status.json 을 읽지 못하면 아무것도 하지 않는다. collect.py 는 status.json 을 매번 새로 쓰므로 steps 는 늘 이번 실행의 것이다.
"""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import store

OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "status.json"
KST = timezone(timedelta(hours=9))


def main():
    steps = {k[5:].lower(): v for k, v in sorted(os.environ.items()) if k.upper().startswith("STEP_") and v}
    try:
        status = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        status = None
    if not isinstance(status, dict):
        print("단계별 결과: status.json 을 읽지 못해 그대로 둠")
        return
    status["steps"] = dict({"at": datetime.now(KST).strftime("%Y-%m-%dT%H:%M:%S+09:00")}, **steps)
    store.write_text(OUT, json.dumps(status, ensure_ascii=False, indent=1) + "\n")
    bad = [k for k, v in steps.items() if v not in ("success", "skipped")]
    print("단계별 결과:", "실패 " + ", ".join(bad) if bad else "모두 성공", flush=True)


if __name__ == "__main__":
    main()
